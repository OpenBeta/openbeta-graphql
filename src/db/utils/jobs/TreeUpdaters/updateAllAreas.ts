import mongoose from 'mongoose'
import { featureCollection, BBox, Point, Polygon, Feature } from '@turf/helpers'
import bbox2Polygon from '@turf/bbox-polygon'
import bboxFromGeojson from '@turf/bbox'
import convexHull from '@turf/convex'
import _ from 'underscore'

import { getAreaModel } from '../../../AreaSchema.js'
import { AreaType, AggregateType } from '../../../AreaTypes.js'
import { areaDensity } from '../../../../geo-utils.js'
import { mergeAggregates } from '../../Aggregate.js'
import { ChangeRecordMetadataType } from '../../../../db/ChangeLogType.js'
import { CHUNK_SIZE, saveStats } from '../statsJob.js'

type AreaMongoType = mongoose.Document<unknown, any, AreaType> & AreaType

/**
 * Recalculate the stats of every area that has children. Go from the deepest areas up to the countries,
 * so that the stats of the children are always ready before those of their parent.
 *
 * Areas are loaded in small chunks, because loading whole states at once used more memory than the
 * database has.
 */
export const updateAllAreas = async (): Promise<void> => {
  const areaModel = getAreaModel('areas')
  const parents = await areaModel
    .find({ 'metadata.leaf': { $ne: true }, 'children.0': { $exists: true } }, 'pathTokens')
    .lean()

  // The keys are numbers, so the groups are in order of depth. A chunk never mixes two levels.
  const chunks = Object.values(_.groupBy(parents, ({ pathTokens }) => pathTokens.length))
    .reverse()
    .flatMap(level => _.chunk(level, CHUNK_SIZE))

  for (const chunk of chunks) {
    const areas = await areaModel
      .find({ _id: { $in: chunk.map(({ _id }) => _id) } }, 'children')
      .populate<{ children: AreaType[] }>({ path: 'children', model: areaModel, select: 'totalClimbs aggregate metadata.bbox' })
      .lean()

    await saveStats(areas.map(({ _id, children }) => {
      const { totalClimbs, density, aggregate, bbox, polygon } = reduceStats(children.map(leafReducer))
      return { _id, stats: { totalClimbs, density, aggregate, 'metadata.bbox': bbox, 'metadata.polygon': polygon } }
    }))
  }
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
 * Combine the stats of child areas
 */
const reduceStats = (childResults: StatsSummary[]): StatsSummary => {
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
  if (childResults.length === 0) return initial

  const nodeSummary = childResults.reduce((acc, curr) => {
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
  return nodeSummary
}

/**
 * Calculate stats from a list of nodes
 * @param childResults nodes
 * @param parent parent node to save stats to
 * @returns Calculated stats
 */
export const nodesReducer = async (childResults: StatsSummary[], parent: AreaMongoType, options?: OPTIONS): Promise<StatsSummary> => {
  const nodeSummary = reduceStats(childResults)
  const { totalClimbs, bbox, density, aggregate, polygon } = nodeSummary
  parent.totalClimbs = totalClimbs
  parent.density = density
  parent.aggregate = aggregate
  if (childResults.length > 0) {
    parent.metadata.bbox = bbox
    parent.metadata.polygon = polygon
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
