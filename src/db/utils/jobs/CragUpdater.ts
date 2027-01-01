import mongoose from 'mongoose'
import bbox2Polygon from '@turf/bbox-polygon'
import _ from 'underscore'

import { getAreaModel } from '../../AreaSchema.js'
import { getClimbModel } from '../../ClimbSchema.js'
import { AreaType } from '../../AreaTypes.js'
import { ClimbType } from '../../ClimbTypes.js'
import { aggregateCragStats, setAggregate } from '../Aggregate.js'
import { bboxFrom } from '../../../geo-utils.js'
import { CHUNK_SIZE, STATS_FIELDS } from './statsJob.js'

type AreaMongoType = mongoose.Document<unknown, any, AreaType> & AreaType

/**
 * Run an update operation on all crags (leaf nodes)
 * Todo: finer-grained data, ie per country?
 */
export const visitAllCrags = async (): Promise<void> => {
  const areaModel = getAreaModel('areas')

  const crags = await areaModel
    .find({
      $or: [
        { 'metadata.leaf': true },
        { children: { $exists: true, $size: 0 } }
      ]
    }, { _id: 1 })
    .lean()

  // Calculate stats and bbox
  // Todo: bbox should be calculate when we insert a crag or change their coordinate
  for (const ids of _.chunk(crags.map(({ _id }) => _id), CHUNK_SIZE)) {
    const chunk = await areaModel
      .find({ _id: { $in: ids } }, `climbs ${STATS_FIELDS}`)
      .populate<{ climbs: ClimbType[] }>({ path: 'climbs', model: getClimbModel(), select: 'name type grades' })

    for (const crag of chunk) {
      const node: AreaMongoType = crag
      setAggregate(node, aggregateCragStats(crag.toObject()))
      // Recompute from attached climbs so stale/zero leaf counters are repaired (#489)
      node.totalClimbs = crag.climbs?.length ?? 0
      const bbox = bboxFrom(node.metadata.lnglat)
      node.metadata.bbox = bbox
      node.metadata.polygon = bbox == null ? undefined : bbox2Polygon(bbox).geometry
      await node.save()
    }
  }
}
