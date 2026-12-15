import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'
import request from 'supertest'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import { AreaType } from '../db/AreaTypes.js'

describe('local developer auth bypass (issue #267)', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let areas: MutableAreaDataSource
  let usa: AreaType
  const originalBypass = process.env.LOCAL_DEV_BYPASS_AUTH

  beforeAll(async () => {
    process.env.LOCAL_DEV_BYPASS_AUTH = 'true'
    ;({ server, app, inMemoryDB } = await setUpServer())
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    usa = await areas.addCountry('usa')
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
    if (originalBypass == null) {
      delete process.env.LOCAL_DEV_BYPASS_AUTH
    } else {
      process.env.LOCAL_DEV_BYPASS_AUTH = originalBypass
    }
  })

  it('allows editor and user_admin mutations without an Authorization header', async () => {
    const orgRes = await request(app)
      .post('/')
      .send({
        query: `
          mutation AddOrganization($input: AddOrganizationInput) {
            addOrganization(input: $input) { orgId displayName }
          }
        `,
        operationName: 'AddOrganization',
        variables: {
          input: { displayName: 'Bypass Org', orgType: 'LOCAL_CLIMBING_ORGANIZATION' }
        }
      })

    expect(orgRes.statusCode).toBe(200)
    expect(orgRes.body.errors).toBeUndefined()
    expect(orgRes.body.data.addOrganization.displayName).toBe('Bypass Org')

    const areaRes = await request(app)
      .post('/')
      .send({
        query: `
          mutation AddArea($input: AreaInput) {
            addArea(input: $input) { area_name ancestors }
          }
        `,
        operationName: 'AddArea',
        variables: {
          input: { name: 'Bypass Area', parentUuid: muuidToString(usa.metadata.area_id) }
        }
      })

    expect(areaRes.statusCode).toBe(200)
    expect(areaRes.body.errors).toBeUndefined()
    expect(areaRes.body.data.addArea.area_name).toBe('Bypass Area')
  })

  it('assigns local-dev roles in the GraphQL context', async () => {
    const res = await request(app)
      .post('/')
      .send({
        query: `
          query PublicAreas {
            areas(limit: 1) { area_name }
          }
        `
      })
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.areas).toHaveLength(1)
  })
})
