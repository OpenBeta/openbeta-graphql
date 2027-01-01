import muid from 'uuid-mongodb'

import type ClimbRatingDataSource from '../../model/ClimbRatingDataSource.js'
import type { ClimbGQLQueryType } from '../../db/ClimbTypes.js'
import { ClimbRatingSource } from '../../db/ClimbRatingTypes.js'
import { ContextWithAuth } from '../../types.js'

const ClimbRatingMutations = {
  rateClimb: async (
    _,
    { climbId, rating, source = 'OB' }: { climbId: string, rating: number, source?: ClimbRatingSource | null },
    { dataSources, user }: ContextWithAuth
  ): Promise<ClimbGQLQueryType | null> => {
    const { areas, ratings } = dataSources
    if (user?.uuid == null) throw new Error('Missing user uuid')
    const userId = user.uuid.toUUID().toString()
    await ratings.rateClimb(userId, climbId, rating, source ?? 'OB')
    return await areas.findOneClimbByUUID(muid.from(climbId))
  },

  removeClimbRating: async (
    _,
    { climbId },
    { dataSources, user }: ContextWithAuth
  ): Promise<ClimbGQLQueryType | null> => {
    const { areas, ratings } = dataSources
    if (user?.uuid == null) throw new Error('Missing user uuid')
    const userId = user.uuid.toUUID().toString()
    await ratings.removeClimbRating(userId, climbId)
    return await areas.findOneClimbByUUID(muid.from(climbId))
  },

  importClimbRatings: async (
    _,
    { input }: { input: Array<{ climbId: string, rating: number, source?: ClimbRatingSource | null }> },
    { dataSources, user }: ContextWithAuth
  ) => {
    const { ratings }: { ratings: ClimbRatingDataSource } = dataSources
    if (user?.uuid == null) throw new Error('Missing user uuid')
    const userId = user.uuid.toUUID().toString()
    return await ratings.importClimbRatings(userId, input)
  }
}

export default ClimbRatingMutations
