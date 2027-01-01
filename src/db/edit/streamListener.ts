import mongoose from 'mongoose'
import { ChangeStream, ChangeStreamDocument, ChangeStreamUpdateDocument } from 'mongodb'
import dot from 'dot-object'

import ChangeLogDataSource from '../../model/ChangeLogDataSource.js'
import { logger } from '../../logger.js'
import {
  BaseChangeRecordType,
  DBOperation,
  DocumentKind,
  ResumeToken,
  SupportedCollectionTypes,
  UpdateDescription
} from '../ChangeLogType.js'
import { checkVar } from '../index.js'
import { updateAreaIndex, updateClimbIndex } from '../export/Typesense/Client.js'
import { AreaType } from '../AreaTypes.js'
import { exhaustiveCheck } from '../../utils/helpers.js'
import { ClimbType } from '../ClimbTypes.js'

/**
 * Start a new stream listener to track changes
 */
export default async function streamListener (): Promise<ChangeStream> {
  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  return (await createChangeStream()).on('change', onChange)
}

/**
 * The test stream listener awaits all change events
 */
export async function testStreamListener (callback?: (change: ChangeStreamDocument) => void): Promise<ChangeStream> {
  const stream = await createChangeStream()
  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  stream.on('change', async (change: ChangeStreamDocument) => {
    await onChange(change)
    if (callback != null) callback(change)
  })
  // A change still in flight when a test suite closes the stream emits an error.
  // Ignore it so it does not fail the suite as an unhandled error.
  stream.on('error', (error: Error) => {
    if (!stream.closed) throw error
  })
  return stream
}

async function createChangeStream (): Promise<ChangeStream> {
  const resumeId = await mostRecentResumeId()
  logger.info({ resumeId }, 'Starting stream listener')

  const opts: any = {
    fullDocument: 'updateLookup'
  }
  if (resumeId != null) {
    opts.resumeId = resumeId
  }

  const pipeline = [{
    $match: {
      $and: [
        {
          'ns.db': checkVar('MONGO_DBNAME')
        },
        {
          'ns.coll': {
            $in: ['climbs', 'areas', 'organizations']
          }
        }
      ]
    }
  }]

  return mongoose.connection.watch(pipeline, opts)
}

const onChange = async (change: ChangeStreamDocument): Promise<void> => {
  const { operationType } = change

  switch (operationType) {
    case 'replace':
    case 'update': {
      let dbOp: DBOperation = 'update'
      const source = DocumentKind[change.ns.coll]
      const { fullDocument, _id, updateDescription, txnNumber } = change as ChangeStreamUpdateDocument
      if (fullDocument?._deleting != null) {
        dbOp = 'delete'
      }

      // The stats job updates derived fields only, on almost every area. Like the derived updates in
      // `recordChange`, these do not need their own full-document history entries.
      if (source === DocumentKind.areas && operationType === 'update' && txnNumber == null && isStatsUpdate(updateDescription)) {
        return await updateAreaIndex(fullDocument as AreaType, dbOp)
      }

      return await recordChange({
        _id: _id as ResumeToken,
        source,
        fullDocument: fullDocument as SupportedCollectionTypes,
        updateDescription,
        dbOp
      })
    }
    case 'insert': {
      const dbOp = 'insert'
      const source = DocumentKind[change.ns.coll]
      const { fullDocument, _id } = change
      return await recordChange({
        _id: _id as ResumeToken,
        source,
        fullDocument: fullDocument as SupportedCollectionTypes,
        dbOp
      })
    }
  }
}

interface ChangeRecordType {
  _id: ResumeToken
  source: DocumentKind
  fullDocument: SupportedCollectionTypes
  updateDescription?: any
  dbOp: DBOperation
}

const recordChange = async ({ source, dbOp, fullDocument, updateDescription, _id }: ChangeRecordType): Promise<void> => {
  fullDocument.kind = source
  switch (source) {
    case DocumentKind.climbs: {
      const newDocument: BaseChangeRecordType = {
        _id,
        dbOp,
        fullDocument,
        updateDescription: dotifyUpdateDescription(updateDescription),
        kind: DocumentKind.climbs
      }
      return await ChangeLogDataSource.getInstance().record(newDocument).then(async () => await updateClimbIndex(fullDocument as ClimbType, dbOp))
    }
    case DocumentKind.areas: {
      // Renaming an area updates pathTokens on every descendant in the same changeset.
      // Those derived updates do not need their own full-document history entries; doing so
      // pushes every descendant into one growing change_logs document.
      if (dbOp === 'update' && isDerivedPathTokensUpdate(updateDescription)) {
        await updateAreaIndex(fullDocument as AreaType, dbOp)
        return
      }

      const newDocument: BaseChangeRecordType = {
        _id,
        dbOp,
        fullDocument,
        updateDescription: dotifyUpdateDescription(updateDescription),
        kind: DocumentKind.areas
      }
      await ChangeLogDataSource.getInstance().record(newDocument)
      return await updateAreaIndex(fullDocument as AreaType, dbOp)
    }
    case DocumentKind.organizations: {
      const newDocument: BaseChangeRecordType = {
        _id,
        dbOp,
        fullDocument,
        updateDescription: dotifyUpdateDescription(updateDescription),
        kind: DocumentKind.organizations
      }
      await ChangeLogDataSource.getInstance().record(newDocument)
      return
    }
    default:
      exhaustiveCheck(source)
  }
}

const mostRecentResumeId = async (): Promise<any> => {
  // const rs1: ClimbHistoryType[] = await climbHistory.find({}, { 'change._id': 1 }).sort({ 'change._id': -1 }).limit(1).lean()
  // const rs2: AreaHistoryType[] = await areaHistory.find({}, { 'change._id': 1 }).sort({ 'change._id': -1 }).limit(1).lean()

  // const ts1 = rs1[0]
  // const ts2 = rs2[0]

  // if (ts1 === undefined && ts2 === undefined) {
  //   return null
  // }

  // if (ts1 === undefined) {
  //   return ts2.change._id
  // }

  // if (ts2 === undefined) {
  //   return ts1.change._id
  // }

  // return ts1?._id.getTimestamp() > ts2._id.getTimestamp() ? ts1.change._id : ts2.change._id
}

// Mongo type
interface UpdateDescriptionType {
  updatedFields?: Object
  removedFields?: Object
  truncatedArrays?: Object
}

const isPathTokensField = (field: string): boolean =>
  field === 'pathTokens' || field.startsWith('pathTokens.') || field.startsWith('pathTokens[')

/**
 * True for internal pathTokens propagation writes (for example renaming a parent area).
 * These only mutate derived hierarchy data plus change metadata, not user-authored fields.
 */
const isDerivedPathTokensUpdate = (updateDescription: UpdateDescriptionType | undefined): boolean => {
  const updatedFields = updateDescription?.updatedFields as Record<string, unknown> | undefined
  if (updatedFields == null || typeof updatedFields !== 'object') return false
  const fields = Object.keys(updatedFields)
  if (!fields.some(isPathTokensField)) return false
  return fields.every(field =>
    isPathTokensField(field) ||
    field === '_change' || field.startsWith('_change.') ||
    field === 'updatedAt' ||
    field === 'updatedBy' ||
    field === '__v'
  )
}

const STATS_FIELDS = ['aggregate', 'totalClimbs', 'density', 'metadata.bbox', 'metadata.polygon']

/**
 * True for updates of nothing but stats, which only the stats job makes (see `saveStats`). Edits by
 * users also change stats, but they set `updatedAt` and run in a transaction.
 */
const isStatsUpdate = ({ updatedFields, removedFields }: ChangeStreamUpdateDocument['updateDescription']): boolean =>
  [...Object.keys(updatedFields ?? {}), ...(removedFields ?? [])].every(field =>
    STATS_FIELDS.some(name => field === name || field.startsWith(`${name}.`)))

/**
 * Convert updated field events to array of fields.  Example:
 * ```
 * updatedFields: {
 *   areaName: 'New name'
 *   children: [ ObjectId ('1231321231241') ]
 * }
 *
 * ==>
 * updatedFields: [
 *  'areaName', 'children'
 * ]
 * ```
 * @see https://www.mongodb.com/docs/manual/reference/change-events/update/#mongodb-data-update
 */
const dotifyUpdateDescription = (updateDescription: UpdateDescriptionType): UpdateDescription => {
  if (updateDescription == null) {
    return {
      updatedFields: [],
      removedFields: [],
      truncatedArrays: []
    }
  }

  const { updatedFields, removedFields, truncatedArrays } = updateDescription
  cleanupObj(updatedFields)
  return {
    updatedFields: updatedFields != null ? Object.keys(dot.dot(updatedFields)) : [],
    removedFields: removedFields != null ? Object.keys(dot.dot(removedFields)) : [],
    truncatedArrays: truncatedArrays != null ? Object.keys(dot.dot(truncatedArrays)) : []
  }
}

const cleanupObj = (obj: any): void => {
  if (obj?.__v != null) {
    delete obj.__v
  }
}
