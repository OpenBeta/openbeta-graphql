import type ClimbRatingDataSource from '../../model/ClimbRatingDataSource.js'
import { ClimbRatingSource } from '../../db/ClimbRatingTypes.js'
import { ContextWithAuth } from '../../types.js'

const ClimbRatingMutations = {
  rateClimb: async (
    _,
    { climbId, rating, source = 'OB' }: { climbId: string, rating: number, source?: ClimbRatingSource | null },
    { dataSources, user }: ContextWithAuth
  ) => {
    const { ratings }: { ratings: ClimbRatingDataSource } = dataSources
    if (user?.uuid == null) throw new Error('Missing user uuid')
    const userId = user.uuid.toUUID().toString()
    await ratings.rateClimb(userId, climbId, rating, source ?? 'OB')
    const normalizedId = ratings.normalizeClimbId(climbId)
    const summaries = await ratings.getSummaries([normalizedId])
    return summaries.get(normalizedId) ?? null
  },

  removeClimbRating: async (
    _,
    { climbId },
    { dataSources, user }: ContextWithAuth
  ) => {
    const { ratings }: { ratings: ClimbRatingDataSource } = dataSources
    if (user?.uuid == null) throw new Error('Missing user uuid')
    const userId = user.uuid.toUUID().toString()
    const normalizedId = ratings.normalizeClimbId(climbId)
    await ratings.removeClimbRating(userId, normalizedId)
    const summaries = await ratings.getSummaries([normalizedId])
    return summaries.get(normalizedId) ?? null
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
