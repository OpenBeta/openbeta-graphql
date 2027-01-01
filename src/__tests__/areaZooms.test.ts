import { AreaNode, getAreaZooms, getLeafZooms, LngLat } from '../db/utils/jobs/MapTiles/areaZooms.js'

const state: AreaNode = { id: 'state', ancestors: ['state'] }
const region: AreaNode = { id: 'region', ancestors: ['state', 'region'] }
const canyon: AreaNode = { id: 'canyon', ancestors: ['state', 'region', 'canyon'] }

/** Evenly spaced crags along a line of latitude. */
function cragsAcross (degrees: number, count = 10): LngLat[] {
  return Array.from({ length: count }, (_, i) => [-112 + degrees * i / (count - 1), 33])
}

describe('getAreaZooms', () => {
  it('shows larger areas at lower zooms', () => {
    const zooms = getAreaZooms([canyon, region, state], new Map([
      ['state', cragsAcross(6)],
      ['region', cragsAcross(2)],
      ['canyon', cragsAcross(0.2)]
    ]))

    expect(zooms.get('state')).toEqual({ minzoom: 3, maxzoom: 5 })
    expect(zooms.get('region')).toEqual({ minzoom: 4, maxzoom: 7 })
    expect(zooms.get('canyon')).toEqual({ minzoom: 8, maxzoom: 10 })
  })

  it('shows a sub-area after its parent when they are the same size', () => {
    const zooms = getAreaZooms([region, state], new Map([
      ['state', cragsAcross(6)],
      ['region', cragsAcross(6)]
    ]))

    expect(zooms.get('state')).toEqual({ minzoom: 3, maxzoom: 5 })
    expect(zooms.get('region')).toEqual({ minzoom: 4, maxzoom: 6 })
  })

  it('shows a small sub-area as soon as its parent disappears', () => {
    const zooms = getAreaZooms([region, state], new Map([
      ['state', cragsAcross(6)],
      ['region', cragsAcross(0.01)]
    ]))

    expect(zooms.get('region')).toEqual({ minzoom: 6, maxzoom: 10 })
  })

  it('ignores misplaced crags', () => {
    const crags = cragsAcross(0.2, 40)
    const expected = getAreaZooms([state], new Map([['state', crags]]))
    const actual = getAreaZooms([state], new Map([['state', [...crags, [0, 0]]]]))

    expect(actual).toEqual(expected)
  })

  it('shows an area with a single crag before the crag', () => {
    const zooms = getAreaZooms([state], new Map([['state', [[-112, 33]]]]))

    expect(zooms.get('state')).toEqual({ minzoom: 10, maxzoom: 10 })
  })

  it('leaves out areas without crags', () => {
    expect(getAreaZooms([state], new Map()).size).toBe(0)
  })
})

describe('getLeafZooms', () => {
  it('shows a leaf area once its parent disappears', () => {
    const zooms = new Map([['state', { minzoom: 3, maxzoom: 5 }]])

    expect(getLeafZooms(['state', 'crag'], zooms)).toEqual({ minzoom: 6, maxzoom: 11 })
  })

  it('shows a leaf area without a known parent at the highest zoom', () => {
    expect(getLeafZooms(['crag'], new Map())).toEqual({ minzoom: 11, maxzoom: 11 })
  })
})
