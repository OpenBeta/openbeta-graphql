import muid from 'uuid-mongodb'
import { geometry } from '@turf/helpers'

import { mongoAreaToTypeSense, mongoClimbToTypeSense } from '../Typesense/transformers.js'
import { disciplinesToArray, flattenDisciplines, geoToLatLng } from '../Typesense/Utils.js'
import { AreaType } from '../../AreaTypes.js'
import { ClimbExtType, SafetyType } from '../../ClimbTypes.js'

describe('Typesense transformations', () => {
  it('flattens disciplines and converts to array', () => {
    const disciplines = { sport: true, trad: true, bouldering: false }
    expect(flattenDisciplines(disciplines)).toEqual(expect.objectContaining({
      typeSport: true,
      typeTrad: true,
      typeBouldering: false,
      typeIce: false
    }))
    expect(disciplinesToArray(disciplines).sort()).toEqual(['sport', 'trad'])
    expect(disciplinesToArray({})).toEqual([])
  })

  it('converts GeoJSON lng/lat to lat/lng', () => {
    expect(geoToLatLng({ type: 'Point', coordinates: [-121.1, 44.3] })).toEqual([44.3, -121.1])
    expect(geoToLatLng(undefined)).toBeUndefined()
  })

  it('converts an area document to a Typesense area item', () => {
    const areaId = muid.v4()
    const doc = {
      area_name: 'Test Crag',
      pathTokens: ['USA', 'Test Crag'],
      metadata: {
        area_id: areaId,
        lnglat: { type: 'Point', coordinates: [-121.1, 44.3] },
        leaf: true,
        isDestination: false
      },
      totalClimbs: 12,
      density: 3.5
    } as unknown as AreaType

    const result = mongoAreaToTypeSense(doc)
    expect(result).toEqual({
      id: areaId.toUUID().toString(),
      areaUUID: areaId.toUUID().toString(),
      name: 'Test Crag',
      pathTokens: ['USA', 'Test Crag'],
      areaLatLng: [44.3, -121.1],
      leaf: true,
      isDestination: false,
      totalClimbs: 12,
      density: 3.5
    })
  })

  it('converts a climb document to a Typesense climb item', () => {
    const climbId = muid.v4()
    const doc = {
      _id: climbId,
      name: 'Test Route',
      content: { description: 'Great climb' },
      fa: 'Someone 2020',
      pathTokens: ['USA', 'Test Crag'],
      type: { sport: true, trad: false },
      yds: '5.10a',
      safety: SafetyType.UNSPECIFIED,
      metadata: { lnglat: geometry('Point', [-121.1, 44.3]) }
    } as unknown as ClimbExtType

    const result = mongoClimbToTypeSense(doc)
    expect(result).toEqual({
      climbUUID: climbId.toUUID().toString(),
      climbName: 'Test Route',
      climbDesc: 'Great climb',
      fa: 'Someone 2020',
      areaNames: ['USA', 'Test Crag'],
      disciplines: ['sport'],
      grade: '5.10a',
      safety: SafetyType.UNSPECIFIED.toString(),
      cragLatLng: [44.3, -121.1]
    })
  })

  it('handles minimal climb documents with defaults', () => {
    const climbId = muid.v4()
    const doc = {
      _id: climbId,
      name: 'Minimal',
      pathTokens: [],
      type: {},
      metadata: { lnglat: geometry('Point', [0, 0]) }
    } as unknown as ClimbExtType

    const result = mongoClimbToTypeSense(doc)
    expect(result.climbDesc).toBe('')
    expect(result.fa).toBe('')
    expect(result.grade).toBe('')
    expect(result.safety).toBe(SafetyType.UNSPECIFIED.toString())
  })
})
