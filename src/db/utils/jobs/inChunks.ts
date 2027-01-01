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
