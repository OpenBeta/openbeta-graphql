import mongoose from 'mongoose'

import { ClimbRatingType, ClimbRatingSourceValues } from './ClimbRatingTypes.js'

const { Schema } = mongoose

export const ClimbRatingSchema = new Schema<ClimbRatingType>({
  userId: { type: Schema.Types.String, required: true },
  climbId: {
    type: 'object',
    value: { type: 'Buffer' },
    required: true
  },
  rating: {
    type: Schema.Types.Number,
    required: true,
    min: 1,
    max: 4,
    validate: {
      validator: Number.isInteger,
      message: 'Rating must be an integer between 1 and 4'
    }
  },
  source: {
    type: Schema.Types.String,
    enum: ClimbRatingSourceValues,
    required: true,
    default: 'OB'
  }
}, {
  timestamps: true
})

// One rating per user per climb
ClimbRatingSchema.index({ userId: 1, climbId: 1 }, { unique: true })
ClimbRatingSchema.index({ climbId: 1 })

export const getClimbRatingModel = (name: string = 'climb_ratings'): mongoose.Model<ClimbRatingType> => {
  return mongoose.model(name, ClimbRatingSchema)
}
