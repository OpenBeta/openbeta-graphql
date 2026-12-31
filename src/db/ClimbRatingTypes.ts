import mongoose from 'mongoose'
import { MUUID } from 'uuid-mongodb'

export type ClimbRatingSource = 'OB' | 'MP'
export const ClimbRatingSourceValues: ClimbRatingSource[] = ['OB', 'MP']

export const QUALITY_INDEX_MIN_VOTES = 5
export const QUALITY_INDEX_DEFAULT_AVERAGE = 3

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
