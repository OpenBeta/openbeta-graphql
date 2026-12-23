import { getScale } from '@openbeta/sandbag'
import { DisciplineType } from '../db/ClimbTypes.js'
import { sanitizeDisciplines, createGradeObject, gradeContextToGradeScales, GradeContexts } from '../GradeUtils.js'

describe('Test grade utilities', () => {
  it('sanitizes bad discipline object', () => {
    const input = {
      trad: true,
      alpine: false,
      pets: ['cat', 'dog']
    }

    const expected: DisciplineType = {
      trad: true,
      sport: false,
      bouldering: false,
      deepwatersolo: false,
      alpine: false,
      snow: false,
      ice: false,
      mixed: false,
      aid: false,
      tr: false
    }
    expect(sanitizeDisciplines(input)).toEqual(expected)
  })

  it('preserves all disciplines', () => {
    const input: DisciplineType = {
      trad: false,
      sport: false,
      bouldering: true,
      deepwatersolo: false,
      alpine: false,
      snow: false,
      ice: false,
      mixed: false,
      aid: false,
      tr: false
    }
    expect(sanitizeDisciplines(input)).toEqual(input)
  })

  it('creates grade object correctly in US context', () => {
    const context = gradeContextToGradeScales.US
    if (context == null) fail('Bad grade context.  Should not happen.')

    let actual = createGradeObject('5.9', sanitizeDisciplines({ sport: true }), context)
    expect(actual).toEqual({
      yds: '5.9'
    })

    actual = createGradeObject('5.10a', sanitizeDisciplines({ trad: true }), context)
    expect(actual).toEqual({
      yds: '5.10a'
    })

    actual = createGradeObject('A1', sanitizeDisciplines({ aid: true }), context)
    expect(actual).toEqual({
      aid: 'A1'
    })

    actual = createGradeObject('C2+', sanitizeDisciplines({ aid: true }), context)
    expect(actual).toEqual({
      aid: 'C2+'
    })

    actual = createGradeObject('V4', sanitizeDisciplines({ bouldering: true }), context)
    expect(actual).toEqual({
      vscale: 'V4'
    })

    actual = createGradeObject('WI2', sanitizeDisciplines({ ice: true }), context)
    expect(actual).toEqual({
      wi: 'WI2'
    })

    actual = createGradeObject('5.10a', sanitizeDisciplines({ deepwatersolo: true }), context)
    expect(actual).toEqual({
      yds: '5.10a'
    })

    // mismatch input and discipline
    actual = createGradeObject('V4', sanitizeDisciplines({ trad: true }), context)
    expect(actual).toBeUndefined()

    // invalid input
    actual = createGradeObject('6a', sanitizeDisciplines({ trad: true }), context)
    expect(actual).toBeUndefined()
  })

  it.failing('can alpine ice grades to climbs with discipline ice', () => {
    const context = gradeContextToGradeScales.US
    if (context == null) fail('Bad grade context.  Should not happen.')

    const actual = createGradeObject('AI2', sanitizeDisciplines({ ice: true }), context)
    expect(actual).toEqual({
      ai: 'AI2'
    })
  })

  it('creates grade object correctly in AU context', () => {
    const context = gradeContextToGradeScales.AU
    if (context == null) fail('Bad grade context.  Should not happen.')

    let actual = createGradeObject('5', sanitizeDisciplines({ sport: true }), context)
    expect(actual).toEqual({
      ewbank: '5'
    })

    actual = createGradeObject('A2', sanitizeDisciplines({ aid: true }), context)
    expect(actual).toEqual({
      aid: 'A2'
    })

    actual = createGradeObject('C3+', sanitizeDisciplines({ aid: true }), context)
    expect(actual).toEqual({
      aid: 'C3+'
    })

    actual = createGradeObject('v11', sanitizeDisciplines({ bouldering: true }), context)
    expect(actual).toEqual({
      vscale: 'v11'
    })

    actual = createGradeObject('WI4+', sanitizeDisciplines({ ice: true }), context)
    expect(actual).toEqual({
      wi: 'WI4+'
    })

    actual = createGradeObject('17', sanitizeDisciplines({ deepwatersolo: true }), context)
    expect(actual).toEqual({
      ewbank: '17'
    })

    // Invalid input
    actual = createGradeObject('5.9', sanitizeDisciplines({ sport: true }), context)
    expect(actual).toBeUndefined()
  })

  it('creates grade object correctly in FR context', () => {
    const context = gradeContextToGradeScales.FR
    if (context == null) fail('Bad grade context.  Should not happen.')

    let actual = createGradeObject('5a', sanitizeDisciplines({ sport: true }), context)
    expect(actual).toEqual({
      french: '5a'
    })

    actual = createGradeObject('A2', sanitizeDisciplines({ aid: true }), context)
    expect(actual).toEqual({
      aid: 'A2'
    })

    actual = createGradeObject('C1', sanitizeDisciplines({ aid: true }), context)
    expect(actual).toEqual({
      aid: 'C1'
    })

    actual = createGradeObject('7c', sanitizeDisciplines({ bouldering: true }), context)
    expect(actual).toEqual({
      font: '7c'
    })

    actual = createGradeObject('WI6', sanitizeDisciplines({ ice: true }), context)
    expect(actual).toEqual({
      wi: 'WI6'
    })

    actual = createGradeObject('7c+', sanitizeDisciplines({ deepwatersolo: true }), context)
    expect(actual).toEqual({
      french: '7c+'
    })

    // Invalid input
    actual = createGradeObject('5.9', sanitizeDisciplines({ bouldering: true }), context)
    expect(actual).toBeUndefined()
  })

  it('creates grade object correctly in BRZ context', () => {
    const context = gradeContextToGradeScales.BRZ
    if (context == null) { fail('Bad grade context.  Should not happen.') }
    let actual = createGradeObject('V', sanitizeDisciplines({ sport: true }), context)
    expect(actual).toEqual({
      brazilian_crux: 'V'
    })
    actual = createGradeObject('A2', sanitizeDisciplines({ aid: true }), context)
    expect(actual).toEqual({
      aid: 'A2'
    })
    actual = createGradeObject('C1', sanitizeDisciplines({ aid: true }), context)
    expect(actual).toEqual({
      aid: 'C1'
    })
    actual = createGradeObject('V5', sanitizeDisciplines({ bouldering: true }), context)
    expect(actual).toEqual({
      vscale: 'V5'
    })
    actual = createGradeObject('WI6', sanitizeDisciplines({ ice: true }), context)
    expect(actual).toEqual({
      wi: 'WI6'
    })
    actual = createGradeObject('VIIb', sanitizeDisciplines({ deepwatersolo: true }), context)
    expect(actual).toEqual({
      brazilian_crux: 'VIIb'
    })
    // Invalid input
    actual = createGradeObject('5.9', sanitizeDisciplines({ bouldering: true }), context)
    expect(actual).toBeUndefined()
  })

  it('maps every grade context to valid sandbag scales', () => {
    for (const gradeContext of Object.values(GradeContexts)) {
      const scales = gradeContextToGradeScales[gradeContext]
      expect(scales).toBeDefined()
      for (const scaleId of Object.values(scales ?? {})) {
        expect(scaleId).toBeDefined()
        expect(getScale(scaleId)).toBeDefined()
      }
    }
  })

  it('creates grade objects in Norwegian, Saxon and Alaska contexts', () => {
    const nwg = gradeContextToGradeScales[GradeContexts.NWG]
    if (nwg == null) fail('Missing NWG context')
    expect(createGradeObject('7-', sanitizeDisciplines({ sport: true }), nwg)).toEqual({ norwegian: '7-' })
    expect(createGradeObject('6a', sanitizeDisciplines({ bouldering: true }), nwg)).toEqual({ font: '6a' })
    expect(createGradeObject('5.9', sanitizeDisciplines({ sport: true }), nwg)).toBeUndefined()

    const sx = gradeContextToGradeScales[GradeContexts.SX]
    if (sx == null) fail('Missing SX context')
    expect(createGradeObject('7a', sanitizeDisciplines({ sport: true }), sx)).toEqual({ saxon: '7a' })
    expect(createGradeObject('6b', sanitizeDisciplines({ bouldering: true }), sx)).toEqual({ font: '6b' })

    const alsk = gradeContextToGradeScales[GradeContexts.ALSK]
    if (alsk == null) fail('Missing ALSK context')
    expect(createGradeObject('5.11a', sanitizeDisciplines({ sport: true }), alsk)).toEqual({ yds: '5.11a' })
    expect(createGradeObject('V3', sanitizeDisciplines({ bouldering: true }), alsk)).toEqual({ vscale: 'V3' })
  })

  it('supports bouldering and available scales in partial contexts', () => {
    const uk = gradeContextToGradeScales[GradeContexts.UK]
    if (uk == null) fail('Missing UK context')
    expect(createGradeObject('6a', sanitizeDisciplines({ sport: true }), uk)).toEqual({ french: '6a' })
    expect(createGradeObject('6a', sanitizeDisciplines({ bouldering: true }), uk)).toEqual({ font: '6a' })
    expect(createGradeObject('VS 4c', sanitizeDisciplines({ trad: true }), uk)).toBeUndefined()

    const hk = gradeContextToGradeScales[GradeContexts.HK]
    if (hk == null) fail('Missing HK context')
    expect(createGradeObject('6a', sanitizeDisciplines({ sport: true }), hk)).toEqual({ french: '6a' })
    expect(createGradeObject('6a', sanitizeDisciplines({ bouldering: true }), hk)).toEqual({ font: '6a' })

    for (const gradeContext of [GradeContexts.FIN, GradeContexts.POL, GradeContexts.SWE]) {
      const context = gradeContextToGradeScales[gradeContext]
      if (context == null) fail(`Missing ${gradeContext} context`)
      expect(createGradeObject('6a', sanitizeDisciplines({ bouldering: true }), context)).toEqual({ font: '6a' })
      expect(createGradeObject('6a', sanitizeDisciplines({ sport: true }), context)).toBeUndefined()
    }
  })
})
