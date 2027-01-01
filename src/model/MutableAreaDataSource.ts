import bbox2Polygon from '@turf/bbox-polygon'
import { geometry, Point } from '@turf/helpers'
import { GraphQLError } from 'graphql'
import { ApolloServerErrorCode } from '@apollo/server/errors'
import isoCountries from 'i18n-iso-countries'
import { createRequire } from 'node:module'
import { produce } from 'immer'
import mongoose, { ClientSession } from 'mongoose'
import { NIL, v5 as uuidv5 } from 'uuid'
import muuid, { MUUID } from 'uuid-mongodb'

import { GradeContexts } from '../GradeUtils.js'
import CountriesLngLat from '../data/countries-with-lnglat.js'
import {
  AreaDocumnent,
  AreaEditableFieldsType,
  AreaType,
  IndigenousName,
  OperationType,
  UpdateSortingOrderType
} from '../db/AreaTypes.js'
import { ChangeRecordMetadataType } from '../db/ChangeLogType.js'
import { ExperimentalAuthorType } from '../db/UserTypes.js'
import { makeDBArea } from '../db/import/usa/AreaTransformer.js'
import { createRootNode } from '../db/import/usa/AreaTree.js'
import { leafReducer, nodesReducer, StatsSummary } from '../db/utils/jobs/TreeUpdaters/updateAllAreas.js'
import { bboxFrom } from '../geo-utils.js'
import { logger } from '../logger.js'
import ExperimentalUserDataSource from '../model/ExperimentalUserDataSource.js'
import { sanitizeStrict } from '../utils/sanitize.js'
import AreaDataSource from './AreaDataSource.js'
import ChangeLogDataSource from './ChangeLogDataSource.js'
import { withTransaction } from '../utils/helpers.js'
import { getAreaModel } from '../db/AreaSchema.js'

const loadJson = createRequire(import.meta.url)
const enJson = loadJson('i18n-iso-countries/langs/en.json')

isoCountries.registerLocale(enJson)

export const INDIGENOUS_NAME_LIMITS = {
  maxEntries: 20,
  name: 200,
  language: 100,
  nation: 100,
  source: 500
}

const badIndigenousNameInput = (message: string): GraphQLError =>
  new GraphQLError(message, { extensions: { code: ApolloServerErrorCode.BAD_USER_INPUT } })

const normalizeIndigenousOptionalField = (value: string | null | undefined, field: string, maxLength: number): string | undefined => {
  if (value == null) return undefined
  const sanitized = sanitizeStrict(value).trim()
  if (sanitized === '') return undefined
  if (sanitized.length > maxLength) {
    throw badIndigenousNameInput(`Indigenous name ${field} must be at most ${maxLength} characters`)
  }
  return sanitized
}

/**
 * Validate and normalize an Indigenous names list for storage.
 * Preserves exact Unicode orthography; whole-list replace semantics.
 */
export const normalizeIndigenousNames = (names: IndigenousName[] | null | undefined): IndigenousName[] => {
  if (names == null) return []
  if (!Array.isArray(names)) throw badIndigenousNameInput('Indigenous names must be a list')
  if (names.length > INDIGENOUS_NAME_LIMITS.maxEntries) {
    throw badIndigenousNameInput(`At most ${INDIGENOUS_NAME_LIMITS.maxEntries} Indigenous names are allowed`)
  }
  return names.map((entry, index) => {
    if (entry == null || typeof entry.name !== 'string') {
      throw badIndigenousNameInput(`Indigenous name at index ${index} must include a name`)
    }
    const name = sanitizeStrict(entry.name).trim()
    if (name === '') {
      throw badIndigenousNameInput(`Indigenous name at index ${index} must not be empty`)
    }
    if (name.length > INDIGENOUS_NAME_LIMITS.name) {
      throw badIndigenousNameInput(`Indigenous name must be at most ${INDIGENOUS_NAME_LIMITS.name} characters`)
    }
    const normalized: IndigenousName = { name }
    const language = normalizeIndigenousOptionalField(entry.language, 'language', INDIGENOUS_NAME_LIMITS.language)
    const nation = normalizeIndigenousOptionalField(entry.nation, 'nation', INDIGENOUS_NAME_LIMITS.nation)
    const source = normalizeIndigenousOptionalField(entry.source, 'source', INDIGENOUS_NAME_LIMITS.source)
    if (language !== undefined) normalized.language = language
    if (nation !== undefined) normalized.nation = nation
    if (source !== undefined) normalized.source = source
    return normalized
  })
}

export interface AddAreaOptions {
  user: MUUID
  areaName: string
  parentUuid?: MUUID | null
  countryCode?: string
  experimentalAuthor?: ExperimentalAuthorType
  isLeaf?: boolean
  isBoulder?: boolean
  session?: ClientSession
  lnglat?: Point
}

export interface UpdateAreaOptions {
  user: MUUID
  areaUuid: MUUID
  document: AreaEditableFieldsType
  session?: ClientSession
}

export default class MutableAreaDataSource extends AreaDataSource {
  experimentalUserDataSource = ExperimentalUserDataSource.getInstance()

  private areaNameCompare (name: string): string {
    return name.trim().toLocaleLowerCase().split(' ').filter(i => i !== '').join(' ')
  }

  private async validateUniqueAreaName (areaName: string, parent: AreaType | null): Promise<void> {
    // area names must be unique in a document area structure context, so if the name has changed we need to check
    // that the name is unique for this context
    let neighbours: string[]

    if (parent !== null) {
      neighbours = (await this.areaModel.find({ _id: parent.children })).map(i => i.area_name)
    } else {
      neighbours = (await this.areaModel.find({ pathTokens: { $size: 1 } })).map(i => i.area_name)
    }

    neighbours = neighbours.map(i => this.areaNameCompare(i))
    if (neighbours.includes(this.areaNameCompare(areaName))) {
      throw new GraphQLError(`[${areaName}]: This name already exists for some other area in this parent`, {
        extensions: {
          code: ApolloServerErrorCode.BAD_USER_INPUT
        }
      })
    }
  }

  private async validateUniqueShortCode (shortCode: string, area: AreaDocumnent, session: ClientSession): Promise<void> {
    const normalized = shortCode.trim().toUpperCase()
    if (normalized === '') return

    // Short codes are unique within a country (the root ancestor).
    const rootAreaUuid = area.ancestors.split(',')[0]
    const escapedRootUuid = rootAreaUuid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const duplicate = await this.areaModel.findOne({
      shortCode: normalized,
      ancestors: { $regex: new RegExp(`^${escapedRootUuid}(?:,|$)`) },
      _id: { $ne: area._id },
      _deleting: { $eq: null }
    }).session(session)

    if (duplicate != null) {
      throw new GraphQLError(`[${normalized}]: This short code already exists for another area in this country`, {
        extensions: {
          code: ApolloServerErrorCode.BAD_USER_INPUT
        }
      })
    }
  }

  async setDestinationFlag (user: MUUID, uuid: MUUID, flag: boolean): Promise<AreaType | null> {
    const session = await this.areaModel.startSession()
    let ret: AreaType | null = null

    // withTransaction() doesn't return the callback result
    // see https://jira.mongodb.org/browse/NODE-2014
    await session.withTransaction(
      async (session) => {
        ret = await this._setDestinationFlag(session, user, uuid, flag)
        return ret
      })
    return ret
  }

  async _setDestinationFlag (session, user: MUUID, uuid: MUUID, flag: boolean): Promise<AreaType> {
    const change = await ChangeLogDataSource.getInstance().create(session, uuid, OperationType.updateDestination)

    const filter = { 'metadata.area_id': uuid }
    const update: Pick<AreaType, '_change' & { metadata: Pick<AreaType['metadata'], 'isDestination'> }> = [{
      $set: {
        'metadata.isDestination': flag,
        _change: {
          user,
          prevHistoryId: '$_change.historyId',
          historyId: change._id,
          operation: OperationType.updateDestination,
          updatedAt: Date.now()
        }
      }
    }]
    const opts = { new: true, session, timestamps: false } // return newly updated doc
    return await this.areaModel
      .findOneAndUpdate(filter, update, opts).orFail().lean()
  }

  /**
   * Add a country
   * @param _countryCode alpha2 or 3 ISO code
   */
  async addCountry (_countryCode: string): Promise<AreaType> {
    const countryCode = _countryCode.toLocaleUpperCase('en-US')
    if (!isoCountries.isValid(countryCode)) {
      throw new Error('Invalid ISO code: ' + countryCode)
    }

    // Country code can be either alpha2 or 3. Let's convert it to alpha3.
    const alpha3 = countryCode.length === 2 ? isoCountries.toAlpha3(countryCode) : countryCode
    const countryName = isoCountries.getName(countryCode, 'en')
    if (alpha3 == null || countryName == null) {
      throw new GraphQLError(`Invalid country code ${countryCode}`)
    }
    const countryNode = createRootNode(alpha3, countryName)

    // Build the Mongo document to be inserted
    const doc = makeDBArea(countryNode)
    doc.shortCode = alpha3

    // Look up the country lat,lng
    const entry = CountriesLngLat[alpha3]
    if (entry != null) {
      doc.metadata.lnglat = {
        type: 'Point',
        coordinates: entry.lnglat
      }
    } else {
      // account for a few new/unofficial countries without lat,lng in the lookup table
      logger.warn(`Missing lnglat for ${countryName}`)
    }

    await this.validateUniqueAreaName(countryName, null)

    const rs = await this.areaModel.insertMany(doc)
    if (rs.length === 1) {
      return await rs[0].toObject()
    }
    throw new Error('Error inserting ' + countryCode)
  }

  async addAreaWith ({
    user,
    areaName,
    parentUuid = null,
    countryCode,
    experimentalAuthor,
    isLeaf,
    isBoulder,
    session,
    lnglat
  }: AddAreaOptions): Promise<AreaType> {
    return await this.addArea(user, areaName, parentUuid, countryCode, experimentalAuthor, isLeaf, isBoulder, session, lnglat)
  }

  /**
   * Add a new area.  Either a parent id or country code is required.
   * @param user
   * @param areaName
   * @param parentUuid
   * @param countryCode
   * @param lnglat Defaults to the coordinates of the parent
   */
  async addArea (user: MUUID,
    areaName: string,
    parentUuid: MUUID | null,
    countryCode?: string,
    experimentalAuthor?: ExperimentalAuthorType,
    isLeaf?: boolean,
    isBoulder?: boolean,
    sessionCtx?: ClientSession,
    lnglat?: Point): Promise<AreaType> {
    if (parentUuid == null && countryCode == null) {
      throw new Error(`Adding area "${areaName}" failed. Must provide parent Id or country code`)
    }

    let parentId: MUUID
    if (parentUuid != null) {
      parentId = parentUuid
    } else if (countryCode != null) {
      parentId = countryCode2Uuid(countryCode)
    } else {
      throw new Error(`Adding area "${areaName}" failed. Unable to determine parent id or country code`)
    }

    const session = sessionCtx ?? await this.areaModel.startSession()
    try {
      if (session.inTransaction()) {
        return await this._addArea(session, user, areaName, parentId, experimentalAuthor, isLeaf, isBoulder, lnglat)
      } else {
        return await withTransaction(session, async () => await this._addArea(session, user, areaName, parentId, experimentalAuthor, isLeaf, isBoulder, lnglat))
      }
    } finally {
      if (sessionCtx == null) {
        await session.endSession()
      }
    }
  }

  async _addArea (session, user: MUUID, areaName: string, parentUuid: MUUID, experimentalAuthor?: ExperimentalAuthorType, isLeaf?: boolean, isBoulder?: boolean, lnglat?: Point): Promise<any> {
    const parentFilter = { 'metadata.area_id': parentUuid }
    const parent = await this.areaModel.findOne(parentFilter).session(session).orFail(new GraphQLError(`[${areaName}]: Expecting country or area parent, found none with id ${parentUuid.toString()}`, {
      extensions: {
        code: ApolloServerErrorCode.BAD_USER_INPUT
      }
    }))

    if (parent.metadata.leaf || (parent.metadata?.isBoulder ?? false)) {
      if (parent.children.length > 0 || parent.climbs.length > 0) {
        throw new GraphQLError(`[${areaName}]: Adding new areas to a leaf or boulder area is not allowed.`, {
          extensions: {
            code: ApolloServerErrorCode.BAD_USER_INPUT
          }
        })
      }
      // No children.  It's ok to continue turning an empty crag/boulder into an area.
      parent.metadata.leaf = false
      parent.metadata.isBoulder = false
    }

    await this.validateUniqueAreaName(areaName, parent)

    // See https://github.com/OpenBeta/openbeta-graphql/issues/244
    let experimentaAuthorId: MUUID | null = null
    if (experimentalAuthor != null) {
      experimentaAuthorId = await this.experimentalUserDataSource.updateUser(session, experimentalAuthor.displayName, experimentalAuthor.url)
    }

    const change = await ChangeLogDataSource.getInstance().create(session, user, OperationType.addArea)
    const newChangeMeta: ChangeRecordMetadataType = {
      user: experimentaAuthorId ?? user,
      historyId: change._id,
      operation: OperationType.addArea,
      seq: 0
    }

    parent._change = produce(newChangeMeta, draft => {
      draft.seq = 0
      draft.prevHistoryId = parent._change?.historyId
    })

    const parentAncestors = parent.ancestors
    const parentPathTokens = parent.pathTokens
    const parentGradeContext = parent.gradeContext
    const newArea = newAreaHelper(areaName, parentAncestors, parentPathTokens, parentGradeContext)
    if (isLeaf != null) {
      newArea.metadata.leaf = isLeaf
    }
    if (isBoulder != null) {
      if (isBoulder) {
        // a boulder is also a leaf area
        newArea.metadata.leaf = true
        newArea.metadata.isBoulder = true
      } else {
        newArea.metadata.isBoulder = false
      }
    }
    newArea.metadata.lnglat = lnglat ?? parent.metadata.lnglat
    const bbox = newArea.metadata.leaf ? bboxFrom(lnglat) : undefined
    if (bbox != null) {
      newArea.metadata.bbox = bbox
      newArea.metadata.polygon = bbox2Polygon(bbox).geometry
    }
    newArea.createdBy = experimentaAuthorId ?? user
    newArea._change = produce(newChangeMeta, draft => {
      draft.seq = 1
    })
    const rs1 = await this.areaModel.insertMany(newArea, { session })

    // Make sure parent knows about this new area
    parent.children.push(newArea._id)
    parent.updatedBy = experimentaAuthorId ?? user
    await parent.save({ timestamps: false })

    if (bbox != null) {
      await this.updateLeafStatsAndGeoData(session, newChangeMeta, rs1[0])
    }
    return rs1[0].toObject()
  }

  async deleteArea (user: MUUID, uuid: MUUID): Promise<AreaType | null> {
    const session = await this.areaModel.startSession()
    let ret: AreaType | null = null

    // withTransaction() doesn't return the callback result
    // see https://jira.mongodb.org/browse/NODE-2014
    await session.withTransaction(
      async session => {
        ret = await this._deleteArea(session, user, uuid)
        return ret
      })
    return ret
  }

  async _deleteArea (session: ClientSession, user: MUUID, uuid: MUUID): Promise<any> {
    const filter = {
      'metadata.area_id': uuid,
      _deleting: { $eq: null }
    }

    const area = await this.areaModel.findOne(filter).session(session).orFail()

    if (area?.children?.length > 0) {
      throw new Error('Delete area error.  Reason: subareas not empty.')
    }

    if (area?.climbs?.length > 0) {
      throw new Error('Delete area error.  Reason: climbs not empty.')
    }

    const change = await ChangeLogDataSource.getInstance().create(session, user, OperationType.deleteArea)

    const _change: ChangeRecordMetadataType = {
      user,
      historyId: change._id,
      operation: OperationType.deleteArea,
      seq: 0
    }
    // Remove this area id from the parent.children[]
    await this.areaModel.updateOne(
      {
        children: area._id
      },
      [{
        $set: {
          children: {
            $filter: {
              input: '$children',
              as: 'child',
              cond: { $ne: ['$$child', area._id] }
            }
          },
          updatedBy: user,
          '_change.prevHistoryId': '$_change.historyId',
          _change: produce(_change, draft => {
            draft.seq = 0
          })
        }
      }]
      , {
        timestamps: false
      }).orFail().session(session)

    if (area.metadata.leaf || area.metadata.bbox?.length === 4) {
      await this.updateLeafStatsAndGeoData(session, _change, area, true)
    }

    // In order to be able to record the deleted document in area_history, we mark (update) the
    // document for deletion (set ttl index = now).
    // See https://www.mongodb.com/community/forums/t/change-stream-fulldocument-on-delete/15963
    // Mongo TTL indexes: https://www.mongodb.com/docs/manual/core/index-ttl/
    return await this.areaModel.findOneAndUpdate(
      { 'metadata.area_id': uuid },
      [{
        $set: {
          updatedBy: user,
          _deleting: new Date(), // TTL index = now
          '_change.prevHistoryId': '$_change.historyId',
          _change: produce(_change, draft => {
            draft.seq = 1
          })
        }
      }], {
        timestamps: false,
        returnOriginal: true
      }).session(session).lean()
  }

  async updateAreaWith ({ user, areaUuid, document, session }: UpdateAreaOptions): Promise<AreaType | null> {
    return await this.updateArea(user, areaUuid, document, session)
  }

  /**
   * Update one or more area fields.
   *
   * *Note*: Users may not update country name and short code.
   * @param user
   * @param areaUuid Area uuid to be updated
   * @param document New fields
   * @param sessionCtx optional existing session to use for the transactions
   * @returns Newly updated area
   */
  async updateArea (user: MUUID, areaUuid: MUUID, document: AreaEditableFieldsType, sessionCtx?: ClientSession): Promise<AreaType | null> {
    const _updateArea = async (session: ClientSession, user: MUUID, areaUuid: MUUID, document: AreaEditableFieldsType): Promise<any> => {
      const filter = {
        'metadata.area_id': areaUuid,
        _deleting: { $eq: null }
      }

      const area = await this.areaModel.findOne(filter).session(session)

      if (area == null) {
        throw new Error(`Area update error. Reason: Area with id ${areaUuid.toString()} not found.`)
      }

      const {
        areaName,
        description,
        areaLocation,
        shortCode,
        isDestination,
        isLeaf,
        isBoulder,
        lat,
        lng,
        indigenousNames,
        experimentalAuthor
      } = document

      // See https://github.com/OpenBeta/openbeta-graphql/issues/244
      let experimentalAuthorId: MUUID | null = null
      if (experimentalAuthor != null) {
        experimentalAuthorId = await this.experimentalUserDataSource.updateUser(session, experimentalAuthor.displayName, experimentalAuthor.url)
      }

      // area names must be unique in a document area structure context, so if the name has changed we need to check
      // that the name is unique for this context
      if (areaName !== undefined && this.areaNameCompare(areaName) !== this.areaNameCompare(area.area_name)) {
        await this.validateUniqueAreaName(areaName, await this.areaModel.findOne({ children: area._id }).session(session))
      }

      if (shortCode != null && area.pathTokens.length > 1) {
        await this.validateUniqueShortCode(shortCode, area, session)
      }

      const opType = OperationType.updateArea
      const change = await ChangeLogDataSource.getInstance().create(session, user, opType)

      const _change: ChangeRecordMetadataType = {
        user: experimentalAuthorId ?? user,
        historyId: change._id,
        prevHistoryId: area._change?.historyId._id,
        operation: opType,
        seq: 0
      }
      area.set({ _change })
      area.updatedBy = experimentalAuthorId ?? user

      if (area.pathTokens.length === 1) {
        if (areaName != null || shortCode != null) throw new Error(`[${area.area_name}]: Area update error. Reason: Updating country name or short code is not allowed.`)
      }

      if (area.children.length > 0 && (isLeaf != null || isBoulder != null)) {
        throw new Error(`[${area.area_name}]: Area update error.  Reason: Updating leaf or boulder status of an area with subareas is not allowed.`)
      }

      if (areaName != null) {
        const sanitizedName = sanitizeStrict(areaName)
        area.set({ area_name: sanitizedName })

        // change our pathTokens
        await this.updatePathTokens(session, _change, area, sanitizedName)
      }

      if (shortCode != null) area.set({ shortCode: shortCode.trim().toUpperCase() })
      if (isDestination != null) area.set({ 'metadata.isDestination': isDestination })
      if (isLeaf != null) area.set({ 'metadata.leaf': isLeaf })
      if (isBoulder != null) {
        area.set({ 'metadata.isBoulder': isBoulder })
        if (isBoulder) {
          // boulder == true implies leaf = true
          area.set({ 'metadata.leaf': true })
        }
      }
      if (description != null) {
        const sanitized = sanitizeStrict(description)
        area.set({ 'content.description': sanitized })
      }
      if (areaLocation != null) {
        const sanitized = sanitizeStrict(areaLocation)
        area.set({ 'content.areaLocation': sanitized })
      }
      if (indigenousNames !== undefined) {
        const normalized = normalizeIndigenousNames(indigenousNames)
        area.set({ 'content.indigenousNames': normalized })
      }

      const latLngHasChanged = lat != null && lng != null
      if (latLngHasChanged) { // we should already validate lat,lng before in GQL layer
        const point = geometry('Point', [lng, lat]) as Point
        area.set({
          'metadata.lnglat': point
        })
      }

      // The bounds of an area with children come from its children.
      if (area.children.length === 0) {
        let bboxHasChanged = false
        if (latLngHasChanged) {
          this.setBboxFromCoordinates(area)
          bboxHasChanged = true
        } else if (isLeaf === true || isBoulder === true) {
          bboxHasChanged = await this.setMissingBbox(session, area)
        }
        if (bboxHasChanged) {
          await this.updateLeafStatsAndGeoData(session, _change, area)
        }
      }

      const cursor = await area.save()
      return cursor.toObject()
    }

    const session = sessionCtx ?? await this.areaModel.startSession()
    try {
      if (session.inTransaction()) {
        return await _updateArea(session, user, areaUuid, document)
      } else {
        return await withTransaction(session, async () => await _updateArea(session, user, areaUuid, document))
      }
    } finally {
      if (sessionCtx == null) {
        await session.endSession()
      }
    }
  }

  /**
   * Update path tokens on this area and its descendants after a rename.
   * Descendant updates are derived from this rename, so the change stream
   * listener does not record them as separate full-document history entries.
   * @param session Mongoose session
   * @param changeRecord Changeset metadata
   * @param area area to update
   * @param newAreaName new area name
   * @param depth tree depth
   */
  async updatePathTokens (session: ClientSession, changeRecord: ChangeRecordMetadataType, area: AreaDocumnent, newAreaName: string, changeIndex: number = -1): Promise<void> {
    if (area.pathTokens.length > 1) {
      if (changeIndex === -1) {
        changeIndex = area.pathTokens.length - 1
      }

      const newPath = [...area.pathTokens]
      newPath[changeIndex] = newAreaName
      area.set({ pathTokens: newPath })
      area.set({ _change: changeRecord })
      await area.save({ session })

      // hydrate children_ids array with actual area documents
      await area.populate('children')

      await Promise.all(area.children.map(async childArea => {
        // TS complains about ObjectId type
        // Fix this when we upgrade Mongoose library
        // @ts-expect-error
        await this.updatePathTokens(session, changeRecord, childArea, newAreaName, changeIndex)
      }))
    }
  }

  /**
   *
   * @param user user id
   * @param input area sorting input array
   * @returns
   */
  async updateSortingOrder (user: MUUID, input: UpdateSortingOrderType[]): Promise<string[] | null> {
    const doUpdate = async (session: ClientSession, user: MUUID, input: UpdateSortingOrderType[]): Promise<string[]> => {
      const opType = OperationType.orderAreas
      const change = await ChangeLogDataSource.getInstance().create(session, user, opType)
      const updates: any[] = []

      input.forEach(({ areaId, leftRightIndex }, index) => {
        updates.push({
          updateOne: {
            filter: { 'metadata.area_id': muuid.from(areaId) },
            update: {
              $set: {
                'metadata.leftRightIndex': leftRightIndex,
                updatedBy: user,
                _change: {
                  user,
                  historyId: change._id,
                  operation: opType,
                  seq: index
                }
              }
            }
          }
        })
      })

      const rs = (await this.areaModel.bulkWrite(updates, { session }))

      if (rs.ok === 1 && rs.matchedCount === rs.modifiedCount) {
        return input.map(item => item.areaId)
      } else {
        throw new Error(`Expect to update ${input.length} areas but found ${rs.nMatched}.`)
      }
    }

    const session = await this.areaModel.startSession()
    let ret: string[] | null

    // withTransaction() doesn't return the callback result
    // see https://jira.mongodb.org/browse/NODE-2014
    await session.withTransaction(
      async (session) => {
        ret = await doUpdate(session, user, input)
        return ret
      })
    // @ts-expect-error
    return ret
  }

  private setBboxFromCoordinates (area: AreaDocumnent): void {
    const bbox = bboxFrom(area.metadata.lnglat)
    area.set({
      'metadata.bbox': bbox,
      'metadata.polygon': bbox == null ? undefined : bbox2Polygon(bbox).geometry
    })
  }

  /**
   * Set the bounding box of a crag that has coordinates but no bounding box.
   * Coordinates inherited from the parent are a placeholder, so they are ignored.
   * @returns true if the bounding box was set
   */
  async setMissingBbox (session: ClientSession, area: AreaDocumnent): Promise<boolean> {
    if (area.metadata.lnglat == null || area.metadata.bbox?.length === 4) return false

    const parent = await this.areaModel.findOne({ children: area._id }).session(session)
    const [lng, lat] = area.metadata.lnglat.coordinates
    const [parentLng, parentLat] = parent?.metadata.lnglat?.coordinates ?? []
    if (lng === parentLng && lat === parentLat) return false

    this.setBboxFromCoordinates(area)
    return true
  }

  /**
   * Update area stats and geo data for a given area without children and its ancestors.
   * @param session
   * @param changeRecord
   * @param startingArea
   * @param excludeStartingArea true to exlude the starting area from the update. Useful when deleting an area.
   */
  async updateLeafStatsAndGeoData (session: ClientSession, changeRecord: ChangeRecordMetadataType, startingArea: AreaDocumnent, excludeStartingArea: boolean = false): Promise<void> {
    /**
     * Update function.  For each node, recalculate stats and recursively update its acenstors until we reach the country node.
     */
    const updateFn = async (session: ClientSession, changeRecord: ChangeRecordMetadataType, area: AreaDocumnent, childSummary?: StatsSummary): Promise<void> => {
      if (area.pathTokens.length <= 1) {
        // we're at the root country node
        return
      }

      const ancestors = area.ancestors.split(',')
      const parentUuid = muuid.from(ancestors[ancestors.length - 2])
      const parentArea =
        await this.areaModel.findOne({ 'metadata.area_id': parentUuid })
          .batchSize(10)
          .populate<{ children: AreaDocumnent[] }>({ path: 'children', model: this.areaModel })
          .allowDiskUse(true)
          .session(session)
          .orFail()

      const acc: StatsSummary[] = []
      /**
       * Collect existing stats from all children. For affected node, use the stats from previous calculation.
       */
      for (const childArea of parentArea.children) {
        if (childArea._id.equals(area._id)) {
          if (childSummary != null) acc.push(childSummary)
        } else {
          acc.push(leafReducer(childArea.toObject()))
        }
      }

      const current = await nodesReducer(acc, parentArea as any as AreaDocumnent, { session, changeRecord })
      await updateFn(session, changeRecord, parentArea as any as AreaDocumnent, current)
    }

    /**
     * Begin calculation
     */
    if (startingArea.children.length > 0) {
      return
    }
    if (excludeStartingArea) {
      await updateFn(session, changeRecord, startingArea)
    } else {
      const leafStats = leafReducer(startingArea.toObject())
      await updateFn(session, changeRecord, startingArea, leafStats)
    }
  }

  static instance: MutableAreaDataSource

  static getInstance (): MutableAreaDataSource {
    if (MutableAreaDataSource.instance == null) {
      // @ts-expect-error
      MutableAreaDataSource.instance = new MutableAreaDataSource({ modelOrCollection: getAreaModel() })
    }
    return MutableAreaDataSource.instance
  }
}

export const newAreaHelper = (areaName: string, parentAncestors: string, parentPathTokens: string[], parentGradeContext: GradeContexts): AreaType => {
  const _id = new mongoose.Types.ObjectId()
  const uuid = muuid.v4()

  const pathTokens = produce(parentPathTokens, draft => {
    draft.push(areaName)
  })

  const ancestors = parentAncestors + ',' + uuid.toUUID().toString()
  return {
    _id,
    uuid,
    shortCode: '',
    area_name: areaName,
    children: [],
    metadata: {
      isDestination: false,
      leaf: false,
      area_id: uuid,
      leftRightIndex: -1,
      ext_id: '',
      bbox: undefined,
      polygon: undefined
    },
    ancestors,
    climbs: [],
    pathTokens,
    gradeContext: parentGradeContext,
    aggregate: {
      byGrade: [],
      byDiscipline: {},
      byGradeBand: {
        unknown: 0,
        beginner: 0,
        intermediate: 0,
        advanced: 0,
        expert: 0
      }
    },
    density: 0,
    totalClimbs: 0,
    content: {
      description: '',
      areaLocation: '',
      indigenousNames: []
    }
  }
}

export const countryCode2Uuid = (code: string): MUUID => {
  if (!isoCountries.isValid(code)) {
    throw new Error(`Invalid country code: ${code}. Expect alpha2 or alpha3`)
  }
  const alpha3 = code.length === 2 ? isoCountries.toAlpha3(code) : code
  if (alpha3 == null) {
    throw new Error(`Can't find alpha3 for country code: ${code}`)
  }
  return muuid.from(uuidv5(alpha3.toUpperCase(), NIL))
}
