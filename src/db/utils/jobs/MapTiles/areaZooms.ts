/** Longitude and latitude in degrees. */
export type LngLat = [number, number]

export interface ZoomRange {
  minzoom: number
  maxzoom: number
}

export interface AreaNode {
  id: string
  /** Area ids from the root area to this area, inclusive. */
  ancestors: string[]
}

/** Highest zoom in the tileset. Every leaf area is shown by then, and stays visible when zooming in further. */
export const MAX_ZOOM = 11

/** Highest zoom for areas that contain other areas, so that they make way for the leaf areas. */
const MAX_PARENT_ZOOM = MAX_ZOOM - 1

/** Width of the world in pixels at zoom 0. */
const WORLD_SIZE = 512

/** An area appears once the area is this many pixels across. */
const MIN_AREA_SIZE = 40

/** An area disappears once the area is this many pixels across. */
const MAX_AREA_SIZE = 400

/** Share of crags ignored at each edge of an area, so that misplaced crags don't inflate its size. */
const OUTLIER_SHARE = 0.05

const MAX_MERCATOR_LATITUDE = 85.0511

/**
 * Computes the zooms at which to show each non-leaf area, based on how large the area is on the map.
 *
 * Sub-areas appear after their parent, and no later than when it disappears, so that zooming in moves down the
 * hierarchy without gaps. Areas without any crags are left out.
 *
 * @param areas Non-leaf areas.
 * @param crags Locations of the leaf areas inside each area, by area id.
 */
export function getAreaZooms (areas: AreaNode[], crags: Map<string, LngLat[]>): Map<string, ZoomRange> {
  const zooms = new Map<string, ZoomRange>()
  const parentsFirst = [...areas].sort((a, b) => a.ancestors.length - b.ancestors.length)

  for (const { id, ancestors } of parentsFirst) {
    const locations = crags.get(id)
    if (locations == null || locations.length === 0) continue

    zooms.set(id, getZoomRange(getSize(locations), getParentZooms(ancestors, zooms)))
  }
  return zooms
}

/** Computes the zooms at which to show a leaf area, which appears once its parent disappears. */
export function getLeafZooms (ancestors: string[], areaZooms: Map<string, ZoomRange>): ZoomRange {
  const parent = getParentZooms(ancestors, areaZooms)
  return { minzoom: parent == null ? MAX_ZOOM : parent.maxzoom + 1, maxzoom: MAX_ZOOM }
}

function getParentZooms (ancestors: string[], zooms: Map<string, ZoomRange>): ZoomRange | undefined {
  return zooms.get(ancestors[ancestors.length - 2])
}

function getZoomRange (size: number, parent?: ZoomRange): ZoomRange {
  // Both are infinite when every crag is at the same location, which the limits below take care of.
  const idealMin = Math.ceil(Math.log2(MIN_AREA_SIZE / size))
  const idealMax = Math.ceil(Math.log2(MAX_AREA_SIZE / size)) - 1

  const earliest = parent == null ? 0 : parent.minzoom + 1
  const latest = parent == null ? MAX_PARENT_ZOOM : parent.maxzoom + 1
  const minzoom = Math.min(clamp(idealMin, earliest, latest), MAX_PARENT_ZOOM)
  const maxzoom = clamp(Math.max(idealMax, (parent?.maxzoom ?? -1) + 1), minzoom, MAX_PARENT_ZOOM)
  return { minzoom, maxzoom }
}

/** Size of the longest side of the area containing the locations, in pixels at zoom 0. */
function getSize (locations: LngLat[]): number {
  const x = locations.map(([lng]) => (lng + 180) / 360)
  const y = locations.map(([, lat]) => toMercatorY(lat))
  return Math.max(getSpread(x), getSpread(y)) * WORLD_SIZE
}

function getSpread (values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const ignored = Math.floor(sorted.length * OUTLIER_SHARE)
  return sorted[sorted.length - 1 - ignored] - sorted[ignored]
}

function toMercatorY (lat: number): number {
  const radians = clamp(lat, -MAX_MERCATOR_LATITUDE, MAX_MERCATOR_LATITUDE) * Math.PI / 180
  return (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2
}

function clamp (value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}
