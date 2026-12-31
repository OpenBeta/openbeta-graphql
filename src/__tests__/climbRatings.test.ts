import { ApolloServer } from '@apollo/server'
import express from 'express'
import request from 'supertest'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import MutableClimbDataSource from '../model/MutableClimbDataSource.js'
import ClimbRatingDataSource from '../model/ClimbRatingDataSource.js'
import { getClimbRatingModel } from '../db/ClimbRatingSchema.js'
import { AreaType } from '../db/AreaTypes.js'

const RATE_CLIMB = `
  mutation RateClimb($climbId: ID!, $rating: Int!) {
    rateClimb(climbId: $climbId, rating: $rating) {
      average
      count
      qualityIndex
    }
  }
`

const RATE_CLIMB_SOURCE = `
  mutation RateClimbWithSource($climbId: ID!, $rating: Int!, $source: ClimbRatingSource) {
    rateClimb(climbId: $climbId, rating: $rating, source: $source) {
      average
      count
      qualityIndex
    }
  }
`

const REMOVE_CLIMB_RATING = `
  mutation RemoveClimbRating($climbId: ID!) {
    removeClimbRating(climbId: $climbId) {
      average
      count
      qualityIndex
    }
  }
`

const CLIMB_RATING_QUERY = `
  query ClimbRating($uuid: ID) {
    climb(uuid: $uuid) {
      id
      rating {
        average
        count
        qualityIndex
      }
      myRating
    }
  }
`

const AREA_RATING_QUERY = `
  query AreaRating($uuid: ID) {
    area(uuid: $uuid) {
      uuid
      rating {
        average
        count
        qualityIndex
      }
    }
  }
`

describe('climb star ratings', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let userA: string
  let userB: string
  let userC: string
  let areas: MutableAreaDataSource
  let climbs: MutableClimbDataSource
  let ratings: ClimbRatingDataSource
  let usa: AreaType
  let state: AreaType
  let cragOne: AreaType
  let cragTwo: AreaType
  let unratedCrag: AreaType
  let climbOne: string
  let climbTwo: string
  let climbThree: string

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    user = muuid.mode('relaxed').v4()
    userA = muuidToString(muuid.mode('relaxed').v4())
    userB = muuidToString(muuid.mode('relaxed').v4())
    userC = muuidToString(muuid.mode('relaxed').v4())
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    climbs = MutableClimbDataSource.getInstance()
    ratings = ClimbRatingDataSource.getInstance()

    usa = await areas.addCountry('usa')
    state = await areas.addArea(user, 'Rating State', usa.metadata.area_id)
    cragOne = await areas.addArea(user, 'Rating Crag One', state.metadata.area_id, undefined, undefined, true)
    cragTwo = await areas.addArea(user, 'Rating Crag Two', state.metadata.area_id, undefined, undefined, true)
    unratedCrag = await areas.addArea(user, 'Unrated Crag', state.metadata.area_id, undefined, undefined, true)

    const oneIds = await climbs.addOrUpdateClimbs(user, cragOne.metadata.area_id, [
      { name: 'Rating Route One', disciplines: { sport: true }, grade: '5.10a' },
      { name: 'Rating Route Two', disciplines: { sport: true }, grade: '5.10b' }
    ])
    const twoIds = await climbs.addOrUpdateClimbs(user, cragTwo.metadata.area_id, [
      { name: 'Rating Route Three', disciplines: { sport: true }, grade: '5.10c' }
    ])
    climbOne = oneIds[0]
    climbTwo = oneIds[1]
    climbThree = twoIds[0]
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  const rate = async (
    climbId: string,
    rating: number,
    userUuid: string = userA,
    operationName: string = 'RateClimb',
    query: string = RATE_CLIMB,
    extraVariables: Record<string, unknown> = {}
  ): Promise<any> => {
    return await queryAPI({
      app,
      query,
      operationName,
      variables: { climbId, rating, ...extraVariables },
      userUuid,
      roles: []
    })
  }

  const remove = async (climbId: string, userUuid: string = userA): Promise<any> => {
    return await queryAPI({
      app,
      query: REMOVE_CLIMB_RATING,
      operationName: 'RemoveClimbRating',
      variables: { climbId },
      userUuid,
      roles: []
    })
  }

  const getClimb = async (uuid: string, userUuid?: string): Promise<any> => {
    const res = await queryAPI({
      app,
      query: CLIMB_RATING_QUERY,
      operationName: 'ClimbRating',
      variables: { uuid },
      ...(userUuid != null ? { userUuid } : { userUuid: null as unknown as string })
    })
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    return res.body.data.climb
  }

  const getArea = async (uuid: string): Promise<any> => {
    const res = await queryAPI({
      app,
      query: AREA_RATING_QUERY,
      operationName: 'AreaRating',
      variables: { uuid }
    })
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    return res.body.data.area
  }

  it('requires authentication for rating mutations', async () => {
    const rateRes = await request(app).post('/').send({
      query: RATE_CLIMB,
      operationName: 'RateClimb',
      variables: { climbId: climbOne, rating: 5 }
    })
    expect(rateRes.statusCode).toBe(401)
    expect(rateRes.body.errors[0].extensions.code).toBe('FORBIDDEN')

    const removeRes = await request(app).post('/').send({
      query: REMOVE_CLIMB_RATING,
      operationName: 'RemoveClimbRating',
      variables: { climbId: climbOne }
    })
    expect(removeRes.statusCode).toBe(401)
    expect(removeRes.body.errors[0].extensions.code).toBe('FORBIDDEN')
  })

  it('stores one rating per user per climb and updates replace it', async () => {
    const created = await rate(climbOne, 5)
    expect(created.statusCode).toBe(200)
    expect(created.body.errors).toBeUndefined()
    expect(created.body.data.rateClimb).toEqual({ average: 5, count: 1, qualityIndex: 5 })

    const updated = await rate(climbOne, 3)
    expect(updated.body.data.rateClimb).toEqual({ average: 3, count: 1, qualityIndex: 3 })
    expect(await getClimbRatingModel().countDocuments({})).toBe(1)

    const climb = await getClimb(climbOne, userA)
    expect(climb.rating).toEqual({ average: 3, count: 1, qualityIndex: 3 })
    expect(climb.myRating).toBe(3)
  })

  it('rounds averages to the nearest 0.5 and computes the Bayesian quality index', async () => {
    // All ratings: 5 + 4 + 4 = 13 across 3 ratings => global average C = 13/3
    await rate(climbOne, 5, userA)
    await rate(climbOne, 4, userB)
    await rate(climbOne, 4, userC)

    const climb = await getClimb(climbOne)
    expect(climb.rating.count).toBe(3)
    expect(climb.rating.average).toBe(4.5)
    // (13 + 5 * (13/3)) / (3 + 5) = 13/3
    expect(climb.rating.qualityIndex).toBeCloseTo(13 / 3, 8)
  })

  it('uses the global average as prior across multiple climbs', async () => {
    // Climb one: 5 + 4 = 9/2; Climb two: 3/1 => global C = 12/3 = 4
    await rate(climbOne, 5, userA)
    await rate(climbOne, 4, userB)
    await rate(climbTwo, 3, userA)

    const one = await getClimb(climbOne)
    expect(one.rating).toEqual({
      average: 4.5,
      count: 2,
      qualityIndex: 29 / 7
    })
    const two = await getClimb(climbTwo)
    expect(two.rating.average).toBe(3)
    expect(two.rating.count).toBe(1)
    expect(two.rating.qualityIndex).toBeCloseTo(23 / 6, 8)
  })

  it('returns the caller own rating separately and null for anonymous or unrated users', async () => {
    await rate(climbOne, 5, userA)

    const asA = await getClimb(climbOne, userA)
    expect(asA.myRating).toBe(5)
    expect(asA.rating.average).toBe(5)

    const asB = await getClimb(climbOne, userB)
    expect(asB.myRating).toBeNull()
    expect(asB.rating.average).toBe(5)

    const anonymous = await request(app).post('/').send({
      query: CLIMB_RATING_QUERY,
      operationName: 'ClimbRating',
      variables: { uuid: climbOne }
    })
    expect(anonymous.statusCode).toBe(200)
    expect(anonymous.body.errors).toBeUndefined()
    expect(anonymous.body.data.climb.myRating).toBeNull()
    expect(anonymous.body.data.climb.rating.average).toBe(5)
  })

  it('removes only the caller rating and returns the updated summary', async () => {
    await rate(climbOne, 5, userA)
    await rate(climbOne, 4, userB)

    const removed = await remove(climbOne, userA)
    expect(removed.statusCode).toBe(200)
    expect(removed.body.errors).toBeUndefined()
    expect(removed.body.data.removeClimbRating.average).toBe(4)
    expect(removed.body.data.removeClimbRating.count).toBe(1)

    const asA = await getClimb(climbOne, userA)
    expect(asA.myRating).toBeNull()
    const asB = await getClimb(climbOne, userB)
    expect(asB.myRating).toBe(4)
    expect(asB.rating.count).toBe(1)

    const lastRemoved = await remove(climbOne, userB)
    expect(lastRemoved.body.data.removeClimbRating).toBeNull()
    expect((await getClimb(climbOne)).rating).toBeNull()
  })

  it('rejects invalid ratings, climb IDs, and nonexistent climbs with BAD_USER_INPUT', async () => {
    for (const invalidRating of [0, 6, -1]) {
      const res = await rate(climbOne, invalidRating)
      expect(res.statusCode).toBe(200)
      expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
    }

    const badId = await rate('not-a-uuid', 5)
    expect(badId.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')

    const missingClimb = await rate(muuidToString(muuid.mode('relaxed').v4()), 5)
    expect(missingClimb.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
    expect(missingClimb.body.errors[0].message).toBe('Climb not found')

    const badRemove = await remove('not-a-uuid')
    expect(badRemove.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
  })

  it('records the rating source for MP imports and defaults native ratings to OB', async () => {
    const imported = await rate(climbOne, 4, userA, 'RateClimbWithSource', RATE_CLIMB_SOURCE, { source: 'MP' })
    expect(imported.body.errors).toBeUndefined()
    expect(imported.body.data.rateClimb.average).toBe(4)
    const importedDoc = await getClimbRatingModel().findOne({}).lean()
    expect(importedDoc?.source).toBe('MP')

    await rate(climbOne, 5, userA)
    const nativeDoc = await getClimbRatingModel().findOne({}).lean()
    expect(nativeDoc?.source).toBe('OB')
  })

  it('aggregates ratings across an area subtree and returns null for unrated areas', async () => {
    await rate(climbOne, 5, userA)
    await rate(climbTwo, 4, userB)
    await rate(climbThree, 3, userC)

    // Global C = 12/3 = 4
    const cragOneData = await getArea(muuidToString(cragOne.metadata.area_id))
    expect(cragOneData.rating.average).toBe(4.5)
    expect(cragOneData.rating.count).toBe(2)
    expect(cragOneData.rating.qualityIndex).toBeCloseTo(29 / 7, 8)

    const cragTwoData = await getArea(muuidToString(cragTwo.metadata.area_id))
    expect(cragTwoData.rating.average).toBe(3)
    expect(cragTwoData.rating.count).toBe(1)
    expect(cragTwoData.rating.qualityIndex).toBeCloseTo(23 / 6, 8)

    const stateData = await getArea(muuidToString(state.metadata.area_id))
    expect(stateData.rating.average).toBe(4)
    expect(stateData.rating.count).toBe(3)
    expect(stateData.rating.qualityIndex).toBe(4)

    const countryData = await getArea(muuidToString(usa.metadata.area_id))
    expect(countryData.rating.count).toBe(3)

    const unrated = await getArea(muuidToString(unratedCrag.metadata.area_id))
    expect(unrated.rating).toBeNull()
  })

  it('deletes ratings when their climb is deleted', async () => {
    await rate(climbOne, 5, userA)
    await rate(climbTwo, 4, userB)
    expect(await getClimbRatingModel().countDocuments({})).toBe(2)

    const deleted = await climbs.deleteClimbs(user, cragOne.metadata.area_id, [muuid.from(climbOne)])
    expect(deleted).toBe(1)

    const remaining = await getClimbRatingModel().find({}).lean()
    expect(remaining).toHaveLength(1)
    expect(ClimbRatingDataSource.toUuidString(remaining[0].climbId)).toBe(climbTwo)
    expect(await ratings.getUserRating(userA, climbOne)).toBeNull()
  })
})
