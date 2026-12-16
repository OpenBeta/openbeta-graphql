import muuid from 'uuid-mongodb'

import inMemoryDB from '../../../../utils/inMemoryDB.js'
import { muuidToString } from '../../../../utils/helpers.js'
import MutableAreaDataSource from '../../../../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../../../../model/MutableClimbDataSource.js'
import { getAllAreas } from '../get-all-areas.js'
import { getAllClimbs } from '../get-all-climbs.js'

describe('export query generators', () => {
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

  it('getAllAreas streams all areas in chunks with climbs populated', async () => {
    const areas = MutableAreaDataSource.getInstance()
    const climbs = MutableClimbDataSource.getInstance()
    const usa = await areas.addCountry('usa')
    const state = await areas.addArea(user, 'Export State', usa.metadata.area_id)
    const crag = await areas.addArea(user, 'Export Crag', state.metadata.area_id)
    await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Export Route', disciplines: { sport: true }, grade: '5.9' }
    ])

    const chunks: any[][] = []
    for await (const chunk of getAllAreas(2)) {
      chunks.push(chunk)
    }

    expect(chunks.map(c => c.length)).toEqual([2, 1])
    const allAreas = chunks.flat()
    expect(allAreas).toHaveLength(3)
    const exportedCrag = allAreas.find(a => a.area_name === 'Export Crag')
    expect(exportedCrag.totalClimbs).toBe(1)
    expect(exportedCrag.climbs).toHaveLength(1)
    expect(exportedCrag.climbs[0].name).toBe('Export Route')
  })

  it('getAllAreas yields nothing when there are no areas', async () => {
    const chunks: any[][] = []
    for await (const chunk of getAllAreas(10)) {
      chunks.push(chunk)
    }
    expect(chunks).toEqual([])
  })

  it('serializes exported climb _id and area ids as canonical UUID strings (issue #298)', async () => {
    const areas = MutableAreaDataSource.getInstance()
    const climbs = MutableClimbDataSource.getInstance()
    const usa = await areas.addCountry('usa')
    const state = await areas.addArea(user, 'Export UUID State', usa.metadata.area_id)
    const crag = await areas.addArea(user, 'Export UUID Crag', state.metadata.area_id)
    const [climbId] = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Export UUID Route', disciplines: { sport: true }, grade: '5.9' }
    ])
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

    const climbChunks: any[][] = []
    for await (const chunk of getAllClimbs(10)) {
      climbChunks.push(chunk)
    }
    const exportedClimbs = JSON.parse(JSON.stringify(climbChunks.flat()))
    expect(exportedClimbs).toHaveLength(1)
    expect(exportedClimbs[0]._id).toMatch(uuidPattern)
    expect(exportedClimbs[0]._id).toBe(climbId)

    const areaChunks: any[][] = []
    for await (const chunk of getAllAreas(10)) {
      areaChunks.push(chunk)
    }
    const exportedAreas = JSON.parse(JSON.stringify(areaChunks.flat()))
    const exportedCrag = exportedAreas.find((a: any) => a.area_name === 'Export UUID Crag')
    expect(exportedCrag.metadata.area_id).toMatch(uuidPattern)
    expect(exportedCrag.metadata.area_id).toBe(muuidToString(crag.metadata.area_id))
    expect(exportedCrag.climbs[0]._id).toMatch(uuidPattern)
    expect(exportedCrag.climbs[0]._id).toBe(climbId)
  })

  it('getAllClimbs streams climbs with parent area ancestors and pathTokens', async () => {
    const areas = MutableAreaDataSource.getInstance()
    const climbs = MutableClimbDataSource.getInstance()
    const usa = await areas.addCountry('usa')
    const state = await areas.addArea(user, 'Export Climb State', usa.metadata.area_id)
    const crag = await areas.addArea(user, 'Export Climb Crag', state.metadata.area_id)
    await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Export Climb One', disciplines: { sport: true }, grade: '5.9' },
      { name: 'Export Climb Two', disciplines: { sport: true }, grade: '5.10a' }
    ])

    const chunks: any[][] = []
    for await (const chunk of getAllClimbs(1)) {
      chunks.push(chunk)
    }

    expect(chunks.map(c => c.length)).toEqual([1, 1])
    const allClimbs = chunks.flat()
    expect(allClimbs.map(c => c.name).sort()).toEqual(['Export Climb One', 'Export Climb Two'])
    const cragUuid = muuidToString(crag.metadata.area_id)
    for (const climb of allClimbs) {
      expect(climb.pathTokens).toEqual([
        'United States of America', 'Export Climb State', 'Export Climb Crag'
      ])
      expect(climb.ancestors).toContain(cragUuid)
    }
  })
})
