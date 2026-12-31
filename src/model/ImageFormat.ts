import type { FormatEnum } from 'sharp'

import { ImageFormatType } from '../db/MediaObjectTypes.js'

/**
 * Normalize the format reported by sharp metadata to a supported media format.
 * AVIF files are reported as HEIF with AV1 compression.
 */
export const toImageFormat = (
  format: keyof FormatEnum | undefined,
  compression?: string
): ImageFormatType | undefined => {
  const detectedFormat = format === 'heif'
    ? (compression === 'av1' ? 'avif' : undefined)
    : format

  if (detectedFormat === 'avif' || detectedFormat === 'jpeg' || detectedFormat === 'png' || detectedFormat === 'webp') {
    return detectedFormat
  }
  return undefined
}
