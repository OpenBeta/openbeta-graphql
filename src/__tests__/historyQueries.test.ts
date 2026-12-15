import { ApolloServer } from '@apollo/server'
import { jest } from '@jest/globals'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import UserDataSource from '../model/UserDataSource.js'

jest.setTimeout(60000)

describe('area history GraphQL queries', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let userUuid: string
  let areas: MutableAreaDataSource

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    user = muuid.mode('relaxed').v4()
    userUuid = muuidToString(user)
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    await UserDataSource.getInstance().createOrUpdateUserProfile(user, {
      userUuid,
      username: 'historyqueryuser',
      email: 'historyqueryuser@example.com'
    })
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  const HISTORY_QUERY = `
    query AreaHistory($filter: AreaHistoryFilter) {
      getAreaHistory(filter: $filter) {
        id
        operation
        editedBy
        editedByUser
        changes {
          dbOp
          updateDescription { updatedFields }
          fullDocument {
            ... on Area {
              areaName
              uuid
              metadata { areaId }
            }
          }
        }
      }
    }
  `

  it('returns area change history filtered by areaId', async () => {
    const usa = await areas.addCountry('usa')
    const state = await areas.addArea(user, 'History State', usa.metadata.area_id)
    await areas.updateArea(user, state.metadata.area_id, { areaName: 'History State Renamed' })

    const stateUuid = muuidToString(state.metadata.area_id)
    const res = await queryAPI({
      app,
      query: HISTORY_QUERY,
      operationName: 'AreaHistory',
      variables: { filter: { areaId: stateUuid } }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const history = res.body.data.getAreaHistory
    expect(history.length).toBeGreaterThanOrEqual(2)
    expect(history.map((h: any) => h.operation)).toEqual(
      expect.arrayContaining(['addArea', 'updateArea'])
    )
    expect(history.every((h: any) => h.editedBy === userUuid)).toBe(true)
    expect(history.every((h: any) => h.editedByUser === 'historyqueryuser')).toBe(true)

    const updateHistory = history.find((h: any) => h.operation === 'updateArea')
    expect(updateHistory.changes[0].dbOp).toBeDefined()
    expect(updateHistory.changes.some((c: any) =>
      c.fullDocument?.uuid === stateUuid || c.fullDocument?.metadata?.areaId === stateUuid
    )).toBe(true)
  })

  it('returns all area history records when no areaId is supplied', async () => {
    const usa = await areas.addCountry('usa')
    await areas.addArea(user, 'History All State', usa.metadata.area_id)

    const res = await queryAPI({
      app,
      query: `
        query AllAreaHistory($filter: AreaHistoryFilter) {
          getAreaHistory(filter: $filter) { id operation }
        }
      `,
      operationName: 'AllAreaHistory',
      variables: { filter: {} }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.getAreaHistory.length).toBeGreaterThanOrEqual(1)
    expect(res.body.data.getAreaHistory.map((h: any) => h.operation)).toContain('addArea')
  })

  it('returns an empty list for an area with no history', async () => {
    const res = await queryAPI({
      app,
      query: `
        query AreaHistory($filter: AreaHistoryFilter) {
          getAreaHistory(filter: $filter) { id }
        }
      `,
      operationName: 'AreaHistory',
      variables: { filter: { areaId: muuidToString(muuid.v4()) } }
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.getAreaHistory).toEqual([])
  })
})
