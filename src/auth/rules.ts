import mongoose from 'mongoose'
import type { MUUID } from 'uuid-mongodb'
import { inputRule, rule } from 'graphql-shield'

import MediaDataSource from '../model/MutableMediaDataSource.js'
import TickDataSource from '../model/TickDataSource.js'
import { MediaObjectGQLInput } from '../db/MediaObjectTypes.js'

export const isEditor = rule()(async (parent, args, ctx, info) => {
  return _hasUserUuid(ctx) && ctx.user.roles.includes('editor')
})

export const isUserAdmin = rule()(async (parent, args, ctx, info) => {
  return _hasUserUuid(ctx) && ctx.user.roles.includes('user_admin')
})

export const isAuthenticated = rule()(async (parent, args, ctx, info) => {
  return _hasUserUuid(ctx)
})

/**
 * True when JWT payload 'uuid' is the same as `input.userUuid`.
 *
 * If input is an array, check every element of input.
 */
export const isOwner = rule()(async (parent, args, ctx, info) => {
  if (!_hasUserUuid(ctx)) return false
  if (Array.isArray(args.input)) {
    return (args.input as MediaObjectGQLInput[]).every(
      ({ userUuid }) => ctx.user.uuid.toUUID().toString() === userUuid)
  }
  return ctx.user.uuid.toUUID().toString() === args.input.userUuid
})

/**
 * True when the media identified by input.mediaId has the same owner uuid as the JWT payload uuid.
 */
export const isMediaOwner = rule()(async (parent, args, ctx, info): Promise<boolean> => {
  const hasUserUuid = _hasUserUuid(ctx)
  const isMediaOwner = await MediaDataSource.getInstance().isMediaOwner(ctx.user.uuid, args.input?.mediaId)
  return hasUserUuid && isMediaOwner
})

/**
 * True when the authenticated caller owns the tick referenced by `args._id`
 * or `args.input._id`. Nonexistent ticks pass through so delete/edit remain
 * idempotent no-ops.
 */
export const isTickOwner = rule()(async (parent, args, ctx: Context, info): Promise<boolean> => {
  const callerUuid = _getCallerUuid(ctx)
  if (callerUuid == null) return false
  const rawId = args?._id ?? args?.input?._id
  if (rawId == null) return false

  let tickId: mongoose.Types.ObjectId
  try {
    tickId = new mongoose.Types.ObjectId(rawId)
  } catch {
    return false
  }

  const tick = await TickDataSource.getInstance().getTickById(tickId)
  if (tick == null) return true
  return tick.userId === callerUuid
})

/**
 * True when the tick payload belongs to the authenticated caller.
 * Handles addTick/importTicks input, deleteAllTicks userId, and editTick's updatedTick.
 */
export const isTickInputOwner = rule()(async (parent, args, ctx: Context, info): Promise<boolean> => {
  const callerUuid = _getCallerUuid(ctx)
  if (callerUuid == null) return false

  if (args?.userId != null) return args.userId === callerUuid
  if (Array.isArray(args?.input)) {
    return args.input.every((tick) => tick?.userId === callerUuid)
  }
  if (args?.input?.updatedTick != null) return args.input.updatedTick.userId === callerUuid
  if (args?.input?.userId != null) return args.input.userId === callerUuid
  return false
})

export const isBuilderServiceAccount = rule()(async (parent, args, ctx: Context, info) => {
  return _hasUserUuid(ctx) && ctx.user.isBuilder
})

export const isValidEmail = inputRule()(
  (yup) =>
    yup.object({
      input: yup.object({
        email: yup.string().email('Please provide a valid email')
      })
    }),
  { abortEarly: false }
)

interface Context {
  user: {
    uuid?: MUUID
    isBuilder: boolean
  }
}

const _hasUserUuid = (ctx: Context): boolean => ctx.user.uuid != null
const _getCallerUuid = (ctx: Context): string | undefined => ctx.user?.uuid?.toUUID().toString()
