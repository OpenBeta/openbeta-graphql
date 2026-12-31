import muuid from 'uuid-mongodb'

import MutableAreaDataSource from '../MutableAreaDataSource.js'
import ChangeLogDataSource from '../ChangeLogDataSource.js'
import { OperationType } from '../../db/AreaTypes.js'
import { muuidToString } from '../../utils/helpers.js'
import inMemoryDB from '../../utils/inMemoryDB.js'
import waitForExpect from 'wait-for-expect'
import jest from 'jest-mock'

describe('Area history', () => {
  let areas: MutableAreaDataSource
  let onChange: jest.Mock
  const testUser = muuid.v4()

  beforeAll(async () => {
    onChange = jest.fn()
    await inMemoryDB.connect(onChange)
    await ChangeLogDataSource.getInstance()._testRemoveAll()

    areas = MutableAreaDataSource.getInstance()
  })

  afterAll(async () => {
    try {
      await inMemoryDB.close()
    } catch (e) {
      console.log('closing mongoose', e)
    }
  })

  beforeEach(async () => {
    await ChangeLogDataSource.getInstance()._testRemoveAll()
    onChange.mockClear()
  })

  it('should create history records for new subareas', async () => {
    const usa = await areas.addCountry('usa')
    const newArea = await areas.findOneAreaByUUID(usa.metadata.area_id)
    expect(newArea.area_name).toEqual(usa.area_name)

    const or = await areas.addArea(testUser, 'oregon', usa.metadata.area_id)
    const nv = await areas.addArea(testUser, 'nevada', usa.metadata.area_id)

    expect(nv?._id).toBeTruthy()
    expect(or?._id).toBeTruthy()

    await waitForExpect(() => expect(onChange).toHaveBeenCalledTimes(5))
    const areaHistory = await ChangeLogDataSource.getInstance().getAreaChangeSets()

    expect(areaHistory).toHaveLength(2)
    // verify changes in most recent order
    expect(areaHistory[0].operation).toEqual(OperationType.addArea)
    expect(areaHistory[1].operation).toEqual(OperationType.addArea)

    // Verify NV history
    const nvAreaHistory = areaHistory[0].changes
    expect(nvAreaHistory).toHaveLength(2)

    // history is shown most recent first
    expect(nvAreaHistory[0].dbOp).toEqual('insert') // insert new area
    expect(nvAreaHistory[0].fullDocument.area_name).toEqual(nv?.area_name) // area added to the right parent?

    // verify change history linking
    expect(nvAreaHistory[0].fullDocument._change?.historyId).toEqual(areaHistory[0]._id) // should point to current change
    expect(nvAreaHistory[0].fullDocument._change?.prevHistoryId).not.toBeDefined() // new document -> no previous history

    expect(nvAreaHistory[1].dbOp).toEqual('update') // add area to country.children[]
    expect(nvAreaHistory[1].fullDocument.area_name).toEqual(usa?.area_name)

    expect(nvAreaHistory[1].fullDocument.children).toHaveLength(2)
    expect(nvAreaHistory[1].fullDocument.children[1]).toEqual(nv?._id) // area added to parent.children[]?

    // verify change history linking
    // 2nd change record: parent (country)
    expect(nvAreaHistory[1].fullDocument._change?.historyId).toEqual(areaHistory[0]._id) // should point to current change
    expect(nvAreaHistory[1].fullDocument._change?.prevHistoryId).toEqual(areaHistory[1]._id) // should point to previous Add new area

    // Verify OR history
    const orAreaHistory = areaHistory[1].changes
    expect(orAreaHistory).toHaveLength(2)

    const randomHistory = await ChangeLogDataSource.getInstance().getAreaChangeSets(muuid.v4())
    expect(randomHistory).toHaveLength(0)

    // Verify USA history
    const usaHistory = await ChangeLogDataSource.getInstance().getAreaChangeSets(usa.metadata.area_id)
    expect(usaHistory).toHaveLength(2)
    expect(usaHistory[0].operation).toEqual('addArea')
    expect(usaHistory[1].operation).toEqual('addArea')

    // Verify USA history links
    expect(usaHistory[0].changes[0])
  })

  it('records only the directly edited area when renaming a tree', async () => {
    const country = await areas.addCountry('de')
    const state = await areas.addArea(testUser, 'Rename State', country.metadata.area_id)
    const region = await areas.addArea(testUser, 'Rename Region', state?.metadata.area_id)
    const crag1 = await areas.addArea(testUser, 'Rename Crag 1', region?.metadata.area_id)
    const crag2 = await areas.addArea(testUser, 'Rename Crag 2', region?.metadata.area_id)
    if (state == null || region == null || crag1 == null || crag2 == null) fail()

    // Drain the addArea events before starting the rename measurement.
    await waitForExpect(() => expect(onChange).toHaveBeenCalledTimes(9))
    onChange.mockClear()
    await ChangeLogDataSource.getInstance()._testRemoveAll()

    await areas.updateArea(testUser, state.metadata.area_id, { areaName: 'Renamed State' })
    await waitForExpect(() => expect(onChange).toHaveBeenCalledTimes(4))

    const stateHistory = await ChangeLogDataSource.getInstance().getAreaChangeSets(state.metadata.area_id)
    expect(stateHistory).toHaveLength(1)
    expect(stateHistory[0].operation).toEqual('updateArea')
    expect(stateHistory[0].changes).toHaveLength(1)
    expect(muuidToString(stateHistory[0].changes[0].fullDocument.metadata.area_id as any)).toEqual(muuidToString(state.metadata.area_id))
    expect(stateHistory[0].changes[0].fullDocument.area_name).toEqual('Renamed State')

    const crag1After = await areas.findOneAreaByUUID(crag1.metadata.area_id)
    expect(crag1After.pathTokens).toEqual([
      'Germany',
      'Renamed State',
      'Rename Region',
      'Rename Crag 1'
    ])

    // Derived pathTokens updates on descendants should not appear as user-facing history.
    const cragHistory = await ChangeLogDataSource.getInstance().getAreaChangeSets(crag1.metadata.area_id)
    expect(cragHistory.map(h => h.operation)).not.toContain('updateArea')

    // Direct edits to a descendant are still recorded normally.
    onChange.mockClear()
    await areas.updateArea(testUser, crag1.metadata.area_id, { description: 'Updated crag beta' })
    await waitForExpect(() => expect(onChange).toHaveBeenCalledTimes(1))

    const updatedCragHistory = await ChangeLogDataSource.getInstance().getAreaChangeSets(crag1.metadata.area_id)
    expect(updatedCragHistory).toHaveLength(1)
    expect(updatedCragHistory[0].operation).toEqual('updateArea')
    expect(updatedCragHistory[0].changes).toHaveLength(1)
  })

  it('should record multiple Areas.setDestination() calls ', async () => {
    const canada = await areas.addCountry('can')
    const squamish = await areas.addArea(testUser, 'squamish', canada.metadata.area_id)

    expect(squamish?._id).toBeTruthy()

    if (squamish != null) {
      const areaUuid = squamish.metadata.area_id
      await expect(areas.setDestinationFlag(testUser, muuid.v4(), true)).rejects.toThrow() // non-existent area id. Trx won't be recorded

      await areas.setDestinationFlag(testUser, areaUuid, true)
      await areas.setDestinationFlag(testUser, areaUuid, false)

      await waitForExpect(() => expect(onChange).toHaveBeenCalledTimes(5))
      const changset = await ChangeLogDataSource.getInstance().getAreaChangeSets(areaUuid)

      expect(changset).toHaveLength(3)
      expect(changset[0].operation).toEqual('updateDestination')
      expect(changset[1].operation).toEqual('updateDestination')
      expect(changset[2].operation).toEqual('addArea')

      expect(changset[0].changes[0].fullDocument.metadata.isDestination).toStrictEqual(false)
      expect(changset[1].changes[0].fullDocument.metadata.isDestination).toStrictEqual(true)
      expect(changset[2].changes[0].fullDocument.metadata.isDestination).toStrictEqual(false) // default
    }
  })

  it('should record an Areas.deleteArea() call', async () => {
    const greece = await areas.addCountry('grc')
    const leonidio = await areas.addArea(testUser, 'Leonidio', greece.metadata.area_id)

    if (leonidio == null) fail()

    await areas.deleteArea(testUser, leonidio.metadata.area_id)

    await waitForExpect(() => expect(onChange).toHaveBeenCalledTimes(5))
    const history = await ChangeLogDataSource.getInstance().getAreaChangeSets(leonidio.metadata.area_id)

    expect(history).toHaveLength(2)
    expect(history[0].operation).toEqual('deleteArea')
    expect(history[1].operation).toEqual('addArea')

    expect(history[0].changes[0].fullDocument._id).toEqual(leonidio._id)
  })

  it('should not record a failed Areas.deleteArea() call', async () => {
    const spain = await areas.addCountry('esp')
    const margalef = await areas.addArea(testUser, 'margalef', spain.metadata.area_id)

    if (margalef == null) fail()

    const newChild = await areas.addArea(testUser, 'One', margalef.metadata.area_id)

    if (newChild == null) fail()

    let deleted = false
    try {
      await areas.deleteArea(testUser, margalef.metadata.area_id)
      fail('Shouldn\'t allow deletion when the area still has subareas')
    } catch (e) {
      deleted = true
    }

    expect(deleted).toBeTruthy()

    await waitForExpect(() => expect(onChange).toHaveBeenCalledTimes(5))
    const history = await ChangeLogDataSource.getInstance().getAreaChangeSets(spain.metadata.area_id)

    // should only have 2 entries:
    // 1. Add country
    // 2. Add child to country
    expect(history).toHaveLength(1)
    expect(history[0].operation).toEqual('addArea')
  })
})
