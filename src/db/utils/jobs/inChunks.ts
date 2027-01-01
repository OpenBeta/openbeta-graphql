import { setTimeout } from 'node:timers/promises'
import _ from 'underscore'

const CHUNK_SIZE = 50
const PAUSE_MS = 100

/**
 * Run a long job in small chunks, one at a time, with a pause after each chunk.
 * This leaves room for the queries of the API, which uses the same small database.
 */
export const inChunks = async <T>(items: T[], run: (chunk: T[]) => Promise<void>): Promise<void> => {
  for (const chunk of _.chunk(items, CHUNK_SIZE)) {
    await run(chunk)
    await setTimeout(PAUSE_MS)
  }
}

/**
 * The fields that the stats job needs. Load only these fields. Mongoose adds the schema
 * defaults that a loaded area does not have yet, and `save()` writes them. So after a new field is
 * added to the schema, each area would be saved and copied to the change log.
 */
export const STATS_FIELDS = 'area_name gradeContext totalClimbs density aggregate metadata.area_id metadata.bbox metadata.polygon metadata.lnglat'
