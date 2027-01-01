import muuid, { MUUID } from 'uuid-mongodb'

import MutableAreaDataSource from '../MutableAreaDataSource.js'
import MutableClimbDataSource from '../MutableClimbDataSource.js'
import { bboxFrom } from '../../geo-utils.js'
import { AreaType } from '../../db/AreaTypes.js'
import inMemoryDB from '../../utils/inMemoryDB.js'

describe('Area bounds propagation', () => {
  const user = muuid.v4()
  const lat = 44.36
  const lng = -121.14
  const expectedBbox = bboxFrom({ type: 'Point', coordinates: [lng, lat] }) as number[]
  let areas: MutableAreaDataSource
  let climbs: MutableClimbDataSource
  let country: AreaType
  let region: AreaType

  const bboxOf = async (area: AreaType): Promise<number[]> =>
    Array.from((await areas.findOneAreaByUUID(area.metadata.area_id)).metadata.bbox ?? [])

  const expectBbox = async (area: AreaType, expected: number[]): Promise<void> => {
    const bbox = await bboxOf(area)
    expect(bbox).toHaveLength(expected.length)
    expected.forEach((value, i) => expect(bbox[i]).toBeCloseTo(value, 6))
  }

  const addClimb = async (areaId: MUUID): Promise<string[]> =>
    await climbs.addOrUpdateClimbs(user, areaId, [{ name: 'Climb', disciplines: { sport: true }, grade: '5.9' }])

  beforeAll(async () => {
    await inMemoryDB.connect()
    areas = MutableAreaDataSource.getInstance()
    climbs = MutableClimbDataSource.getInstance()
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    country = await areas.addCountry('usa')
    region = await areas.addArea(user, 'Region', country.metadata.area_id)
  })

  afterAll(async () => {
    await inMemoryDB.close()
  })

  it('updates ancestors when an area without children gets coordinates', async () => {
    const area = await areas.addArea(user, 'Area', region.metadata.area_id)
    await areas.updateArea(user, area.metadata.area_id, { lat, lng })

    await expectBbox(area, expectedBbox)
    await expectBbox(region, expectedBbox)
    await expectBbox(country, expectedBbox)
  })

  it('keeps the bounds of an area with children when its coordinates change', async () => {
    const crag = await areas.addArea(user, 'Crag', region.metadata.area_id, undefined, undefined, true)
    await areas.updateArea(user, crag.metadata.area_id, { lat, lng })
    await areas.updateArea(user, region.metadata.area_id, { lat: 10, lng: 10 })

    await expectBbox(region, expectedBbox)
    await expectBbox(country, expectedBbox)
  })

  describe('area with coordinates but no bounding box', () => {
    let area: AreaType

    beforeEach(async () => {
      area = await areas.addAreaWith({
        user,
        areaName: 'Area',
        parentUuid: region.metadata.area_id,
        lnglat: { type: 'Point', coordinates: [lng, lat] }
      })
      expect(await bboxOf(area)).toHaveLength(0)
    })

    it('updates ancestors when it becomes a crag', async () => {
      await areas.updateArea(user, area.metadata.area_id, { isLeaf: true })

      await expectBbox(area, expectedBbox)
      await expectBbox(country, expectedBbox)
    })

    it('updates ancestors when climbs are added', async () => {
      await addClimb(area.metadata.area_id)

      await expectBbox(area, expectedBbox)
      await expectBbox(country, expectedBbox)
    })
  })

  it('ignores coordinates inherited from the parent', async () => {
    const crag = await areas.addArea(user, 'Crag', region.metadata.area_id)
    await areas.updateArea(user, crag.metadata.area_id, { isLeaf: true })
    await addClimb(crag.metadata.area_id)

    await expectBbox(crag, [])
    await expectBbox(country, [])
    expect((await areas.findOneAreaByUUID(country.metadata.area_id)).totalClimbs).toBe(1)
  })

  it('clears the bounds of ancestors when the last child is deleted', async () => {
    const area = await areas.addArea(user, 'Area', region.metadata.area_id)
    await areas.updateArea(user, area.metadata.area_id, { lat, lng })
    await areas.deleteArea(user, area.metadata.area_id)

    await expectBbox(region, [])
    await expectBbox(country, [])
  })
})
