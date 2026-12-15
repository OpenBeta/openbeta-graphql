import muuid from 'uuid-mongodb'

import inMemoryDB from '../../../../utils/inMemoryDB.js'
import { getAreaModel, getClimbModel } from '../../../index.js'
import MutableAreaDataSource from '../../../../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../../../../model/MutableClimbDataSource.js'
import { linkClimbsWithAreas } from '../LinkClimbsWithCrags.js'

describe('LinkClimbsWithCrags', () => {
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

  it('links climbs to their crag and updates totalClimbs', async () => {
    const areas = MutableAreaDataSource.getInstance()
    const climbs = MutableClimbDataSource.getInstance()
    const usa = await areas.addCountry('usa')
    const state = await areas.addArea(user, 'Link State', usa.metadata.area_id)
    const crag = await areas.addArea(user, 'Link Crag', state.metadata.area_id)

    await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Link Climb 1', disciplines: { sport: true }, grade: '5.9' },
      { name: 'Link Climb 2', disciplines: { sport: true }, grade: '5.10a' }
    ])

    // Simulate the import scenario: climbs exist but the crag isn't linked yet.
    await getAreaModel().updateOne(
      { 'metadata.area_id': crag.metadata.area_id },
      { $set: { climbs: [], totalClimbs: 0 } }
    )

    await linkClimbsWithAreas(getClimbModel(), getAreaModel())

    const updatedCrag = await areas.findOneAreaByUUID(crag.metadata.area_id)
    expect(updatedCrag.climbs).toHaveLength(2)
    expect(updatedCrag.totalClimbs).toBe(2)
  })

  it('does nothing when there are no climbs', async () => {
    const areas = MutableAreaDataSource.getInstance()
    const usa = await areas.addCountry('usa')
    const state = await areas.addArea(user, 'No Climb State', usa.metadata.area_id)
    const crag = await areas.addArea(user, 'No Climb Crag', state.metadata.area_id)

    await linkClimbsWithAreas(getClimbModel(), getAreaModel())

    const updatedCrag = await areas.findOneAreaByUUID(crag.metadata.area_id)
    expect(updatedCrag.climbs).toEqual([])
    expect(updatedCrag.totalClimbs).toBe(0)
  })
})
