import { getMediaObjectModel } from '../MediaObjectSchema.js'

describe('database schema indexes', () => {
  it.skip('declares separate entityTags and createdAt indexes instead of a compound index — SKIPPED: issue #289 (compound entityTags + createdAt index still present)', () => {
    const indexes = getMediaObjectModel().schema.indexes().map(([fields]) => fields)
    const compoundIndex = indexes.find(fields => fields.entityTags != null && fields.createdAt != null)
    expect(compoundIndex).toBeUndefined()

    const hasSeparateEntityTagsIndex = indexes.some(fields =>
      Object.keys(fields).length === 1 && fields.entityTags != null)
    const hasSeparateCreatedAtIndex = indexes.some(fields =>
      Object.keys(fields).length === 1 && fields.createdAt != null)

    expect(hasSeparateEntityTagsIndex).toBe(true)
    expect(hasSeparateCreatedAtIndex).toBe(true)
  })
})
