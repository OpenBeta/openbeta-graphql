import { areaDensity, bboxFrom, bboxFromList } from '../geo-utils.js'

describe('geo utilities', () => {
  it('returns undefined bbox for missing point', () => {
    expect(bboxFrom(undefined)).toBeUndefined()
  })

  it('creates a bbox around a point', () => {
    const point = { type: 'Point' as const, coordinates: [-121.1, 44.3] }
    const bbox = bboxFrom(point)
    expect(bbox).toHaveLength(4)
    expect(bbox![0]).toBeLessThan(-121.1)
    expect(bbox![2]).toBeGreaterThan(-121.1)
    expect(bbox![1]).toBeLessThan(44.3)
    expect(bbox![3]).toBeGreaterThan(44.3)
  })

  it('merges bounding boxes from a list', () => {
    const merged = bboxFromList([
      [-122, 44, -121, 45],
      [-120, 43, -119, 44]
    ])
    expect(merged).toEqual([-122, 43, -119, 45])
  })

  it('calculates area density with a minimum area floor', () => {
    // Tiny bbox (~1km^2 or less) should use the 5 km^2 minimum floor.
    expect(areaDensity([-121, 44, -121.001, 44.001], 10)).toBeCloseTo(2)
    expect(areaDensity(undefined, 10)).toBe(0)
    expect(areaDensity([-121, 44, -121.001] as any, 10)).toBe(0)
  })

  it('calculates area density for a larger bbox', () => {
    const density = areaDensity([-122, 44, -121, 45], 100)
    expect(density).toBeGreaterThan(0)
    expect(density).toBeLessThan(100)
  })
})
