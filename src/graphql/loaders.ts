import mongoose from 'mongoose'
import muid from 'uuid-mongodb'
import type { MUUID } from 'uuid-mongodb'

import type { AreaType } from '../db/AreaTypes.js'
import type { ClimbGQLQueryType, ClimbType } from '../db/ClimbTypes.js'
import type { ClimbRatingSummaryType } from '../db/ClimbRatingTypes.js'
import type { MediaObject } from '../db/MediaObjectTypes.js'
import type { OrganizationType } from '../db/OrganizationTypes.js'
import type { AuthUserType, DataSourcesType } from '../types.js'
import { RequestBatcher } from '../utils/requestBatcher.js'

const uuidToString = (id: MUUID): string => id.toUUID().toString()

interface PendingOrganizationLoad {
  areaId: string
  searchAreaIds: Set<string>
  resolve: (organizations: OrganizationType[]) => void
  reject: (reason?: unknown) => void
}

class AreaOrganizationsLoader {
  private readonly pending: PendingOrganizationLoad[] = []
  private dispatchScheduled = false

  constructor (private readonly dataSources: DataSourcesType) {}

  async load (area: AreaType): Promise<OrganizationType[]> {
    const areaId = uuidToString(area.metadata.area_id)
    const searchAreaIds = new Set<string>([
      areaId,
      ...area.ancestors.split(',').map(id => id.trim()).filter(id => id !== '')
    ])

    return await new Promise<OrganizationType[]>((resolve, reject) => {
      this.pending.push({ areaId, searchAreaIds, resolve, reject })
      if (!this.dispatchScheduled) {
        this.dispatchScheduled = true
        queueMicrotask(() => {
          void this.dispatch()
        })
      }
    })
  }

  private async dispatch (): Promise<void> {
    this.dispatchScheduled = false
    const batch = this.pending.splice(0)
    if (batch.length === 0) return

    try {
      const allSearchAreaIds = new Set<string>()
      for (const item of batch) {
        for (const id of item.searchAreaIds) allSearchAreaIds.add(id)
      }

      const cursor = await this.dataSources.organizations.findOrganizationsByFilter({
        associatedAreaIds: {
          includes: [...allSearchAreaIds].map(id => muid.from(id))
        }
      })
      const organizations = await cursor.toArray()

      for (const item of batch) {
        const matches = organizations.filter(org => {
          const associatedIds = (org.associatedAreaIds ?? []).map(uuidToString)
          if (!associatedIds.some(id => item.searchAreaIds.has(id))) return false

          const excludedIds = (org.excludedAreaIds ?? []).map(uuidToString)
          return !excludedIds.includes(item.areaId)
        })
        item.resolve(matches)
      }
    } catch (error) {
      for (const item of batch) item.reject(error)
    }
  }
}

export interface RequestLoaders {
  areasById: RequestBatcher<string, AreaType>
  areasByUuid: RequestBatcher<string, AreaType>
  climbsById: RequestBatcher<string, ClimbType>
  climbsWithParentById: RequestBatcher<string, ClimbGQLQueryType>
  climbRatings: RequestBatcher<string, ClimbRatingSummaryType>
  /** The caller's own ratings by climb ID. Empty when unauthenticated. */
  myClimbRatings: RequestBatcher<string, number>
  imageByteSumByAncestors: RequestBatcher<string, number>
  mediaByAreaId: RequestBatcher<string, MediaObject[]>
  organizationsByArea: AreaOrganizationsLoader
}

export const createRequestLoaders = (dataSources: DataSourcesType, user?: AuthUserType): RequestLoaders => {
  return {
    areasById: new RequestBatcher<string, AreaType>(async (areaIds) =>
      await dataSources.areas.findAreasByIds(areaIds.map(id => new mongoose.Types.ObjectId(id)))
    ),

    areasByUuid: new RequestBatcher<string, AreaType>(async (areaUuids) => {
      const areas = await dataSources.areas.findAreasByUuids(areaUuids.map(id => muid.from(id)))
      return new Map(areas.map(area => [uuidToString(area.metadata.area_id), area]))
    }),

    climbsById: new RequestBatcher<string, ClimbType>(async (climbIds) => {
      const climbs = await dataSources.areas.findManyClimbsByUuids(climbIds.map(id => muid.from(id)))
      const climbsById = new Map<string, ClimbType>()
      for (const climb of climbs) {
        climbsById.set(uuidToString(climb._id), climb)
      }
      return climbsById
    }),

    climbsWithParentById: new RequestBatcher<string, ClimbGQLQueryType>(async (climbIds) => {
      const climbs = await dataSources.areas.findClimbsWithParentByUuids(climbIds.map(id => muid.from(id)))
      return new Map(climbs.map(climb => [uuidToString(climb._id), climb]))
    }),

    climbRatings: new RequestBatcher<string, ClimbRatingSummaryType>(async (climbIds) =>
      await dataSources.ratings.getSummaries(climbIds)
    ),

    myClimbRatings: new RequestBatcher<string, number>(async (climbIds) => {
      if (user?.uuid == null) return new Map()
      return await dataSources.ratings.getUserRatings(uuidToString(user.uuid), climbIds)
    }),

    imageByteSumByAncestors: new RequestBatcher<string, number>(async (ancestorPaths) =>
      await dataSources.areas.computeImageByteSums(ancestorPaths)
    ),

    mediaByAreaId: new RequestBatcher<string, MediaObject[]>(async (areaIds) => {
      const media = await dataSources.media.findMediaByAreaIds(areaIds.map(id => muid.from(id)))
      const mediaByAreaId = new Map<string, MediaObject[]>()
      const requestedAreaIds = new Set(areaIds)
      for (const areaId of areaIds) mediaByAreaId.set(areaId, [])

      for (const item of media) {
        const matchedAreaIds = new Set<string>()
        for (const tag of item.entityTags ?? []) {
          if (typeof tag.ancestors !== 'string') continue
          for (const token of tag.ancestors.split(',')) {
            const ancestorId = token.trim()
            if (requestedAreaIds.has(ancestorId)) matchedAreaIds.add(ancestorId)
          }
        }
        for (const areaId of matchedAreaIds) {
          mediaByAreaId.get(areaId)?.push(item)
        }
      }

      return mediaByAreaId
    }),

    organizationsByArea: new AreaOrganizationsLoader(dataSources)
  }
}
