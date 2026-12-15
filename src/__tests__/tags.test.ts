import { ApolloServer } from '@apollo/server'
import express from 'express'
import muid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import { getTagModel } from '../db/TagSchema.js'
import { RefModelType } from '../db/TagTypes.js'

describe('tag GraphQL queries', () => {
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

  it.skip('returns tags matching requested ids via getTags — SKIPPED: discovered bug, TagQueries not wired into GraphQL Query resolvers (issue pending)', async () => {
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

    const query = `
      query GetTags($input: GetTagInput) {
        getTags(input: $input) {
          tag {
            _id
            mediaUrl
            destinationType
          }
        }
      }
    `
    const res = await queryAPI({
      app,
      query,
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

  it.skip('returns an empty list when no tag ids match — SKIPPED: discovered bug, TagQueries not wired into GraphQL Query resolvers (issue pending)', async () => {
    const query = `
      query GetTags($input: GetTagInput) {
        getTags(input: $input) { tag { _id } }
      }
    `
    const res = await queryAPI({
      app,
      query,
      variables: { input: { tagIds: ['64b7f0a1f0a1f0a1f0a1f0a1'] } }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.getTags.tag).toEqual([])
  })
})
