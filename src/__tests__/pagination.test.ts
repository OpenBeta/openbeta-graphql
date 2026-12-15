import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableOrganizationDataSource from '../model/MutableOrganizationDataSource.js'
import { AreaType } from '../db/AreaTypes.js'
import { OrgType } from '../db/OrganizationTypes.js'

describe('GraphQL pagination (issue #482)', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let userUuid: string
  let areas: MutableAreaDataSource
  let organizations: MutableOrganizationDataSource

  let usa: AreaType
  let state: AreaType
  let orgIds: string[]

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    user = muuid.mode('relaxed').v4()
    userUuid = muuidToString(user)
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    organizations = MutableOrganizationDataSource.getInstance()

    usa = await areas.addCountry('usa')
    state = await areas.addArea(user, 'Pagination State', usa.metadata.area_id)
    for (let i = 0; i < 5; i++) {
      await areas.addArea(user, `Pagination Crag ${i}`, state.metadata.area_id)
    }

    orgIds = []
    for (let i = 0; i < 5; i++) {
      const org = await organizations.addOrganization(user, OrgType.localClimbingOrganization, {
        displayName: `Pagination Org ${i}`,
        email: `pagination-org-${i}@example.com`
      })
      orgIds.push(muuidToString(org.orgId))
    }
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  it('applies limit and offset to areas', async () => {
    const query = `
      query PaginatedAreas($limit: Int, $offset: Int) {
        areas(sort: { area_name: 1 }, limit: $limit, offset: $offset) {
          area_name
        }
      }
    `

    const page1 = await queryAPI({ app, query, variables: { limit: 2, offset: 0 } })
    const page2 = await queryAPI({ app, query, variables: { limit: 2, offset: 2 } })
    const all = await queryAPI({ app, query, variables: { offset: 0 } })
    const pastEnd = await queryAPI({ app, query, variables: { limit: 2, offset: 100 } })

    expect(page1.statusCode).toBe(200)
    expect(page2.statusCode).toBe(200)
    expect(page1.body.data.areas).toHaveLength(2)
    expect(page2.body.data.areas).toHaveLength(2)
    expect(page1.body.data.areas.map((a: any) => a.area_name))
      .not.toEqual(page2.body.data.areas.map((a: any) => a.area_name))
    expect(all.body.data.areas).toHaveLength(7)
    expect(pastEnd.body.data.areas).toEqual([])
  })

  it('applies limit and offset to bulkAreas', async () => {
    const query = `
      query PaginatedBulkAreas($ancestors: [String!]!, $limit: Int, $offset: Int) {
        bulkAreas(ancestors: $ancestors, limit: $limit, offset: $offset) {
          area_name
        }
      }
    `
    const ancestors = [muuidToString(usa.metadata.area_id), muuidToString(state.metadata.area_id)]

    const page1 = await queryAPI({ app, query, variables: { ancestors, limit: 2, offset: 0 } })
    const page2 = await queryAPI({ app, query, variables: { ancestors, limit: 2, offset: 2 } })

    expect(page1.statusCode).toBe(200)
    expect(page1.body.errors).toBeUndefined()
    expect(page1.body.data.bulkAreas).toHaveLength(2)
    expect(page2.body.data.bulkAreas).toHaveLength(2)
    expect(page1.body.data.bulkAreas.map((a: any) => a.area_name))
      .not.toEqual(page2.body.data.bulkAreas.map((a: any) => a.area_name))
  })

  it('applies limit and offset to organizations', async () => {
    const query = `
      query PaginatedOrganizations($limit: Int, $offset: Int) {
        organizations(sort: { displayName: 1 }, limit: $limit, offset: $offset) {
          orgId
          displayName
        }
      }
    `

    const page1 = await queryAPI({ app, query, variables: { limit: 2, offset: 0 } })
    const page2 = await queryAPI({ app, query, variables: { limit: 2, offset: 2 } })
    const all = await queryAPI({ app, query, variables: { offset: 0 } })

    expect(page1.statusCode).toBe(200)
    expect(page1.body.data.organizations).toHaveLength(2)
    expect(page2.body.data.organizations).toHaveLength(2)
    expect(page1.body.data.organizations.map((o: any) => o.orgId))
      .not.toEqual(page2.body.data.organizations.map((o: any) => o.orgId))
    expect(all.body.data.organizations).toHaveLength(5)
  })

  it('applies limit and offset to getChangeHistory', async () => {
    const query = `
      query PaginatedChangeHistory($filter: AllHistoryFilter) {
        getChangeHistory(filter: $filter) {
          id
          operation
        }
      }
    `

    const page1 = await queryAPI({ app, query, variables: { filter: { limit: 3, offset: 0 } } })
    const page2 = await queryAPI({ app, query, variables: { filter: { limit: 3, offset: 3 } } })
    const pastEnd = await queryAPI({ app, query, variables: { filter: { limit: 3, offset: 100 } } })

    expect(page1.statusCode).toBe(200)
    expect(page1.body.errors).toBeUndefined()
    expect(page1.body.data.getChangeHistory).toHaveLength(3)
    expect(page2.body.data.getChangeHistory).toHaveLength(3)
    expect(page1.body.data.getChangeHistory.map((h: any) => h.id))
      .not.toEqual(page2.body.data.getChangeHistory.map((h: any) => h.id))
    expect(pastEnd.body.data.getChangeHistory).toEqual([])
  })

  it('applies limit and offset to getOrganizationHistory', async () => {
    const query = `
      query PaginatedOrganizationHistory($filter: OrganizationHistoryFilter) {
        getOrganizationHistory(filter: $filter) {
          id
          operation
        }
      }
    `

    const present = await queryAPI({
      app,
      query,
      variables: { filter: { orgId: orgIds[0], limit: 1, offset: 0 } }
    })
    const pastEnd = await queryAPI({
      app,
      query,
      variables: { filter: { orgId: orgIds[0], limit: 1, offset: 1 } }
    })

    expect(present.statusCode).toBe(200)
    expect(present.body.errors).toBeUndefined()
    expect(present.body.data.getOrganizationHistory).toHaveLength(1)
    expect(pastEnd.body.data.getOrganizationHistory).toEqual([])
  })
})
