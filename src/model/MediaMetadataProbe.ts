import { ApolloServerErrorCode } from '@apollo/server/errors'
import { GraphQLError } from 'graphql'
import sharp from 'sharp'

import { ImageFormatType, MediaObject } from '../db/MediaObjectTypes.js'

export type MediaMetadata = Pick<MediaObject, 'width' | 'height' | 'format' | 'size'>

/**
 * Reads the metadata of an uploaded media file from storage.
 */
export interface MediaMetadataProbe {
  probe: (mediaUrl: string) => Promise<MediaMetadata>
}

export const MAX_MEDIA_FILE_BYTES = 30 * 1024 * 1024

const MEDIA_BASE_URL = process.env.MEDIA_BASE_URL ?? 'https://media.openbeta.io'
const DOWNLOAD_TIMEOUT_MS = 15_000
const SUPPORTED_FORMATS: string[] = ['avif', 'jpeg', 'png', 'webp'] satisfies ImageFormatType[]

const isSupportedFormat = (format: string | undefined): format is ImageFormatType =>
  format != null && SUPPORTED_FORMATS.includes(format)

export const badUserInput = (message: string): GraphQLError => new GraphQLError(message, {
  extensions: {
    code: ApolloServerErrorCode.BAD_USER_INPUT
  }
})

const toStorageUrl = (mediaUrl: string): URL => {
  if (!mediaUrl.startsWith('/') || mediaUrl.startsWith('//')) {
    throw badUserInput(`Invalid mediaUrl: ${mediaUrl}`)
  }
  const base = new URL(MEDIA_BASE_URL)
  const url = new URL(`${base.origin}${mediaUrl}`)
  if (url.origin !== base.origin) {
    throw badUserInput(`Invalid mediaUrl: ${mediaUrl}`)
  }
  return url
}

const download = async (mediaUrl: string): Promise<Buffer> => {
  const response = await fetch(toStorageUrl(mediaUrl), {
    redirect: 'error',
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
  }).catch(() => { throw badUserInput(`Could not download media file: ${mediaUrl}`) })
  if (!response.ok || response.body == null) {
    throw badUserInput(`Media file not found: ${mediaUrl}`)
  }
  if (Number(response.headers.get('content-length')) > MAX_MEDIA_FILE_BYTES) {
    await response.body.cancel()
    throw badUserInput(`Media file too large: ${mediaUrl}`)
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
      .catch(() => { throw badUserInput(`Could not download media file: ${mediaUrl}`) })
    if (done) break
    size += value.byteLength
    if (size > MAX_MEDIA_FILE_BYTES) {
      await reader.cancel()
      throw badUserInput(`Media file too large: ${mediaUrl}`)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

/**
 * Downloads the uploaded file from the media server and derives its metadata from the bytes,
 * so stored values do not depend on what the client reports.
 */
export const storageMediaMetadataProbe: MediaMetadataProbe = {
  probe: async (mediaUrl: string): Promise<MediaMetadata> => {
    const bytes = await download(mediaUrl)
    const { width, height, format, compression } = await sharp(bytes).metadata()
      .catch(() => { throw badUserInput(`Unreadable media file: ${mediaUrl}`) })
    const detectedFormat = format === 'heif'
      ? (compression === 'av1' ? 'avif' : undefined)
      : format

    if (width == null || height == null || !isSupportedFormat(detectedFormat)) {
      throw badUserInput(`Unsupported media file: ${mediaUrl}`)
    }

    return {
      width,
      height,
      format: detectedFormat,
      size: bytes.byteLength
    }
  }
}
