import muid from 'uuid-mongodb'

import {
  canonicalizeUsername,
  exhaustiveCheck,
  geojsonPointToLatitude,
  geojsonPointToLongitude,
  muuidToString
} from '../helpers.js'

describe('helper utilities', () => {
  it('converts MUUID to uuid string', () => {
    const value = muid.mode('relaxed').v4()
    expect(muuidToString(value)).toBe(value.toUUID().toString())
  })

  it('throws from exhaustiveCheck', () => {
    expect(() => exhaustiveCheck('unhandled' as never)).toThrow('ERROR! Enum not handled for "unhandled"')
  })

  it('extracts longitude and latitude from GeoJSON points', () => {
    const point = { type: 'Point' as const, coordinates: [-121.1, 44.3] }
    expect(geojsonPointToLongitude(point)).toBe(-121.1)
    expect(geojsonPointToLatitude(point)).toBe(44.3)
    expect(geojsonPointToLongitude(undefined)).toBeUndefined()
    expect(geojsonPointToLatitude(undefined)).toBeUndefined()
  })

  it('canonicalizes usernames by removing non-alphanumeric characters', () => {
    expect(canonicalizeUsername('climb.on-slab_2024')).toBe('climbonslab2024')
    expect(canonicalizeUsername('  Cat Dog  ')).toBe('CatDog')
    expect(canonicalizeUsername('---')).toBe('')
  })
})
