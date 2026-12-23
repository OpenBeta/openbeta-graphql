import { getScale, GradeScales, GradeScalesTypes } from '@openbeta/sandbag'
import isoCountries from 'i18n-iso-countries'
import { DisciplineType, ClimbGradeContextType } from './db/ClimbTypes.js'

/**
 * Grade systems have minor variations between countries. gradeContext is a
 * short abbreviated string that identifies the context in which the grade was assigned
 * and should signify a regional or national variation that may be considered within
 * grade comparisons.
 *
 * Todo:  move this to @openbeta/sandbag library
 */
export enum GradeContexts {
  /** Alaska (United States) */
  ALSK = 'ALSK',
  /** Australia */
  AU = 'AU',
  /** Brazil */
  BRZ = 'BRZ',
  FIN = 'FIN',
  FR = 'FR',
  HK = 'HK',
  NWG = 'NWG',
  POL = 'POL',
  SA = 'SA',
  /** Sweden */
  SWE = 'SWE',
  SX = 'SX',
  UIAA = 'UIAA',
  /** United Kingdom */
  UK = 'UK',
  /** United States of Ameria */
  US = 'US'
}

/**
 * A conversion from grade context to corresponding grade type / scale
 * Todo: move this to @openbeta/sandbag
 */
export const gradeContextToGradeScales: Partial<Record<GradeContexts, ClimbGradeContextType>> = {
  [GradeContexts.AU]: {
    trad: GradeScales.EWBANK,
    sport: GradeScales.EWBANK,
    bouldering: GradeScales.VSCALE,
    tr: GradeScales.EWBANK,
    deepwatersolo: GradeScales.EWBANK,
    alpine: GradeScales.YDS,
    mixed: GradeScales.YDS,
    aid: GradeScales.AID,
    snow: GradeScales.YDS, // is this the same as alpine?
    ice: GradeScales.WI
  },
  [GradeContexts.US]: {
    trad: GradeScales.YDS,
    sport: GradeScales.YDS,
    bouldering: GradeScales.VSCALE,
    tr: GradeScales.YDS,
    deepwatersolo: GradeScales.YDS,
    alpine: GradeScales.YDS,
    mixed: GradeScales.YDS,
    aid: GradeScales.AID,
    snow: GradeScales.YDS, // is this the same as alpine?
    ice: GradeScales.WI
  },
  [GradeContexts.FR]: {
    trad: GradeScales.FRENCH,
    sport: GradeScales.FRENCH,
    bouldering: GradeScales.FONT,
    tr: GradeScales.FRENCH,
    deepwatersolo: GradeScales.FRENCH,
    alpine: GradeScales.FRENCH,
    mixed: GradeScales.FRENCH,
    aid: GradeScales.AID,
    snow: GradeScales.FRENCH, // is this the same as alpine?
    ice: GradeScales.WI
  },
  [GradeContexts.SA]: {
    trad: GradeScales.FRENCH,
    sport: GradeScales.FRENCH,
    bouldering: GradeScales.FONT,
    tr: GradeScales.FRENCH,
    deepwatersolo: GradeScales.FRENCH,
    alpine: GradeScales.FRENCH,
    mixed: GradeScales.FRENCH,
    aid: GradeScales.AID,
    snow: GradeScales.FRENCH, // SA does not have a whole lot of snow
    ice: GradeScales.WI
  },
  [GradeContexts.UIAA]: {
    trad: GradeScales.UIAA,
    sport: GradeScales.UIAA,
    bouldering: GradeScales.FONT,
    tr: GradeScales.UIAA,
    deepwatersolo: GradeScales.FRENCH,
    alpine: GradeScales.UIAA,
    mixed: GradeScales.UIAA, // TODO: change to MI scale, once added
    aid: GradeScales.UIAA,
    snow: GradeScales.UIAA, // TODO: remove `snow` since it duplicates `ice`
    ice: GradeScales.WI
  },
  [GradeContexts.BRZ]: {
    trad: GradeScales.BRAZILIAN_CRUX,
    sport: GradeScales.BRAZILIAN_CRUX,
    bouldering: GradeScales.VSCALE,
    tr: GradeScales.BRAZILIAN_CRUX,
    deepwatersolo: GradeScales.BRAZILIAN_CRUX,
    alpine: GradeScales.BRAZILIAN_CRUX,
    mixed: GradeScales.BRAZILIAN_CRUX,
    aid: GradeScales.AID,
    // definitely no ice in brazil, however once this guy
    // top roped a fragile frozen waterfall with ice picks
    // and crampons:
    ice: GradeScales.WI,
    // whenever it snows in brazil, you see it in the news
    snow: GradeScales.WI
  },
  [GradeContexts.ALSK]: {
    trad: GradeScales.YDS,
    sport: GradeScales.YDS,
    bouldering: GradeScales.VSCALE,
    tr: GradeScales.YDS,
    deepwatersolo: GradeScales.YDS,
    alpine: GradeScales.YDS,
    mixed: GradeScales.YDS,
    aid: GradeScales.AID,
    snow: GradeScales.YDS,
    ice: GradeScales.WI
  },
  [GradeContexts.NWG]: {
    trad: GradeScales.NORWEGIAN,
    sport: GradeScales.NORWEGIAN,
    bouldering: GradeScales.FONT,
    tr: GradeScales.NORWEGIAN,
    deepwatersolo: GradeScales.NORWEGIAN,
    alpine: GradeScales.NORWEGIAN,
    mixed: GradeScales.NORWEGIAN,
    aid: GradeScales.AID,
    snow: GradeScales.NORWEGIAN,
    ice: GradeScales.WI
  },
  [GradeContexts.SX]: {
    trad: GradeScales.SAXON,
    sport: GradeScales.SAXON,
    bouldering: GradeScales.FONT,
    tr: GradeScales.SAXON,
    deepwatersolo: GradeScales.SAXON,
    alpine: GradeScales.SAXON,
    mixed: GradeScales.SAXON,
    aid: GradeScales.AID,
    snow: GradeScales.SAXON,
    ice: GradeScales.WI
  },
  [GradeContexts.FIN]: {
    // Finnish route grades aren't available in sandbag yet.
    bouldering: GradeScales.FONT,
    aid: GradeScales.AID,
    ice: GradeScales.WI
  },
  [GradeContexts.HK]: {
    // Hong Kong sport climbs use French grades and boulder problems use Font.
    sport: GradeScales.FRENCH,
    bouldering: GradeScales.FONT,
    tr: GradeScales.FRENCH,
    deepwatersolo: GradeScales.FRENCH,
    aid: GradeScales.AID,
    ice: GradeScales.WI
  },
  [GradeContexts.POL]: {
    // Kurtyka route grades aren't available in sandbag yet.
    bouldering: GradeScales.FONT,
    aid: GradeScales.AID,
    ice: GradeScales.WI
  },
  [GradeContexts.SWE]: {
    // Swedish route grades aren't available in sandbag yet.
    bouldering: GradeScales.FONT,
    aid: GradeScales.AID,
    ice: GradeScales.WI
  },
  [GradeContexts.UK]: {
    // British trad grades aren't available in sandbag yet. Sport and bouldering can still be added.
    sport: GradeScales.FRENCH,
    bouldering: GradeScales.FONT,
    aid: GradeScales.AID,
    ice: GradeScales.WI
  }
}

/**
 * Convert a human-readable grade to the appropriate grade object.
 * @param gradeStr human-readable, eg: '5.9' or '5c'.
 * @param disciplines the climb disciplines
 * @param context grade context
 * @returns grade object
 */
export const createGradeObject = (gradeStr: string, disciplines: DisciplineType | undefined, context: ClimbGradeContextType | undefined): Partial<Record<GradeScalesTypes, string>> | undefined => {
  if (disciplines == null || context == null) return undefined
  return Object.keys(disciplines).reduce<Partial<Record<GradeScalesTypes, string>> | undefined>((acc, curr) => {
    const discipline = curr as keyof DisciplineType
    if (disciplines[discipline] === true) {
      const scaleTxt = context[discipline]
      if (scaleTxt == null) return acc
      const scaleApi = getScale(scaleTxt)
      const score = scaleApi?.getScore(gradeStr)
      const isValid = score != null && (Array.isArray(score) || !(score < 0))
      if (scaleApi != null && isValid) {
        // only assign valid grade
        if (acc == null) {
          acc = {
            [scaleTxt]: gradeStr
          }
        } else {
          acc[scaleTxt] = gradeStr
        }
      }
    }
    return acc
  }, undefined)
}

/**
 * A record of all countries with a default grade context that is not US
 */
const COUNTRIES_DEFAULT_NON_US_GRADE_CONTEXT: Record<string, GradeContexts> = {
  AND: GradeContexts.FR,
  ATF: GradeContexts.FR,
  AUS: GradeContexts.AU,
  AUT: GradeContexts.UIAA,
  AZE: GradeContexts.UIAA,
  BEL: GradeContexts.FR,
  BGR: GradeContexts.UIAA,
  BIH: GradeContexts.FR,
  BLR: GradeContexts.UIAA,
  BRA: GradeContexts.BRZ,
  BWA: GradeContexts.SA,
  CHE: GradeContexts.FR,
  CUB: GradeContexts.FR,
  CZE: GradeContexts.UIAA,
  DEU: GradeContexts.UIAA,
  DNK: GradeContexts.UIAA,
  EGY: GradeContexts.FR,
  ESP: GradeContexts.FR,
  EST: GradeContexts.FR,
  FIN: GradeContexts.FIN,
  FRA: GradeContexts.FR,
  GBR: GradeContexts.UK,
  GRC: GradeContexts.FR,
  GUF: GradeContexts.FR,
  HKG: GradeContexts.HK,
  HRV: GradeContexts.FR,
  HUN: GradeContexts.UIAA,
  IOT: GradeContexts.UK,
  IRL: GradeContexts.UK,
  ITA: GradeContexts.FR,
  JEY: GradeContexts.UK,
  JOR: GradeContexts.FR,
  KEN: GradeContexts.UK,
  KGZ: GradeContexts.FR,
  LAO: GradeContexts.FR,
  LIE: GradeContexts.FR,
  LSO: GradeContexts.SA,
  LTU: GradeContexts.FR,
  LUX: GradeContexts.FR,
  LVA: GradeContexts.FR,
  MAR: GradeContexts.FR,
  MCO: GradeContexts.FR,
  MDA: GradeContexts.FR,
  MDG: GradeContexts.FR,
  MKD: GradeContexts.FR,
  MLT: GradeContexts.FR,
  MNE: GradeContexts.UIAA,
  MYS: GradeContexts.FR,
  NAM: GradeContexts.SA,
  NCL: GradeContexts.FR,
  NLD: GradeContexts.FR,
  NOR: GradeContexts.NWG,
  NZL: GradeContexts.AU,
  PER: GradeContexts.FR,
  PNG: GradeContexts.AU,
  POL: GradeContexts.POL,
  PRT: GradeContexts.FR,
  PYF: GradeContexts.FR,
  ROU: GradeContexts.FR,
  RUS: GradeContexts.FR,
  SGP: GradeContexts.FR,
  SRB: GradeContexts.FR,
  SVK: GradeContexts.UIAA,
  SVN: GradeContexts.FR,
  SWE: GradeContexts.SWE,
  THA: GradeContexts.FR,
  TON: GradeContexts.AU,
  TUN: GradeContexts.FR,
  TUR: GradeContexts.FR,
  UGA: GradeContexts.SA,
  UKR: GradeContexts.FR,
  VNM: GradeContexts.FR,
  ZAF: GradeContexts.SA
}

/**
 *
 * @returns all countries with their default grade context
 */
export const getCountriesDefaultGradeContext = (): { [x: string]: GradeContexts } => {
  const countries = { ...COUNTRIES_DEFAULT_NON_US_GRADE_CONTEXT }
  for (const alpha3Code in isoCountries.getAlpha3Codes()) {
    // Any country not found will have a US Grade Context
    if (!(alpha3Code in countries)) {
      countries[alpha3Code] = GradeContexts.US
    }
  }
  return countries
}

export const validDisciplines: Array<keyof DisciplineType> = [
  'trad',
  'sport',
  'bouldering',
  'deepwatersolo',
  'alpine',
  'snow',
  'ice',
  'mixed',
  'aid',
  'tr'
]

/**
 * Perform runtime validation of climb discipline object
 * @param disciplineObj IClimbType
 */
export const sanitizeDisciplines = (disciplineObj: Partial<DisciplineType> | undefined): DisciplineType | undefined => {
  if (disciplineObj == null) return undefined

  const output = validDisciplines.reduce((acc, current) => {
    if (disciplineObj?.[current] != null) {
      acc[current] = disciplineObj[current]
    } else {
      acc[current] = false
    }
    return acc
  }, {})
  // @ts-expect-error
  if (disciplineObj?.boulder != null) {
    // @ts-expect-error
    output.bouldering = disciplineObj.boulder
  }
  return output as DisciplineType
}

export const defaultDisciplines = (): DisciplineType => ({
  trad: false,
  sport: false,
  bouldering: false,
  deepwatersolo: false,
  alpine: false,
  snow: false,
  ice: false,
  mixed: false,
  aid: false,
  tr: false
})
