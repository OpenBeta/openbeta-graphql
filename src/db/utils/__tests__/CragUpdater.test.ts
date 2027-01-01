import { EventEmitter, on } from 'node:events'
import { jest } from '@jest/globals'
import { ChangeStreamDocument, UpdateDescription } from 'mongodb'
import muuid from 'uuid-mongodb'

import inMemoryDB from '../../../utils/inMemoryDB.js'
import { getAreaModel } from '../../index.js'
import ChangeLogDataSource from '../../../model/ChangeLogDataSource.js'
import MutableAreaDataSource from '../../../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../../../model/MutableClimbDataSource.js'
import { visitAllCrags } from '../jobs/CragUpdater.js'
import { updateAllAreas } from '../jobs/TreeUpdaters/updateAllAreas.js'

const changes = new EventEmitter()

/** Resolves when the stream listener has handled this many matching updates. */
const updatesHandled = async (count: number, matches: (update: UpdateDescription) => boolean): Promise<void> => {
  let handled = 0
  for await (const event of on(changes, 'change')) {
    const [change]: ChangeStreamDocument[] = event
    if (change.operationType === 'update' && matches(change.updateDescription) && ++handled === count) return
  }
}

describe('CragUpdater totalClimbs backfill (issue #489)', () => {
  const user = muuid.v4()

  beforeAll(async () => {
    await inMemoryDB.connect(change => changes.emit('change', change))
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
  })

  afterAll(async () => {
    await inMemoryDB.close()
  })

  it('recomputes zeroed leaf totalClimbs and rolls the repaired count up to ancestors', async () => {
    const areas = MutableAreaDataSource.getInstance()
    const climbs = MutableClimbDataSource.getInstance()

    const usa = await areas.addCountry('usa')
    const state = await areas.addArea(user, 'Backfill State', usa.metadata.area_id)
    const crag = await areas.addArea(user, 'Backfill Crag', state.metadata.area_id)
    const emptyCrag = await areas.addArea(user, 'Backfill Empty Crag', state.metadata.area_id)

    await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Backfill Climb 1', disciplines: { sport: true }, grade: '5.9' },
      { name: 'Backfill Climb 2', disciplines: { sport: true }, grade: '5.10a' }
    ])

    // Simulate legacy import rows: climbs are attached, but totalClimbs was never set.
    await getAreaModel().updateMany(
      { _id: { $in: [usa._id, state._id, crag._id, emptyCrag._id] } },
      { $set: { totalClimbs: 0 } }
    )

    await visitAllCrags()
    await updateAllAreas()

    const repairedCrag = await areas.findOneAreaByUUID(crag.metadata.area_id)
    const repairedEmptyCrag = await areas.findOneAreaByUUID(emptyCrag.metadata.area_id)
    const repairedState = await areas.findOneAreaByUUID(state.metadata.area_id)
    const repairedUsa = await areas.findOneAreaByUUID(usa.metadata.area_id)

    expect(repairedCrag.totalClimbs).toBe(2)
    expect(repairedEmptyCrag.totalClimbs).toBe(0)
    expect(repairedState.totalClimbs).toBe(2)
    expect(repairedUsa.totalClimbs).toBe(2)
  })

  it('rolls up a deep tree, and writes nothing when the stats are already correct', async () => {
    const areas = MutableAreaDataSource.getInstance()
    const climbs = MutableClimbDataSource.getInstance()

    const usa = await areas.addCountry('usa')
    const state = await areas.addArea(user, 'State', usa.metadata.area_id)
    const region = await areas.addArea(user, 'Region', state.metadata.area_id)
    const canyon = await areas.addArea(user, 'Canyon', region.metadata.area_id)
    const deepCrag = await areas.addArea(user, 'Deep Crag', canyon.metadata.area_id)
    const shallowCrag = await areas.addArea(user, 'Shallow Crag', state.metadata.area_id)
    await areas.addArea(user, 'Empty Crag', region.metadata.area_id)
    await areas.updateArea(user, deepCrag.metadata.area_id, { lat: 36.1, lng: -115.4 })
    await climbs.addOrUpdateClimbs(user, deepCrag.metadata.area_id, [
      { name: 'Climb 1', disciplines: { sport: true }, grade: '5.9' },
      { name: 'Climb 2', disciplines: { trad: true }, grade: '5.10a' }
    ])
    await climbs.addOrUpdateClimbs(user, shallowCrag.metadata.area_id, [
      { name: 'Climb 3', disciplines: { sport: true }, grade: '5.9' }
    ])
    // Older areas do not have fields that were added to the schema later, such as `indigenousNames`.
    const reset = updatesHandled(7, update => update.removedFields?.includes('aggregate') ?? false)
    await getAreaModel().updateMany({}, { $set: { totalClimbs: 0 }, $unset: { aggregate: 1, 'content.indigenousNames': 1 } })
    await reset
    const recordHistory = jest.spyOn(ChangeLogDataSource.getInstance(), 'record')
    const recalculated = updatesHandled(7, update => update.updatedFields?.aggregate != null)

    await visitAllCrags()
    await updateAllAreas()
    await recalculated
    expect(recordHistory).not.toHaveBeenCalled()

    expect(await getAreaModel().countDocuments({ 'content.indigenousNames': { $exists: true } })).toBe(0)

    const totals = await getAreaModel().find({}, { area_name: 1, totalClimbs: 1 }).lean()
    expect(Object.fromEntries(totals.map(area => [area.area_name, area.totalClimbs]))).toEqual({
      'United States of America': 3, State: 3, Region: 2, Canyon: 2, 'Deep Crag': 2, 'Shallow Crag': 1, 'Empty Crag': 0
    })
    const emptyCrag = await getAreaModel().findOne({ area_name: 'Empty Crag' }).lean()
    expect(emptyCrag?.aggregate).not.toHaveProperty('byDiscipline')
    const country = await areas.findOneAreaByUUID(usa.metadata.area_id)
    expect(country.aggregate?.byDiscipline.sport?.total).toBe(2)
    expect(country.aggregate?.byDiscipline.trad?.total).toBe(1)

    const bulkWrite = jest.spyOn(getAreaModel().collection, 'bulkWrite')
    await visitAllCrags()
    await updateAllAreas()
    expect(bulkWrite).toHaveBeenCalled()
    for (const { value } of bulkWrite.mock.results) {
      await expect(value).resolves.toHaveProperty('modifiedCount', 0)
    }
  })
})
