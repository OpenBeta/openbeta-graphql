import bbox2Polygon from '@turf/bbox-polygon'
import _ from 'underscore'

import { getAreaModel } from '../../AreaSchema.js'
import { getClimbModel } from '../../ClimbSchema.js'
import { ClimbType } from '../../ClimbTypes.js'
import { aggregateCragStats } from '../Aggregate.js'
import { bboxFrom } from '../../../geo-utils.js'
import { CHUNK_SIZE, saveStats } from './statsJob.js'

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
      .find({ _id: { $in: ids } }, 'area_name climbs gradeContext metadata.area_id metadata.lnglat')
      .populate<{ climbs: ClimbType[] }>({ path: 'climbs', model: getClimbModel(), select: 'name type grades' })
      .lean()

    await saveStats(chunk.map(crag => {
      const bbox = bboxFrom(crag.metadata.lnglat)
      return {
        _id: crag._id,
        stats: {
          aggregate: aggregateCragStats(crag),
          // Recompute from attached climbs so stale/zero leaf counters are repaired (#489)
          totalClimbs: crag.climbs?.length ?? 0,
          'metadata.bbox': bbox,
          'metadata.polygon': bbox == null ? undefined : bbox2Polygon(bbox).geometry
        }
      }
    }))
  }
}
