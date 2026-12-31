import { GraphQLError } from 'graphql'
import { ApolloServerErrorCode } from '@apollo/server/errors'
import { MongoDataSource } from 'apollo-datasource-mongodb'
import mongoose from 'mongoose'
import { Filter } from 'mongodb'
import muuid from 'uuid-mongodb'
import bboxPolygon from '@turf/bbox-polygon'

import { getAreaModel, getMediaObjectModel } from '../db/index.js'
import { AreaType } from '../db/AreaTypes'
import {
  AreaFilterParams,
  BBoxType,
  ComparisonFilterParams,
  CragsNear,
  GQLFilter,
  LeafStatusParams,
  PathTokenParams,
  StatisticsType
} from '../types'
import { getClimbModel } from '../db/ClimbSchema.js'
import { ClimbGQLQueryType } from '../db/ClimbTypes.js'
import { logger } from '../logger.js'
import { validDisciplines } from '../GradeUtils.js'

export default class AreaDataSource extends MongoDataSource<AreaType> {
  areaModel = getAreaModel()
  climbModel = getClimbModel()
  mediaObjectModal = getMediaObjectModel()

  async findAreasByFilter (filters?: GQLFilter): Promise<any> {
    let mongoFilter: any = {}
    if (filters !== undefined) {
      mongoFilter = Object.entries(filters).reduce<Filter<AreaType>>((acc, [key, filter]): Filter<AreaType> => {
        switch (key) {
          case 'area_name': {
            const areaFilter = (filter as AreaFilterParams)
            const param = areaFilter.exactMatch !== true ? new RegExp(areaFilter.match, 'ig') : areaFilter.match
            acc.area_name = param
            break
          }
          case 'leaf_status': {
            const leafFilter = filter as LeafStatusParams
            acc['metadata.leaf'] = leafFilter.isLeaf
            break
          }

          // Add score conversion to climbs
          case 'path_tokens': {
            const pathFilter = filter as PathTokenParams
            if (pathFilter.exactMatch === true) {
              acc.pathTokens = pathFilter.tokens
            } else {
              const filter: Record<string, any> = {}
              filter.$all = pathFilter.tokens
              if (pathFilter.size !== undefined) {
                filter.$size = pathFilter.size
              }
              acc.pathTokens = filter
            }
            break
          }
          case 'field_compare': {
            const comparisons = {}
            for (const f of filter as ComparisonFilterParams[]) {
              const { field, num, comparison } = f
              const currFiled = comparisons[field]
              if (currFiled === undefined) {
                comparisons[field] = { [`$${comparison}`]: num }
              } else {
                comparisons[field] = { ...currFiled, [`$${comparison}`]: num }
              }
              acc = { ...acc, ...comparisons }
            }
            break
          }
          default:
            break
        }
        return acc
      }, {})
    }

    mongoFilter._deleting = { $eq: null } // marked for deletion

    // Todo: figure whether we need to populate 'climbs' array
    return this.collection.find(mongoFilter)
  }

  async findManyByPathHash (pathHashes: string[]): Promise<any> {
    return await this.collection.aggregate([
      { $match: { pathHash: { $in: pathHashes } } },
      { $addFields: { __order: { $indexOfArray: [pathHashes, '$pathHash'] } } },
      { $sort: { __order: 1 } }
    ]).toArray()
  }

  async listAllCountries (): Promise<any> {
    try {
      return await this.areaModel.find({ pathTokens: { $size: 1 } }).lean()
    } catch (e) {
      logger.error(e)
      return []
    }
  }

  async findOneAreaByUUID (uuid: muuid.MUUID): Promise<AreaType> {
    const rs = await this.areaModel
      .aggregate([
        { $match: { 'metadata.area_id': uuid, _deleting: { $eq: null } } },
        {
          $lookup: {
            from: 'climbs', // other collection name
            localField: 'climbs',
            foreignField: '_id',
            as: 'climbs' // clobber array of climb IDs with climb objects
          }
        },
        {
          $set: {
            'climbs.gradeContext': '$gradeContext' // manually set area's grade context to climb
          }
        }
      ])

    if (rs != null && rs.length === 1) {
      return rs[0]
    }
    throw new Error(`Area ${uuid.toString()} not found.`)
  }

  async findAreasByIds (ids: mongoose.Types.ObjectId[]): Promise<Map<string, AreaType>> {
    const areas = await this.collection.find({ _id: { $in: ids } }).toArray()
    return new Map(areas.map(area => [area._id.toHexString(), area]))
  }

  async findAreasByUuids (uuids: muuid.MUUID[]): Promise<AreaType[]> {
    return await this.areaModel.find({ 'metadata.area_id': { $in: uuids }, _deleting: { $eq: null } }).lean()
  }

  async findManyClimbsByUuids (uuidList: muuid.MUUID[]): Promise<any> {
    const rs = await this.climbModel.find().where('_id').in(uuidList)
    return rs
  }

  async computeImageByteSum (uuid: muuid.MUUID): Promise<number> {
    const area = await this.areaModel.findOne({ 'metadata.area_id': uuid }, { ancestors: 1 }).lean()
    if (area == null) {
      return 0
    }
    const sums = await this.computeImageByteSums([area.ancestors])
    return sums.get(area.ancestors) ?? 0
  }

  /**
   * Total size of the media tagged to each area's subtree, including its climbs.
   * @param ancestorPaths comma-separated ancestor ids of each area, ending with the area's own id
   * @returns size in bytes by ancestor path
   */
  async computeImageByteSums (ancestorPaths: string[]): Promise<Map<string, number>> {
    const sums = new Map<string, number>(ancestorPaths.map(path => [path, 0]))
    const rootPaths = ancestorPaths.filter(path =>
      !ancestorPaths.some(other => path.startsWith(`${other},`))
    )
    if (rootPaths.length === 0) {
      return sums
    }

    const descendants = await this.areaModel.find(
      { $or: rootPaths.map(path => ({ ancestors: { $regex: new RegExp(`^${path}(?:,|$)`) } })) },
      { ancestors: 1, 'metadata.area_id': 1, climbs: 1 }
    ).lean()

    const targetIds: muuid.MUUID[] = []
    const ancestorPathsByTargetId = new Map<string, string[]>()
    const addTarget = (id: muuid.MUUID, ancestors: string): void => {
      const key = id.toUUID().toString()
      const paths = ancestorPathsByTargetId.get(key)
      if (paths == null) {
        targetIds.push(id)
        ancestorPathsByTargetId.set(key, [ancestors])
      } else {
        paths.push(ancestors)
      }
    }
    for (const area of descendants) {
      addTarget(area.metadata.area_id, area.ancestors)
      for (const climbId of area.climbs as muuid.MUUID[]) {
        addTarget(climbId, area.ancestors)
      }
    }

    const media = await this.mediaObjectModal.find(
      { 'entityTags.targetId': { $in: targetIds } },
      { size: 1, 'entityTags.targetId': 1 }
    ).lean()

    for (const medium of media) {
      const matchedPaths = new Set<string>()
      for (const tag of medium.entityTags ?? []) {
        const tagPaths = ancestorPathsByTargetId.get(tag.targetId.toUUID().toString()) ?? []
        for (const tagPath of tagPaths) {
          const ids = tagPath.split(',')
          for (let depth = 1; depth <= ids.length; depth++) {
            const path = ids.slice(0, depth).join(',')
            if (sums.has(path)) {
              matchedPaths.add(path)
            }
          }
        }
      }
      for (const path of matchedPaths) {
        sums.set(path, (sums.get(path) ?? 0) + (medium.size ?? 0))
      }
    }
    return sums
  }

  /**
   * Find a climb by uuid.  Also return the parent area object (crag or boulder).
   *
   * SQL equivalent:
   * ```sql
   * SELECT
   *   climbs.*,
   *   areas.ancestors as ancestors,
   *   areas.pathTokens as pathTokens,
   *   (select * from areas) as parent
   * FROM climbs, areas
   * WHERE
   *   climbs.metadata.areaRef == areas.metadata.area_id
   * ```
   * @param uuid climb uuid
   */
  async findOneClimbByUUID (uuid: muuid.MUUID): Promise<ClimbGQLQueryType | null> {
    const climbs = await this.findClimbsWithParentByUuids([uuid])
    return climbs[0] ?? null
  }

  /**
   * Find climbs along with their parent area, and the path tokens and ancestors that come from it.
   */
  async findClimbsWithParentByUuids (uuids: muuid.MUUID[]): Promise<ClimbGQLQueryType[]> {
    return await this.climbModel
      .aggregate([
        { $match: { _id: { $in: uuids } } },
        // Stage to ensure all discipline fields exist and are booleans. This data may not exist
        // for chronology reasons and is an easier fix than doing migrations.
        {
          $addFields: {
            ...validDisciplines.reduce((prev, curr) => {
              prev[`type.${curr}`] = { $ifNull: [`$type.${curr}`, false] }
              return prev
            }, {}
            ),
            // This ensures 'type' is an object, so the above $ifNull
            // operations work correctly on their fields.
            disciplines: { $ifNull: ['$type', {}] }
          }
        },
        {
          $lookup: {
            from: 'areas', // other collection name
            localField: 'metadata.areaRef',
            foreignField: 'metadata.area_id',
            as: 'parent' // add a new parent field
          }
        },
        { $unwind: '$parent' }, // Previous stage returns as an array of 1 element. 'unwind' turn it into an object.
        {
          $set: {
          // create aliases
            pathTokens: '$parent.pathTokens',
            ancestors: '$parent.ancestors'
          }
        }
      ])
  }

  /**
   * Find all descendants (inclusive) starting from path
   * @param path comma-separated _id's of area
   * @param isLeaf
   * @returns array of areas
   */
  async findDescendantsByPath (path: string, isLeaf: boolean = false): Promise<AreaType[]> {
    const regex = new RegExp(`^${path}`)
    const data = this.collection.find({ ancestors: regex, 'metadata.leaf': isLeaf })
    return await data.toArray()
  }

  /**
   * Get whole db stats
   * @returns
   */
  async getStats (): Promise<StatisticsType> {
    const stats = {
      totalClimbs: 0,
      totalCrags: 0
    }
    const agg1 = await this.climbModel.countDocuments()

    const agg2 = await this.areaModel.aggregate([{ $match: { 'metadata.leaf': true } }])
      .count('totalCrags')

    if (agg2.length === 1) {
      const totalClimbs = agg1
      const totalCrags = agg2[0].totalCrags
      return {
        totalClimbs,
        totalCrags
      }
    }

    return stats
  }

  async getCragsNear (
    placeId: string,
    lnglat: [number, number],
    minDistance: number,
    maxDistance: number,
    includeCrags: boolean = false): Promise<CragsNear[]> {
    const rs = await this.areaModel.aggregate([
      {
        $geoNear: {
          near: { type: 'Point', coordinates: lnglat },
          key: 'metadata.lnglat',
          distanceField: 'distance',
          distanceMultiplier: 0.001,
          minDistance,
          maxDistance,
          query: { 'metadata.leaf': true },
          spherical: true
        }
      },
      {
        // Exclude climbs in this crag to reduce result size.
        // This will result in climbs: null
        // We'll set them to [] in the end to avoid potential unexpected null problems.
        $unset: ['climbs']
      },
      {
        // group result by 'distance' from center
        $bucket: {
          groupBy: '$distance',
          boundaries: [
            0, 48, 96, 160, 240
          ],
          default: 'theRest',
          output: {
            count: {
              $sum: 1
            },
            // Only include crags data (a lot) if needed
            crags: {
              $push: includeCrags ? '$$ROOT' : ''
            }
          }
        }
      },
      { $unset: 'crags.distance' }, // remove 'distance' field
      { $set: { 'crags.climbs': [] } }, // set to empty []
      // this is a hack to add an arbitrary token to make the graphql result uniquely identifiable for Apollo client-side cache.  Todo: look for a better way as this could be potential injection.
      { $addFields: { placeId } }])
    return rs
  }

  async findCragsWithin (bbox: BBoxType, zoom: number): Promise<any> {
    const polygon = bboxPolygon(bbox)
    const filter = {
      'metadata.lnglat': {
        $geoWithin: {
          $geometry: polygon.geometry
        }
      },
      'metadata.leaf': zoom >= 11
    }
    return await this.areaModel.find(filter).lean()
  }

  async bulkDownloadAreas (ancestors: string[], limit: number = 500, offset: number = 0): Promise<AreaType[]> {
    if (ancestors.length < 2) {
      throw new GraphQLError('Must provide at least 2 ancestors.', {
        extensions: {
          code: ApolloServerErrorCode.BAD_USER_INPUT
        }
      })
    }
    const ancestorsCSV = ancestors.join(',')
    return await this.findDescendantsByPathPaginated(ancestorsCSV, limit, offset)
  }

  /**
   * Find all descendants (inclusive) starting from path with pagination
   * @param path comma-separated _id's of area
   * @param limit maximum number of results
   * @param offset number of results to skip
   * @returns array of areas
   */
  async findDescendantsByPathPaginated (path: string, limit: number = 500, offset: number = 0): Promise<AreaType[]> {
    const regex = new RegExp(`^${path}`)
    const filter: any = { ancestors: regex, _deleting: { $eq: null } }
    return await this.collection
      .find(filter)
      .skip(offset)
      .limit(limit)
      .toArray()
  }
}
