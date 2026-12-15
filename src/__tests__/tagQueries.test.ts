import { ApolloServer } from '@apollo/server'
import express from 'express'
import muid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import { getTagModel } from '../db/TagSchema.js'
import { RefModelType } from '../db/TagTypes.js'

describe('tag GraphQL queries (issue #497)', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  it('returns tags matching requested ids via getTags', async () => {
    const TagModel = getTagModel()
    const tag1 = await TagModel.create({
      mediaUrl: 'https://example.com/one.jpg',
      mediaUuid: muid.v4(),
      destinationId: muid.v4(),
      destinationType: 1,
      onModel: RefModelType.areas
    })
    const tag2 = await TagModel.create({
      mediaUrl: 'https://example.com/two.jpg',
      mediaUuid: muid.v4(),
      destinationId: muid.v4(),
      destinationType: 0,
      onModel: RefModelType.climbs
    })

    const res = await queryAPI({
      app,
      query: `
        query GetTags($input: GetTagInput) {
          getTags(input: $input) {
            tag {
              _id
              mediaUrl
              destinationType
            }
          }
        }
      `,
      variables: { input: { tagIds: [tag1._id.toString(), tag2._id.toString()] } }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const tags = res.body.data.getTags.tag
    expect(tags).toHaveLength(2)
    expect(tags.map((t: any) => t.mediaUrl).sort()).toEqual([
      'https://example.com/one.jpg',
      'https://example.com/two.jpg'
    ])
  })

  it('returns an empty list when no tag ids match', async () => {
    const res = await queryAPI({
      app,
      query: `
        query GetTags($input: GetTagInput) {
          getTags(input: $input) { tag { _id } }
        }
      `,
      variables: { input: { tagIds: ['64b7f0a1f0a1f0a1f0a1f0a1'] } }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.getTags.tag).toEqual([])
  })
})
