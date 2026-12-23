import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import { getAreaModel } from '../db/index.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../model/MutableClimbDataSource.js'
import { AreaType } from '../db/AreaTypes.js'

const UPDATE_CLIMBS = `
  mutation UpdateClimbs($input: UpdateClimbsInput) {
    updateClimbs(input: $input)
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

const CLIMB_GRADES_QUERY = `
  query ClimbGrades($uuid: ID) {
    climb(uuid: $uuid) {
      grades {
        yds
        vscale
        french
        font
        uiaa
        ewbank
        brazilianCrux
        saxon
        norwegian
        aid
        ai
        wi
      }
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

  const queryClimbGrades = async (climbUuid: string): Promise<any> => {
    const res = await queryAPI({
      app,
      query: CLIMB_GRADES_QUERY,
      operationName: 'ClimbGrades',
      variables: { uuid: climbUuid }
    })
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    return res.body.data.climb
  }

  it('creates climbs through updateClimbs and resolves them through the climb query', async () => {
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
    const ids: string[] = res.body.data.updateClimbs
    expect(ids).toHaveLength(2)

    const sportClimb = await queryClimb(ids[0])
    expect(sportClimb.name).toBe('Mutation Sport Route')
    expect(sportClimb.grades.yds).toBe('5.10a')
    expect(sportClimb.type.sport).toBe(true)
    expect(sportClimb.content.description).toBe('GraphQL beta')

    const boulder = await queryClimb(ids[1])
    expect(boulder.name).toBe('Mutation Boulder')
    expect(boulder.grades.vscale).toBe('V4')
    expect(boulder.type.bouldering).toBe(true)
  })

  it('returns Norwegian, Brazilian, Saxon and aid grades through GraphQL', async () => {
    const nor = await areas.addCountry('nor')
    const norCrag = await areas.addArea(user, 'Norway Crag', nor.metadata.area_id)
    const [norSportId, norBoulderId] = await climbs.addOrUpdateClimbs(user, norCrag.metadata.area_id, [
      { name: 'Norway Sport', disciplines: { sport: true }, grade: '7-' },
      { name: 'Norway Boulder', disciplines: { bouldering: true }, grade: '6a' }
    ])
    expect((await queryClimbGrades(norSportId)).grades.norwegian).toBe('7-')
    expect((await queryClimbGrades(norBoulderId)).grades.font).toBe('6a')

    const bra = await areas.addCountry('bra')
    const braCrag = await areas.addArea(user, 'Brazil Crag', bra.metadata.area_id)
    const [braSportId] = await climbs.addOrUpdateClimbs(user, braCrag.metadata.area_id, [
      { name: 'Brazil Sport', disciplines: { sport: true }, grade: 'V' }
    ])
    expect((await queryClimbGrades(braSportId)).grades.brazilianCrux).toBe('V')

    await getAreaModel().updateOne(
      { 'metadata.area_id': crag.metadata.area_id },
      { $set: { gradeContext: 'SX' } }
    )
    const [sxSportId, sxAidId] = await climbs.addOrUpdateClimbs(user, crag.metadata.area_id, [
      { name: 'Saxon Sport', disciplines: { sport: true }, grade: '7a' },
      { name: 'Saxon Aid', disciplines: { aid: true }, grade: 'A1' }
    ])
    expect((await queryClimbGrades(sxSportId)).grades.saxon).toBe('7a')
    expect((await queryClimbGrades(sxAidId)).grades.aid).toBe('A1')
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
