/** The stats job handles this many areas at a time, because the database has little memory. */
export const CHUNK_SIZE = 50

/**
 * The fields that the stats job needs. Load only these fields. Mongoose adds the schema
 * defaults that a loaded area does not have yet, and `save()` writes them. So after a new field is
 * added to the schema, each area would be saved and copied to the change log.
 */
export const STATS_FIELDS = 'area_name gradeContext totalClimbs density aggregate metadata.area_id metadata.bbox metadata.polygon metadata.lnglat'
