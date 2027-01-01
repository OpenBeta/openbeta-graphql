import { ApolloServerErrorCode } from '@apollo/server/errors'
import { MongoDataSource } from 'apollo-datasource-mongodb'
import { GraphQLError } from 'graphql'
import mongoose from 'mongoose'
import muid, { MUUID } from 'uuid-mongodb'

import type { AreaType } from '../db/AreaTypes.js'
import { getClimbRatingModel } from '../db/ClimbRatingSchema.js'
import { getClimbModel } from '../db/ClimbSchema.js'
import {
  ClimbRatingSource,
  ClimbRatingSourceValues,
  ClimbRatingSummaryType,
  ClimbRatingType,
  QUALITY_INDEX_DEFAULT_AVERAGE,
  QUALITY_INDEX_MIN_VOTES
} from '../db/ClimbRatingTypes.js'

export const MAX_IMPORT_CLIMB_RATINGS = 500

const badInput = (message: string): GraphQLError =>
  new GraphQLError(message, { extensions: { code: ApolloServerErrorCode.BAD_USER_INPUT } })

export default class ClimbRatingDataSource extends MongoDataSource<ClimbRatingType> {
  ratingModel = getClimbRatingModel()
  climbModel = getClimbModel()

  static instance: ClimbRatingDataSource

  static getInstance (): ClimbRatingDataSource {
    if (ClimbRatingDataSource.instance == null) {
      ClimbRatingDataSource.instance = new ClimbRatingDataSource({ modelOrCollection: mongoose.connection.db.collection('climb_ratings') })
    }
    return ClimbRatingDataSource.instance
  }

  static toUuidString (id: MUUID | Buffer | string): string {
    if (typeof id === 'string') return muid.from(id).toUUID().toString()
    if (Buffer.isBuffer(id)) return muid.from(id as unknown as string).toUUID().toString()
    return id.toUUID().toString()
  }

  private parseClimbId (climbId: string): MUUID {
    try {
      return muid.from(climbId)
    } catch {
      throw badInput('Invalid climb ID')
    }
  }

  normalizeClimbId (climbId: string): string {
    return this.parseClimbId(climbId).toUUID().toString()
  }

  private validateRating (rating: number): void {
    if (!Number.isInteger(rating) || rating < 1 || rating > 4) {
      throw badInput('Rating must be an integer between 1 and 4')
    }
  }

  /**
   * Create or update the authenticated user's rating for a climb.
   * Ratings are per user per climb, independent of ticks.
   */
  async rateClimb (userId: string, climbId: string, rating: number, source: ClimbRatingSource = 'OB'): Promise<ClimbRatingType> {
    this.validateRating(rating)
    const climbUuid = this.parseClimbId(climbId)

    const climb = await this.climbModel
      .findOne({ _id: climbUuid, _deleting: { $eq: null } }, { _id: 1 })
      .lean()
    if (climb == null) {
      throw badInput('Climb not found')
    }

    const doc = await this.ratingModel.findOneAndUpdate(
      { userId, climbId: climbUuid },
      { $set: { rating, source } },
      {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
        runValidators: true
      }
    ).lean()

    if (doc == null) {
      throw new Error('Failed to save climb rating')
    }
    return doc as ClimbRatingType
  }

  /**
   * Import or update multiple ratings for the authenticated user.
   * All entries are validated first; duplicate climbIds are deduplicated with the
   * last entry winning. Returns the number of unique ratings upserted.
   */
  async importClimbRatings (
    userId: string,
    entries: Array<{ climbId: string, rating: number, source?: ClimbRatingSource | null }>
  ): Promise<number> {
    if (!Array.isArray(entries)) throw badInput('Ratings must be a list')
    if (entries.length === 0) return 0
    if (entries.length > MAX_IMPORT_CLIMB_RATINGS) {
      throw badInput(`At most ${MAX_IMPORT_CLIMB_RATINGS} ratings are allowed per import`)
    }

    const deduped = new Map<string, { climbUuid: MUUID, rating: number, source: ClimbRatingSource }>()
    for (const entry of entries) {
      if (entry == null) throw badInput('Invalid rating entry')
      this.validateRating(entry.rating)
      const source = entry.source ?? 'MP'
      if (!ClimbRatingSourceValues.includes(source)) throw badInput('Invalid rating source')
      const climbUuid = this.parseClimbId(entry.climbId)
      deduped.set(climbUuid.toUUID().toString(), { climbUuid, rating: entry.rating, source })
    }

    const climbUuids = [...deduped.values()].map(entry => entry.climbUuid)
    const existingClimbs = await this.climbModel.find(
      { _id: { $in: climbUuids }, _deleting: { $eq: null } },
      { _id: 1 }
    ).lean()
    const existingIds = new Set(existingClimbs.map(climb => climb._id.toUUID().toString()))
    for (const id of deduped.keys()) {
      if (!existingIds.has(id)) throw badInput('Climb not found')
    }

    const operations = [...deduped.values()].map(({ climbUuid, rating, source }) => ({
      updateOne: {
        filter: { userId, climbId: climbUuid },
        update: { $set: { rating, source } },
        upsert: true
      }
    }))
    await this.ratingModel.bulkWrite(operations, { ordered: false })
    return operations.length
  }

  /**
   * Remove the authenticated user's own rating for a climb.
   * Returns true when a rating was removed.
   */
  async removeClimbRating (userId: string, climbId: string): Promise<boolean> {
    const climbUuid = this.parseClimbId(climbId)
    const res = await this.ratingModel.deleteOne({ userId, climbId: climbUuid })
    return res.deletedCount === 1
  }

  /**
   * Look up one user's ratings for a batch of climbs. Only climbs the user has rated
   * are included in the returned Map.
   */
  async getUserRatings (userId: string, climbIds: string[]): Promise<Map<string, number>> {
    const climbUuids = [...new Set(climbIds)].map(id => this.parseClimbId(id))
    if (climbUuids.length === 0) return new Map()

    const docs = await this.ratingModel
      .find({ userId, climbId: { $in: climbUuids } }, { climbId: 1, rating: 1 })
      .lean()
    return new Map(docs.map(doc => [ClimbRatingDataSource.toUuidString(doc.climbId), doc.rating]))
  }

  /**
   * Global average rating across all stored ratings, used as the Bayesian prior.
   */
  async getGlobalAverageRating (): Promise<number> {
    const [row] = await this.ratingModel.aggregate<{ sum: number, count: number }>([
      {
        $group: {
          _id: null,
          sum: { $sum: '$rating' },
          count: { $sum: 1 }
        }
      }
    ])
    if (row == null || row.count === 0) return QUALITY_INDEX_DEFAULT_AVERAGE
    return row.sum / row.count
  }

  buildSummary (sum: number, count: number, globalAverage: number): ClimbRatingSummaryType {
    const average = Math.round((sum / count) * 2) / 2
    const qualityIndex = (sum + QUALITY_INDEX_MIN_VOTES * globalAverage) / (count + QUALITY_INDEX_MIN_VOTES)
    return { average, count, qualityIndex }
  }

  /**
   * Aggregate ratings for a batch of climbs. Only climbs with at least one rating
   * are included in the returned Map.
   */
  async getSummaries (climbIds: string[]): Promise<Map<string, ClimbRatingSummaryType>> {
    const result = new Map<string, ClimbRatingSummaryType>()
    const uniqueIds = [...new Set(climbIds)]
    if (uniqueIds.length === 0) return result

    let climbUuids: MUUID[]
    try {
      climbUuids = uniqueIds.map(id => muid.from(id))
    } catch {
      throw badInput('Invalid climb ID')
    }

    const rows = await this.ratingModel.aggregate<{ _id: MUUID, sum: number, count: number }>([
      { $match: { climbId: { $in: climbUuids } } },
      {
        $group: {
          _id: '$climbId',
          sum: { $sum: '$rating' },
          count: { $sum: 1 }
        }
      }
    ])
    if (rows.length === 0) return result

    const globalAverage = await this.getGlobalAverageRating()
    for (const row of rows) {
      const id = ClimbRatingDataSource.toUuidString(row._id)
      result.set(id, this.buildSummary(row.sum, row.count, globalAverage))
    }
    return result
  }

  /**
   * Aggregate ratings across all climbs in an area's subtree.
   */
  async getAreaSummary (area: AreaType): Promise<ClimbRatingSummaryType | null> {
    const escapedAncestors = area.ancestors.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // Start from the (normally much smaller) ratings collection and join outward.
    // Loading all descendant climbs for a large area (e.g. a country) is prohibitively slow.
    const rows = await this.ratingModel.aggregate<{ sum: number, count: number }>([
      {
        $lookup: {
          from: 'climbs',
          localField: 'climbId',
          foreignField: '_id',
          as: 'climb'
        }
      },
      { $unwind: '$climb' },
      { $match: { 'climb._deleting': { $eq: null } } },
      {
        $lookup: {
          from: 'areas',
          localField: 'climb.metadata.areaRef',
          foreignField: 'metadata.area_id',
          as: 'area'
        }
      },
      { $unwind: '$area' },
      {
        $match: {
          'area._deleting': { $eq: null },
          'area.ancestors': { $regex: new RegExp(`^${escapedAncestors}(?:,|$)`) }
        }
      },
      {
        $group: {
          _id: null,
          sum: { $sum: '$rating' },
          count: { $sum: 1 }
        }
      }
    ])
    if (rows.length === 0 || rows[0].count === 0) return null

    const globalAverage = await this.getGlobalAverageRating()
    return this.buildSummary(rows[0].sum, rows[0].count, globalAverage)
  }
}
