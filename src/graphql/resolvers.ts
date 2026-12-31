import { makeExecutableSchema } from '@graphql-tools/schema'
import muid, { MUUID } from 'uuid-mongodb'
import fs from 'fs'
import { DocumentNode } from 'graphql'
import { GraphQLJSONObject } from 'graphql-type-json'
import { gql } from 'graphql-tag'

import { CommonResolvers, CommonTypeDef } from './common/index.js'
import { HistoryFieldResolvers, HistoryQueries } from '../graphql/history/index.js'
import { GQLContext, GQLFilter, QueryByIdType, Sort } from '../types'
import { AreaType, CountByDisciplineType, IAreaContent } from '../db/AreaTypes.js'
import { ClimbGQLQueryType, ClimbType } from '../db/ClimbTypes.js'
import { EntityMediaGQLQueryInput } from '../db/MediaObjectTypes.js'
import AreaDataSource from '../model/AreaDataSource.js'
import { MediaMutations, MediaQueries, MediaResolvers } from './media/index.js'
import { AreaMutations, AreaQueries } from './area/index.js'
import { ClimbMutations } from './climb/index.js'
import { OrganizationMutations, OrganizationQueries } from './organization/index.js'
import { TickMutations, TickQueries, TickResolvers } from './tick/index.js'
import { ClimbRatingMutations, ClimbRatingResolvers, AreaRatingResolvers } from './rating/index.js'
import { TagQueries } from './tag/index.js'
import { UserMutations, UserQueries, UserResolvers } from './user/index.js'
import { getAuthorMetadataFromBaseNode } from '../db/utils/index.js'
import { geojsonPointToLatitude, geojsonPointToLongitude } from '../utils/helpers.js'

/**
 * It takes a file name as an argument, reads the file, and returns a GraphQL DocumentNode.
 * A documentnode represents a validated GraphQL schema document (or part thereof)
 * @param {string} file - The name of the file to load.
 * @returns A DocumentNode
 */
function loadSchema (file: string): DocumentNode {
  return gql(fs.readFileSync(`src/graphql/schema/${file}`).toString())
}

/** Load in the type definitions in the schema directory */
const TickTypeDef = loadSchema('Tick.gql')
const ClimbTypeDef = loadSchema('Climb.gql')
const ClimbRatingTypeDef = loadSchema('ClimbRating.gql')
const AreaTypeDef = loadSchema('Area.gql')
const OrganizationTypeDef = loadSchema('Organization.gql')
const MediaTypeDef = loadSchema('Media.gql')
const HistoryTypeDef = loadSchema('History.gql')
const AreaEditTypeDef = loadSchema('AreaEdit.gql')
const OrganizationEditTypeDef = loadSchema('OrganizationEdit.gql')
const ClimbMutationTypeDefs = loadSchema('ClimbEdit.gql')
const TagTypeDef = loadSchema('Tag.gql')
const UserTypeDef = loadSchema('User.gql')

const resolvers = {
  Mutation: {
    ...MediaMutations,
    ...AreaMutations,
    ...ClimbMutations,
    ...OrganizationMutations,
    ...TickMutations,
    ...ClimbRatingMutations,
    ...UserMutations
  },
  Query: {
    ...MediaQueries,
    ...AreaQueries,
    ...TickQueries,
    ...TagQueries,
    ...HistoryQueries,
    ...OrganizationQueries,
    ...UserQueries,

    // Future To-do: Move climbs and areas' mutations/queries to their own folder Media, Tick, History
    climb: async (
      _,
      { uuid }: QueryByIdType,
      { dataSources }: GQLContext) => {
      const { areas } = dataSources
      if (uuid != null && uuid !== '') {
        return await areas.findOneClimbByUUID(muid.from(uuid))
      }
      return null
    },

    areas: async (
      _,
      { filter, sort, limit, offset }: { filter?: GQLFilter, sort?: Sort, limit?: number, offset?: number },
      { dataSources }: GQLContext
    ) => {
      const { areas } = dataSources
      const DEFAULT_LIMIT = 50
      const MAX_LIMIT = 500
      const safeLimit = Math.min(limit ?? DEFAULT_LIMIT, MAX_LIMIT)
      const safeOffset = offset ?? 0
      const filtered = await areas.findAreasByFilter(filter)
      return filtered.collation({ locale: 'en' }).sort(sort).skip(safeOffset).limit(safeLimit).toArray()
    },

    area: async (_: any,
      { uuid }: QueryByIdType,
      { dataSources }: GQLContext
    ) => {
      const { areas } = dataSources
      if (uuid != null && uuid !== '') {
        return await areas.findOneAreaByUUID(muid.from(uuid))
      }
      return null
    },

    stats: async (parent: any, args: any, { dataSources }: GQLContext) => {
      const { areas } = dataSources
      return await areas.getStats()
    },

    cragsNear: async (
      node: any,
      args,
      { dataSources }: GQLContext
    ) => {
      const { placeId, lnglat, minDistance, maxDistance, includeCrags } = args
      const areas = dataSources.areas as AreaDataSource
      return await areas.getCragsNear(
        placeId,
        [lnglat.lng, lnglat.lat],
        minDistance < 0 ? 0 : minDistance,
        maxDistance > 325000 ? 325000 : maxDistance,
        includeCrags)
    }
  },

  ...CommonResolvers,
  ...MediaResolvers,
  ...HistoryFieldResolvers,
  ...UserResolvers,
  ...TickResolvers,
  JSONObject: GraphQLJSONObject,

  Climb: {
    id: (node: ClimbGQLQueryType) => node._id.toUUID().toString(),
    uuid: (node: ClimbGQLQueryType) => node._id.toUUID().toString(),

    type: async (node: ClimbGQLQueryType) => {
      if (node.type === undefined) {
        return {
          trad: true
        }
      }
      // a hack to return 'bouldering' field instead of boulder bc
      // the client is hard-coded to use 'bouldering'
      return {
        ...node.type
        // bouldering: node.type.bouldering || null
      }
    },

    yds: (node: ClimbGQLQueryType) => node.yds ?? null,

    length: (node: ClimbGQLQueryType) => node.length ?? -1,

    boltsCount: (node: ClimbGQLQueryType) => node.boltsCount ?? -1,

    pitches: (node: ClimbGQLQueryType) => node.pitches != null
      ? node.pitches.map(pitch => {
        const { parentId, ...otherPitchProps } = pitch
        return {
          id: pitch._id?.toUUID().toString(),
          parentId: node._id?.toUUID().toString(),
          type: pitch.disciplines,
          ...otherPitchProps
        }
      })
      : null,

    grades: (node: ClimbGQLQueryType) => node.grades ?? null,

    metadata: (node: ClimbGQLQueryType) => {
      const { metadata } = node
      // convert internal Geo type to simple lng,lat
      const lng = geojsonPointToLongitude(metadata.lnglat)
      const lat = geojsonPointToLatitude(metadata.lnglat)
      const climbId = node._id.toUUID().toString()
      return ({
        ...node.metadata,
        leftRightIndex: metadata.left_right_index,
        climb_id: climbId,
        climbId,
        lng,
        lat
      })
    },

    ancestors: (node: ClimbGQLQueryType) => node.ancestors?.split(',') ?? [],

    media: async (node: ClimbType, args: any, { dataSources }: GQLContext) => {
      const { media } = dataSources
      return await media.findMediaByClimbId(node._id, node.name)
    },

    mediaPagination: async (node: ClimbType, { input }: { input: EntityMediaGQLQueryInput }, { dataSources }: GQLContext) => {
      const { media } = dataSources
      return await media.getOneClimbMediaPagination({ ...input, climbUuid: node._id })
    },

    content: (node: ClimbGQLQueryType) => node.content == null
      ? {
          description: '',
          location: '',
          protection: ''
        }
      : node.content,

    authorMetadata: getAuthorMetadataFromBaseNode,

    ticks: async (node: ClimbGQLQueryType, _: any, { dataSources }: GQLContext) => {
      const { ticks } = dataSources
      return await ticks.ticksByUserIdAndClimb(node._id.toUUID().toString())
    },

    ...ClimbRatingResolvers

  },

  Area: {
    id: (node: AreaType) => node._id,
    uuid: (node: AreaType) => node.metadata.area_id.toUUID().toString(),

    shortCode: (node: AreaType) => node?.shortCode ?? null,

    // New camel case field
    areaName: async (node: AreaType) => node.area_name,

    children: async (parent: AreaType, _: any, { dataSources: { areas }, loaders }: GQLContext) => {
      if (parent.children.length > 0) {
        const areasById = loaders != null
          ? await loaders.areasById.loadMany(parent.children.map(id => id.toHexString()))
          : await areas.findAreasByIds(parent.children)
        return parent.children
          .map(id => areasById.get(id.toHexString()))
          .filter((area): area is AreaType => area != null)
          .sort((a, b) => (a.metadata?.leftRightIndex ?? -1) - (b.metadata?.leftRightIndex ?? -1))
      }
      return []
    },

    aggregate: async (node: AreaType) => node.aggregate,

    imageByteSum: async (node: AreaType, _, { dataSources: { areas }, loaders }: GQLContext) => {
      if (loaders != null) {
        const sums = await loaders.imageByteSumByAncestors.loadMany([node.ancestors])
        return sums.get(node.ancestors) ?? 0
      }
      const sums = await areas.computeImageByteSums([node.ancestors])
      return sums.get(node.ancestors) ?? 0
    },

    ancestors: async (parent) => parent.ancestors?.split(',') ?? [],

    climbs: async (node: AreaType, _, { dataSources: { areas }, loaders }: GQLContext) => {
      if ((node?.climbs?.length ?? 0) === 0) {
        return []
      }
      const enrichClimb = (climb: any): any => {
        const plain = typeof climb?.toObject === 'function' ? climb.toObject() : climb
        return {
          ...plain,
          ancestors: plain.ancestors ?? node.ancestors,
          pathTokens: plain.pathTokens ?? node.pathTokens
        }
      }
      const result = node.climbs
      // Test to see if we have actual climb object returned from findOneAreaByUUID()
      const isClimbTypeArray = (x: any[]): x is ClimbType[] => x[0].name != null
      if (isClimbTypeArray(result)) {
        return result.map(enrichClimb)
      }

      let resolved: any[]
      if (loaders != null) {
        const climbIds = (result as MUUID[]).map(id => id.toUUID().toString())
        const climbsById = await loaders.climbsById.loadMany(climbIds)
        resolved = climbIds.map(id => climbsById.get(id)).filter((climb): climb is ClimbType => climb != null)
      } else {
        // List of IDs, we need to convert them into actual climbs
        resolved = await areas.findManyClimbsByUuids(result as MUUID[])
      }
      return resolved.map(enrichClimb)
    },

    metadata: (node: AreaType) => {
      const { metadata } = node
      // convert internal Geo type to simple lng,lat
      const lng = geojsonPointToLongitude(metadata.lnglat)
      const lat = geojsonPointToLatitude(metadata.lnglat)

      const areaId = node.metadata.area_id.toUUID().toString()

      return ({
        ...node.metadata,
        leaf: metadata?.leaf ?? false,
        isDestination: metadata?.isDestination ?? false,
        isBoulder: metadata?.isBoulder ?? false,
        leftRightIndex: metadata?.leftRightIndex ?? -1,
        area_id: areaId,
        areaId,
        lng,
        lat,
        mp_id: metadata.ext_id ?? '',
        polygon: metadata?.polygon?.coordinates[0] ?? null
      })
    },

    media: async (node: any, args: any, { dataSources, loaders }: GQLContext) => {
      if (loaders != null) {
        const areaId = node.metadata.area_id.toUUID().toString()
        const mediaByAreaId = await loaders.mediaByAreaId.loadMany([areaId])
        return mediaByAreaId.get(areaId) ?? []
      }
      const { media } = dataSources
      return await media.findMediaByAreaId(node.metadata.area_id, null)
    },

    mediaPagination: async (node: AreaType, { input }: { input: EntityMediaGQLQueryInput }, { dataSources }: GQLContext) => {
      const { media } = dataSources
      return await media.getOneAreaMediaPagination({ ...input, areaUuid: node.metadata.area_id })
    },

    authorMetadata: getAuthorMetadataFromBaseNode,

    organizations: async (node: AreaType, args: any, { dataSources, loaders }: GQLContext) => {
      if (loaders != null) {
        return await loaders.organizationsByArea.load(node)
      }
      const { organizations } = dataSources
      const areaIdsToSearch = [node.metadata.area_id, ...node.ancestors.split(',').map(s => muid.from(s))]
      const associatedOrgsCursor = await organizations.findOrganizationsByFilter({
        associatedAreaIds: { includes: areaIdsToSearch },
        // Remove organizations that explicitly request not to be associated with this area.
        // This specification has to be exact, we don't exclude the entire subtree, only the node itself.
        excludedAreaIds: { excludes: [node.metadata.area_id] }
      })
      return await associatedOrgsCursor.toArray()
    },

    ...AreaRatingResolvers
  },

  AreaContent: {
    indigenousNames: (node: IAreaContent) => node?.indigenousNames ?? []
  },

  CountByDisciplineType: {
    // Frontend code still uses "boulder"
    boulder: (node: CountByDisciplineType) => node.bouldering
  },

  GradeType: {
    // Mongo stores the sandbag scale key (snake_case), while the GQL field is camelCase.
    brazilianCrux: (grades: any) => grades?.brazilian_crux ?? grades?.brazilianCrux ?? null,
    // Some older records may still have the legacy uppercase UIAA key.
    uiaa: (grades: any) => grades?.uiaa ?? grades?.UIAA ?? null
  }
}

export const graphqlSchema = makeExecutableSchema({
  typeDefs: [
    CommonTypeDef,
    ClimbTypeDef,
    ClimbRatingTypeDef,
    AreaTypeDef,
    OrganizationTypeDef,
    MediaTypeDef,
    AreaEditTypeDef,
    OrganizationEditTypeDef,
    TickTypeDef,
    HistoryTypeDef,
    ClimbMutationTypeDefs,
    TagTypeDef,
    UserTypeDef
  ],
  resolvers,
  inheritResolversFromInterfaces: true
})
