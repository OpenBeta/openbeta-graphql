import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../model/MutableClimbDataSource.js'
import { AreaType } from '../db/AreaTypes.js'

const UPDATE_CLIMBS = `
  mutation UpdateClimbs($input: UpdateClimbsInput) {
    updateClimbs(input: $input) {
      id
      uuid
      name
      grades { yds vscale }
      type { sport bouldering }
      content { description }
    }
  }
`

const UPDATE_CLIMB = `
  mutation UpdateClimb($input: SingleClimbInput!) {
    updateClimb(input: $input) {
      id
      uuid
      name
      grades { yds }
      type { sport }
      content { description }
    }
  }
`

const DELETE_CLIMBS = `
  mutation DeleteClimbs($input: DeleteManyClimbsInput) {
    deleteClimbs(input: $input)
  }
`

const CLIMB_QUERY = `
  query ClimbDetails($uuid: ID) {
    climb(uuid: $uuid) {
      id
      uuid
      name
      grades { yds vscale }
      type { sport bouldering }
      content { description }
    }
  }
`

describe('climb GraphQL mutations', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let userUuid: string
  let areas: MutableAreaDataSource
  let climbs: MutableClimbDataSource
  let usa: AreaType
  let crag: AreaType

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    user = muuid.mode('relaxed').v4()
    userUuid = muuidToString(user)
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    climbs = MutableClimbDataSource.getInstance()
    usa = await areas.addCountry('usa')
    const state = await areas.addArea(user, 'Climb Mutation State', usa.metadata.area_id)
    crag = await areas.addArea(user, 'Climb Mutation Crag', state.metadata.area_id)
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  const queryClimb = async (climbUuid: string): Promise<any> => {
    const res = await queryAPI({
      app,
      query: CLIMB_QUERY,
      operationName: 'ClimbDetails',
      variables: { uuid: climbUuid }
    })
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    return res.body.data.climb
  }

  it('creates climbs through updateClimbs and returns the climbs in input order', async () => {
    const res = await queryAPI({
      app,
      query: UPDATE_CLIMBS,
      operationName: 'UpdateClimbs',
      variables: {
        input: {
          parentId: muuidToString(crag.metadata.area_id),
          changes: [
            {
              name: 'Mutation Sport Route',
              disciplines: { sport: true },
              grade: '5.10a',
              description: 'GraphQL beta'
            },
            {
              name: 'Mutation Boulder',
              disciplines: { bouldering: true },
              grade: 'V4'
            }
          ]
        }
      },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    const createdClimbs = res.body.data.updateClimbs
    expect(createdClimbs).toHaveLength(2)

    const [sportClimb, boulder] = createdClimbs
    expect(sportClimb).toEqual(expect.objectContaining({
      id: sportClimb.uuid,
      name: 'Mutation Sport Route',
      grades: expect.objectContaining({ yds: '5.10a' }),
      type: expect.objectContaining({ sport: true }),
      content: expect.objectContaining({ description: 'GraphQL beta' })
    }))
    expect(boulder).toEqual(expect.objectContaining({
      id: boulder.uuid,
      name: 'Mutation Boulder',
      grades: expect.objectContaining({ vscale: 'V4' }),
      type: expect.objectContaining({ bouldering: true })
    }))

    const queriedSportClimb = await queryClimb(sportClimb.id)
    expect(queriedSportClimb.name).toBe('Mutation Sport Route')
    expect(queriedSportClimb.grades.yds).toBe('5.10a')
    expect(queriedSportClimb.type.sport).toBe(true)
    expect(queriedSportClimb.content.description).toBe('GraphQL beta')

    const queriedBoulder = await queryClimb(boulder.id)
    expect(queriedBoulder.name).toBe('Mutation Boulder')
    expect(queriedBoulder.grades.vscale).toBe('V4')
    expect(queriedBoulder.type.bouldering).toBe(true)
  })

  it('updates existing climbs through updateClimbs and returns them in input order', async () => {
    const [firstId, secondId] = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'First Climb', disciplines: { sport: true }, grade: '5.8' },
      { name: 'Second Climb', disciplines: { sport: true }, grade: '5.9' }
    ])

    const res = await queryAPI({
      app,
      query: UPDATE_CLIMBS,
      operationName: 'UpdateClimbs',
      variables: {
        input: {
          parentId: muuidToString(crag.metadata.area_id),
          changes: [
            {
              id: secondId,
              name: 'Second Renamed',
              disciplines: { sport: true },
              grade: '5.10b',
              description: 'Updated second beta'
            },
            {
              id: firstId,
              description: 'First beta'
            }
          ]
        }
      },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.updateClimbs).toEqual([
      expect.objectContaining({
        id: secondId,
        uuid: secondId,
        name: 'Second Renamed',
        grades: expect.objectContaining({ yds: '5.10b' }),
        content: expect.objectContaining({ description: 'Updated second beta' })
      }),
      expect.objectContaining({
        id: firstId,
        uuid: firstId,
        name: 'First Climb',
        content: expect.objectContaining({ description: 'First beta' })
      })
    ])
  })

  it('updates a single climb by id without needing the parent area id', async () => {
    const [climbId] = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Original Climb', disciplines: { sport: true }, grade: '5.9' }
    ])

    const res = await queryAPI({
      app,
      query: UPDATE_CLIMB,
      operationName: 'UpdateClimb',
      variables: {
        input: {
          id: climbId,
          name: 'Renamed Climb',
          disciplines: { sport: true },
          grade: '5.11a',
          description: 'Updated beta'
        }
      },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.updateClimb).toEqual(expect.objectContaining({
      id: climbId,
      uuid: climbId,
      name: 'Renamed Climb',
      grades: expect.objectContaining({ yds: '5.11a' }),
      content: expect.objectContaining({ description: 'Updated beta' })
    }))

    const queried = await queryClimb(climbId)
    expect(queried.name).toBe('Renamed Climb')
    expect(queried.grades.yds).toBe('5.11a')
  })

  it('returns a BAD_USER_INPUT error when updateClimb cannot find the climb', async () => {
    const missingId = muuidToString(muuid.v4())
    const res = await queryAPI({
      app,
      query: UPDATE_CLIMB,
      operationName: 'UpdateClimb',
      variables: { input: { id: missingId, name: 'Missing' } },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors[0].message).toContain('not found')
    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
  })

  it('soft-deletes climbs with deleteClimbs and removes them from the parent area', async () => {
    const [firstId, secondId] = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Delete Me', disciplines: { sport: true }, grade: '5.8' },
      { name: 'Keep Me', disciplines: { sport: true }, grade: '5.9' }
    ])

    const res = await queryAPI({
      app,
      query: DELETE_CLIMBS,
      operationName: 'DeleteClimbs',
      variables: {
        input: {
          parentId: muuidToString(crag.metadata.area_id),
          idList: [firstId]
        }
      },
      userUuid,
      roles: ['editor']
    })

    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.deleteClimbs).toBe(1)

    const areaRes = await queryAPI({
      app,
      query: `
        query AreaClimbs($uuid: ID) {
          area(uuid: $uuid) {
            totalClimbs
            climbs { id name }
          }
        }
      `,
      variables: { uuid: muuidToString(crag.metadata.area_id) }
    })
    expect(areaRes.statusCode).toBe(200)
    expect(areaRes.body.data.area.totalClimbs).toBe(1)
    expect(areaRes.body.data.area.climbs).toEqual([
      expect.objectContaining({ id: secondId, name: 'Keep Me' })
    ])
  })
})
