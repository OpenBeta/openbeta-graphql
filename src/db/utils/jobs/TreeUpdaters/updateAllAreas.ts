import mongoose from 'mongoose'
import { featureCollection, BBox, Point, Polygon, Feature } from '@turf/helpers'
import bbox2Polygon from '@turf/bbox-polygon'
import bboxFromGeojson from '@turf/bbox'
import convexHull from '@turf/convex'

import { getAreaModel } from '../../../AreaSchema.js'
import { AreaType, AggregateType } from '../../../AreaTypes.js'
import { areaDensity } from '../../../../geo-utils.js'
import { mergeAggregates, setAggregate } from '../../Aggregate.js'
import { ChangeRecordMetadataType } from '../../../../db/ChangeLogType.js'
import { inChunks } from '../inChunks.js'

const HAS_CHILDREN = { 'metadata.leaf': { $ne: true }, 'children.0': { $exists: true } }

type AreaMongoType = mongoose.Document<unknown, any, AreaType> & AreaType

/**
 * Recalculate the stats of every area that has children, from the bottom of the tree to the top:
 * 1. Starting from the states and provinces, collect the IDs of the areas at each level.
 * 2. From the deepest level up, combine the stats of the children and save them to their parent.
 *
 * Only IDs are kept for the whole tree. Areas are loaded in small chunks, because loading whole
 * states at once used more memory than the database has.
 */
export const updateAllAreas = async (): Promise<void> => {
  const areaModel = getAreaModel('areas')
  const countries = await areaModel.find({ pathTokens: { $size: 1 } }, { _id: 1 }).lean()

  const states = await areaModel.find({ pathTokens: { $size: 2 }, ...HAS_CHILDREN }, { _id: 1 }).lean()

  const levels = [countries.map(({ _id }) => _id)]
  let parents = states.map(({ _id }) => _id)
  while (parents.length > 0) {
    levels.push(parents)
    parents = await findSubParents(parents)
  }

  for (const level of levels.reverse()) {
    await inChunks(level, async (ids) => {
      for (const area of await areaModel.find({ _id: { $in: ids } })) {
        const children = await areaModel
          .find({ _id: { $in: area.children } }, {
            totalClimbs: 1, density: 1, aggregate: 1, 'metadata.bbox': 1, 'metadata.lnglat': 1, 'metadata.polygon': 1
          })
          .lean()
        // Keep the order of `area.children`, which decides the order of the grades
        const byId = new Map(children.map(child => [child._id.toString(), child]))
        const ordered = area.children.flatMap(id => byId.get(id.toString()) ?? [])
        await nodesReducer(ordered.map(leafReducer), area)
      }
    })
  }
}

/** IDs of the children that have children of their own. */
const findSubParents = async (parents: mongoose.Types.ObjectId[]): Promise<mongoose.Types.ObjectId[]> => {
  const areaModel = getAreaModel('areas')
  const subParents: mongoose.Types.ObjectId[] = []
  await inChunks(parents, async (ids) => {
    const areas = await areaModel.find({ _id: { $in: ids } }, { children: 1 }).lean()
    const found = await areaModel.find({
      _id: { $in: areas.flatMap(({ children }) => children) },
      ...HAS_CHILDREN
    }, { _id: 1 }).lean()
    subParents.push(...found.map(({ _id }) => _id))
  })
  return subParents
}

export interface StatsSummary {
  density: number
  totalClimbs: number
  bbox?: BBox
  lnglat?: Point
  aggregate: AggregateType
  polygon?: Polygon
}

/**
 * Calculate stats for leaf node (crag).  Can also be used
 * to collect stats for an area.
 * @param node leaf area/crag
 * @returns aggregate type
 */
export const leafReducer = (node: AreaType): StatsSummary => {
  return {
    totalClimbs: node.totalClimbs,
    bbox: node.metadata.bbox,
    lnglat: node.metadata.lnglat,
    polygon: node.metadata.polygon,
    density: node.density,
    aggregate: node.aggregate ?? {
      byGrade: [],
      byDiscipline: {},
      byGradeBand: {
        unknown: 0,
        beginner: 0,
        intermediate: 0,
        advanced: 0,
        expert: 0
      }
    }
  }
}

/**
 * Calculate convex hull polyon contain all child areas
 */
const calculatePolygonFromChildren = (nodes: StatsSummary[]): Feature<Polygon> | null => {
  const childAsPolygons = nodes.reduce<Array<Feature<Polygon>>>((acc, curr) => {
    if (Array.isArray(curr.bbox) && curr?.bbox.length === 4) {
      acc.push(bbox2Polygon(curr.bbox))
    }
    return acc
  }, [])
  const fc = featureCollection(childAsPolygons)
  const polygonFeature = convexHull(fc)
  return polygonFeature
}

interface OPTIONS {
  session: mongoose.ClientSession
  changeRecord: ChangeRecordMetadataType
}

/**
 * Calculate stats from a list of nodes
 * @param childResults nodes
 * @param parent parent node to save stats to
 * @returns Calculated stats
 */
export const nodesReducer = async (childResults: StatsSummary[], parent: AreaMongoType, options?: OPTIONS): Promise<StatsSummary> => {
  const initial: StatsSummary = {
    totalClimbs: 0,
    bbox: undefined,
    lnglat: undefined,
    polygon: undefined,
    density: 0,
    aggregate: {
      byGrade: [],
      byDiscipline: {},
      byGradeBand: {
        unknown: 0,
        beginner: 0,
        intermediate: 0,
        advanced: 0,
        expert: 0
      }
    }
  }
  let nodeSummary: StatsSummary = initial
  if (childResults.length === 0) {
    const { totalClimbs, aggregate, density } = initial
    parent.totalClimbs = totalClimbs
    parent.density = density
    setAggregate(parent, aggregate)
  } else {
    nodeSummary = childResults.reduce((acc, curr) => {
      const { totalClimbs, aggregate, lnglat, bbox } = curr
      return {
        totalClimbs: acc.totalClimbs + totalClimbs,
        bbox,
        lnglat,
        density: -1,
        polygon: undefined,
        aggregate: mergeAggregates(acc.aggregate, aggregate)
      }
    }, initial)

    const polygon = calculatePolygonFromChildren(childResults)
    nodeSummary.polygon = polygon?.geometry
    nodeSummary.bbox = polygon == null ? undefined : bboxFromGeojson(polygon)
    nodeSummary.density = areaDensity(nodeSummary.bbox, nodeSummary.totalClimbs)

    const { totalClimbs, bbox, density, aggregate } = nodeSummary

    parent.totalClimbs = totalClimbs
    parent.metadata.bbox = bbox
    parent.density = density
    setAggregate(parent, aggregate)
    parent.metadata.polygon = nodeSummary.polygon
  }

  if (options != null) {
    const { session, changeRecord } = options
    parent._change = changeRecord
    parent.updatedBy = changeRecord.user
    await parent.save({ session })
  } else {
    await parent.save()
  }
  return nodeSummary
}
