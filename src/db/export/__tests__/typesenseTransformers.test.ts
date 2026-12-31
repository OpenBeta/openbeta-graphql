import muid from 'uuid-mongodb'
import { geometry } from '@turf/helpers'

import { mongoAreaToTypeSense, mongoClimbToTypeSense } from '../Typesense/transformers.js'
import { disciplinesToArray, flattenDisciplines, geoToLatLng } from '../Typesense/Utils.js'
import { getAreaAlternateNames, parseAreaAliases } from '../Typesense/areaAliases.js'
import { areaSchema } from '../Typesense/TypesenseSchemas.js'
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
      alternateNames: [],
      areaLatLng: [44.3, -121.1],
      leaf: true,
      isDestination: false,
      totalClimbs: 12,
      density: 3.5
    })
  })

  it('includes Indigenous names and curated aliases in alternateNames', () => {
    const areaId = muid.v4()
    const doc = {
      area_name: 'Red River Gorge',
      pathTokens: ['USA', 'Kentucky', 'Red River Gorge'],
      content: {
        description: '',
        areaLocation: '',
        indigenousNames: [
          { name: 'Sḵwx̱wú7mesh' },
          { name: 'Red River Gorge' } // canonical names are not duplicated as aliases
        ]
      },
      metadata: {
        area_id: areaId,
        lnglat: { type: 'Point', coordinates: [-83.7, 37.8] },
        leaf: false,
        isDestination: true
      },
      totalClimbs: 1000,
      density: 2
    } as unknown as AreaType

    const result = mongoAreaToTypeSense(doc)
    expect(result.alternateNames).toEqual(['Sḵwx̱wú7mesh', 'The Red'])
  })

  it('parses curated aliases with comments, name keys, UUID keys, and deduplication', () => {
    const uuid = muid.v4().toUUID().toString()
    const parsed = parseAreaAliases(`
      # comment
      Red River Gorge | The Red | the red
      ${uuid} | Mato Tipila | Bear's Lodge
      red river gorge | Red River Gorge Geological Area
    `)

    expect(parsed.byName.get('red river gorge')).toEqual(['The Red', 'Red River Gorge Geological Area'])
    expect(parsed.byUuid.get(uuid.toLowerCase())).toEqual(['Mato Tipila', "Bear's Lodge"])

    const areaDoc = {
      area_name: 'Red River Gorge',
      metadata: { area_id: muid.from(uuid) },
      content: {
        indigenousNames: [{ name: 'Sḵwx̱wú7mesh' }, { name: 'Sḵwx̱wú7mesh' }]
      }
    } as unknown as AreaType
    expect(getAreaAlternateNames(areaDoc, parsed)).toEqual([
      'Sḵwx̱wú7mesh',
      'Mato Tipila',
      "Bear's Lodge",
      'The Red',
      'Red River Gorge Geological Area'
    ])
  })

  it('rejects malformed or empty alias lines', () => {
    expect(() => parseAreaAliases('Only Area Name')).toThrow(/Invalid area alias line 1/)
    expect(() => parseAreaAliases('Area Name | ')).toThrow(/Invalid area alias line 1/)
    expect(() => parseAreaAliases('Area Name | Alias | ')).toThrow(/Invalid area alias line 1/)
  })

  it('declares alternateNames as a searchable field on the areas schema', () => {
    const field = areaSchema.fields?.find((f: any) => f.name === 'alternateNames')
    expect(field).toEqual(expect.objectContaining({ name: 'alternateNames', type: 'string[]' }))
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
