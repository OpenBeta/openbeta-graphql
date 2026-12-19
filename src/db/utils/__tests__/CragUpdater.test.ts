import muuid from 'uuid-mongodb'

import inMemoryDB from '../../../utils/inMemoryDB.js'
import { getAreaModel } from '../../index.js'
import MutableAreaDataSource from '../../../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../../../model/MutableClimbDataSource.js'
import { visitAllCrags } from '../jobs/CragUpdater.js'
import { updateAllAreas } from '../jobs/TreeUpdaters/updateAllAreas.js'

describe('CragUpdater totalClimbs backfill (issue #489)', () => {
  const user = muuid.v4()

  beforeAll(async () => {
    await inMemoryDB.connect()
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
})
