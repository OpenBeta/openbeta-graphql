import { BBox, Polygon } from '@turf/helpers'
import { Types } from 'mongoose'
import _ from 'underscore'

import { getAreaModel } from '../../AreaSchema.js'
import { AggregateType } from '../../AreaTypes.js'

/** The stats job handles this many areas at a time, because the database has little memory. */
export const CHUNK_SIZE = 50

export interface StatsUpdate {
  _id: Types.ObjectId
  /** New values. A field that is `undefined` is removed, and a field that is not listed stays as it is. */
  stats: {
    totalClimbs: number
    aggregate: AggregateType
    density?: number
    'metadata.bbox'?: BBox
    'metadata.polygon'?: Polygon
  }
}

/**
 * Write only the stats fields. MongoDB ignores values that did not change. This goes around Mongoose,
 * which would also change `updatedAt`. That field is for edits, and the stream listener relies on it
 * to keep these updates out of the change history.
 */
export const saveStats = async (updates: StatsUpdate[]): Promise<void> => {
  if (updates.length === 0) return
  await getAreaModel().collection.bulkWrite(updates.map(({ _id, stats }) => {
    // Mongoose does not store empty objects, so leave them out here too. If not, each edit and each
    // run of the job would change the area again.
    const aggregate = _.omit(stats.aggregate, value => _.isEqual(value, {}))
    const [removed, changed] = _.partition(Object.entries({ ...stats, aggregate }), ([, value]) => value === undefined)
    return {
      updateOne: {
        filter: { _id },
        update: { $set: Object.fromEntries(changed), $unset: Object.fromEntries(removed.map(([field]) => [field, ''])) }
      }
    }
  }), { ordered: false })
}
