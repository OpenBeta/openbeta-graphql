import type { AreaType } from '../../db/AreaTypes.js'
import type { ClimbGQLQueryType } from '../../db/ClimbTypes.js'
import type ClimbRatingDataSource from '../../model/ClimbRatingDataSource.js'
import { AuthUserType, GQLContext } from '../../types.js'

const getCallerUuid = (user?: AuthUserType): string | null => {
  const uuid = user?.uuid
  return uuid != null ? uuid.toUUID().toString() : null
}

export const ClimbRatingResolvers = {
  rating: async (node: ClimbGQLQueryType, _: any, { dataSources, loaders }: GQLContext) => {
    const id = node._id.toUUID().toString()
    if (loaders != null) {
      const summaries = await loaders.climbRatings.loadMany([id])
      return summaries.get(id) ?? null
    }
    const { ratings }: { ratings: ClimbRatingDataSource } = dataSources
    return (await ratings.getSummaries([id])).get(id) ?? null
  },

  myRating: async (node: ClimbGQLQueryType, _: any, { dataSources, loaders, user }: GQLContext) => {
    const userId = getCallerUuid(user)
    if (userId == null) return null
    const id = node._id.toUUID().toString()
    if (loaders != null) {
      const myRatings = await loaders.myClimbRatings.loadMany([id])
      return myRatings.get(id) ?? null
    }
    const { ratings }: { ratings: ClimbRatingDataSource } = dataSources
    return (await ratings.getUserRatings(userId, [id])).get(id) ?? null
  }
}

export const AreaRatingResolvers = {
  rating: async (node: AreaType, _: any, { dataSources }: GQLContext) => {
    const { ratings }: { ratings: ClimbRatingDataSource } = dataSources
    return await ratings.getAreaSummary(node)
  }
}
