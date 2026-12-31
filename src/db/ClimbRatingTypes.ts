import mongoose from 'mongoose'
import { MUUID } from 'uuid-mongodb'

export type ClimbRatingSource = 'OB' | 'MP'
export const ClimbRatingSourceValues: ClimbRatingSource[] = ['OB', 'MP']

/** Weight of the Bayesian prior (number of virtual votes) in the quality index. */
export const QUALITY_INDEX_MIN_VOTES = 5
/** Fallback prior (global average) used by the quality index when no ratings exist: midpoint of the 1–4 scale. */
export const QUALITY_INDEX_DEFAULT_AVERAGE = 2.5

export interface ClimbRatingInput {
  userId: string
  climbId: MUUID
  rating: number
  source: ClimbRatingSource
}

export interface ClimbRatingType extends ClimbRatingInput {
  _id: mongoose.Types.ObjectId
  createdAt?: Date
  updatedAt?: Date
}

export interface ClimbRatingSummaryType {
  average: number
  count: number
  qualityIndex: number
}
