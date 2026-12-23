import { MongoDataSource } from 'apollo-datasource-mongodb'
import { MUUID } from 'uuid-mongodb'
import { getAreaModel } from '../db/AreaSchema.js'
import { getClimbModel } from '../db/ClimbSchema.js'
import { ClimbType } from '../db/ClimbTypes.js'

// TODO move climb helper functions from AreaDataSource here
export default class ClimbDataSource extends MongoDataSource<ClimbType> {
  areaModel = getAreaModel()
  climbModel = getClimbModel()

  /**
   * Helper look up method.  This is mainly used for testing.  See `AreaDataSource.findOneClimbByUUID()` for public API method.
   * @param id climb uuid
   * @returns ClimbType object or null if not found
   */
  async findOneClimbByMUUID (id: MUUID): Promise<ClimbType | null> {
    const rs = await this.climbModel.findOne({ _id: id, _deleting: { $eq: null } }).lean()
    return rs
  }

  /**
   * Find climbs by UUID, preserving the order of the input IDs.
   * Deleted climbs are excluded.
   * @param ids climb UUIDs
   * @returns climb documents in input order
   */
  async findClimbsByMUUIDs (ids: MUUID[]): Promise<ClimbType[]> {
    if (ids.length === 0) return []
    const climbs = await this.climbModel
      .find({ _id: { $in: ids }, _deleting: { $eq: null } })
      .lean()
    const climbsById = new Map(climbs.map(climb => [climb._id.toUUID().toString(), climb]))
    return ids
      .map(id => climbsById.get(id.toUUID().toString()))
      .filter((climb): climb is ClimbType => climb != null)
  }
}
