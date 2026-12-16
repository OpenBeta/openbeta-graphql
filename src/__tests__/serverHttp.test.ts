import { ApolloServer } from '@apollo/server'
import express from 'express'
import request from 'supertest'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { setUpServer } from '../utils/testUtils.js'

describe('HTTP middleware compatibility', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  it('serves the express health endpoint', async () => {
    const res = await request(app).get('/health')
    expect(res.statusCode).toBe(200)
    expect(res.body.status).toBe('ok')
    expect(res.body.memory).toEqual({
      rss: expect.any(String),
      heapTotal: expect.any(String),
      heapUsed: expect.any(String),
      external: expect.any(String)
    })
  })

  it('rejects malformed JSON bodies via body-parser with 400', async () => {
    const res = await request(app)
      .post('/')
      .set('Content-Type', 'application/json')
      .send('{"query":')

    expect(res.statusCode).toBe(400)
  })
})
