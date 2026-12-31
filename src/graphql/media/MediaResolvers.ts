import { EntityTag, MediaByUsers, MediaObject, TagByUser } from '../../db/MediaObjectTypes.js'
import { geojsonPointToLatitude, geojsonPointToLongitude } from '../../utils/helpers.js'
import { DataSourcesType, GQLContext } from '../../types.js'
import { AreaType } from '../../db/AreaTypes.js'
import { ClimbGQLQueryType } from '../../db/ClimbTypes.js'

const CLIMB_TAG_TYPE = 0
const AREA_TAG_TYPE = 1

const MediaResolvers = {
  MediaByUsers: {
    userUuid: (node: MediaByUsers) => node.userUuid.toUUID().toString(),
    username:
    async (node: MediaByUsers, _: any, { dataSources }) => {
      const { users } = dataSources as DataSourcesType
      const u = await users.getUsername(node.userUuid)
      return u?.username ?? null
    }
  },

  MediaWithTags: {
    id: (node: MediaObject) => node._id,
    username: async (node: MediaObject, _: any, { dataSources }) => {
      const { users } = dataSources as DataSourcesType
      const u = await users.getUsername(node.userUuid)
      return u?.username ?? null
    },
    user: async (node: MediaObject, _: any, { dataSources }) => {
      const { users } = dataSources as DataSourcesType
      const u = await users.getUserPublicProfileByUuid(node.userUuid)
      return u ?? null
    },
    uploadTime: (node: MediaObject) => node.createdAt
  },

  EntityTag: {
    id: (node: EntityTag) => node._id,
    targetId: (node: EntityTag) => node.targetId.toUUID().toString(),
    lat: (node: EntityTag) => geojsonPointToLatitude(node.lnglat),
    lng: (node: EntityTag) => geojsonPointToLongitude(node.lnglat),
    topoData: (node: EntityTag) => node?.topoData,

    area: async (node: EntityTag, _: any, { dataSources, loaders }: GQLContext): Promise<AreaType | null> => {
      if (node.type !== AREA_TAG_TYPE) return null
      if (loaders != null) {
        const areaId = node.targetId.toUUID().toString()
        const areasByUuid = await loaders.areasByUuid.loadMany([areaId])
        return areasByUuid.get(areaId) ?? null
      }
      const [area] = await dataSources.areas.findAreasByUuids([node.targetId])
      return area ?? null
    },

    climb: async (node: EntityTag, _: any, { dataSources, loaders }: GQLContext): Promise<ClimbGQLQueryType | null> => {
      if (node.type !== CLIMB_TAG_TYPE) return null
      if (loaders != null) {
        const climbId = node.targetId.toUUID().toString()
        const climbsById = await loaders.climbsWithParentById.loadMany([climbId])
        return climbsById.get(climbId) ?? null
      }
      return await dataSources.areas.findOneClimbByUUID(node.targetId)
    }
  },

  DeleteTagResult: {
    // nothing to override
  },

  TagsByUser: {
    userUuid: (node: TagByUser) => node.userUuid.toUUID().toString(),
    username: async (node: TagByUser, _: any, { dataSources }) => {
      const { users } = dataSources as DataSourcesType
      const u = await users.getUsername(node.userUuid)
      return u?.username ?? null
    }
  }
}

export default MediaResolvers
