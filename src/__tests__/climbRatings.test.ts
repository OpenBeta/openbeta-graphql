import { ApolloServer } from '@apollo/server'
import { jest } from '@jest/globals'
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

const IMPORT_CLIMB_RATINGS = `
  mutation ImportClimbRatings($input: [ClimbRatingInput!]!) {
    importClimbRatings(input: $input)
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

const BULK_AREAS_MY_RATING_QUERY = `
  query BulkAreasMyRating($ancestors: [String!]!) {
    bulkAreas(ancestors: $ancestors) {
      climbs {
        uuid
        myRating
      }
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

  const importRatings = async (
    input: Array<{ climbId: string, rating: number, source?: string }>,
    userUuid: string = userA
  ): Promise<any> => {
    return await queryAPI({
      app,
      query: IMPORT_CLIMB_RATINGS,
      operationName: 'ImportClimbRatings',
      variables: { input },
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
      variables: { climbId: climbOne, rating: 4 }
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
    const created = await rate(climbOne, 4)
    expect(created.statusCode).toBe(200)
    expect(created.body.errors).toBeUndefined()
    expect(created.body.data.rateClimb).toEqual({ average: 4, count: 1, qualityIndex: 4 })

    const updated = await rate(climbOne, 3)
    expect(updated.body.data.rateClimb).toEqual({ average: 3, count: 1, qualityIndex: 3 })
    expect(await getClimbRatingModel().countDocuments({})).toBe(1)

    const climb = await getClimb(climbOne, userA)
    expect(climb.rating).toEqual({ average: 3, count: 1, qualityIndex: 3 })
    expect(climb.myRating).toBe(3)
  })

  it('rounds averages to the nearest 0.5 and computes the Bayesian quality index', async () => {
    // All ratings: 4 + 3 + 3 = 10 across 3 ratings => global average C = 10/3
    await rate(climbOne, 4, userA)
    await rate(climbOne, 3, userB)
    await rate(climbOne, 3, userC)

    const climb = await getClimb(climbOne)
    expect(climb.rating.count).toBe(3)
    // 10/3 = 3.333… rounds to the nearest half: 3.5
    expect(climb.rating.average).toBe(3.5)
    // (10 + 5 * (10/3)) / (3 + 5) = 10/3
    expect(climb.rating.qualityIndex).toBeCloseTo(10 / 3, 8)
  })

  it('uses the global average as prior across multiple climbs', async () => {
    // Climb one: 4 + 3 = 7/2; Climb two: 2/1 => global C = 9/3 = 3
    await rate(climbOne, 4, userA)
    await rate(climbOne, 3, userB)
    await rate(climbTwo, 2, userA)

    const one = await getClimb(climbOne)
    expect(one.rating).toEqual({
      average: 3.5,
      count: 2,
      qualityIndex: 22 / 7
    })
    const two = await getClimb(climbTwo)
    expect(two.rating.average).toBe(2)
    expect(two.rating.count).toBe(1)
    expect(two.rating.qualityIndex).toBeCloseTo(17 / 6, 8)
  })

  it('returns the caller own rating separately and null for anonymous or unrated users', async () => {
    await rate(climbOne, 4, userA)

    const asA = await getClimb(climbOne, userA)
    expect(asA.myRating).toBe(4)
    expect(asA.rating.average).toBe(4)

    const asB = await getClimb(climbOne, userB)
    expect(asB.myRating).toBeNull()
    expect(asB.rating.average).toBe(4)

    const anonymous = await request(app).post('/').send({
      query: CLIMB_RATING_QUERY,
      operationName: 'ClimbRating',
      variables: { uuid: climbOne }
    })
    expect(anonymous.statusCode).toBe(200)
    expect(anonymous.body.errors).toBeUndefined()
    expect(anonymous.body.data.climb.myRating).toBeNull()
    expect(anonymous.body.data.climb.rating.average).toBe(4)
  })

  it('removes only the caller rating and returns the updated summary', async () => {
    await rate(climbOne, 4, userA)
    await rate(climbOne, 3, userB)

    const removed = await remove(climbOne, userA)
    expect(removed.statusCode).toBe(200)
    expect(removed.body.errors).toBeUndefined()
    expect(removed.body.data.removeClimbRating.average).toBe(3)
    expect(removed.body.data.removeClimbRating.count).toBe(1)

    const asA = await getClimb(climbOne, userA)
    expect(asA.myRating).toBeNull()
    const asB = await getClimb(climbOne, userB)
    expect(asB.myRating).toBe(3)
    expect(asB.rating.count).toBe(1)

    const lastRemoved = await remove(climbOne, userB)
    expect(lastRemoved.body.data.removeClimbRating).toBeNull()
    expect((await getClimb(climbOne)).rating).toBeNull()
  })

  it('rejects invalid ratings, climb IDs, and nonexistent climbs with BAD_USER_INPUT', async () => {
    for (const invalidRating of [0, 5, -1]) {
      const res = await rate(climbOne, invalidRating)
      expect(res.statusCode).toBe(200)
      expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
    }

    const badId = await rate('not-a-uuid', 4)
    expect(badId.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')

    const missingClimb = await rate(muuidToString(muuid.mode('relaxed').v4()), 4)
    expect(missingClimb.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
    expect(missingClimb.body.errors[0].message).toBe('Climb not found')

    const badRemove = await remove('not-a-uuid')
    expect(badRemove.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
  })

  it('accepts both ends of the 1–4 rating scale', async () => {
    const low = await rate(climbOne, 1)
    expect(low.body.errors).toBeUndefined()
    expect(low.body.data.rateClimb.average).toBe(1)

    const high = await rate(climbOne, 4)
    expect(high.body.errors).toBeUndefined()
    expect(high.body.data.rateClimb.average).toBe(4)
  })

  it('records the rating source for MP imports and defaults native ratings to OB', async () => {
    const imported = await rate(climbOne, 4, userA, 'RateClimbWithSource', RATE_CLIMB_SOURCE, { source: 'MP' })
    expect(imported.body.errors).toBeUndefined()
    expect(imported.body.data.rateClimb.average).toBe(4)
    const importedDoc = await getClimbRatingModel().findOne({}).lean()
    expect(importedDoc?.source).toBe('MP')

    await rate(climbOne, 2, userA)
    const nativeDoc = await getClimbRatingModel().findOne({}).lean()
    expect(nativeDoc?.source).toBe('OB')
  })

  it('imports ratings in a batch with source MP and last duplicate winning', async () => {
    const res = await importRatings([
      { climbId: climbOne, rating: 4 },
      { climbId: climbOne, rating: 2, source: 'OB' },
      { climbId: climbTwo, rating: 3 }
    ])
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.importClimbRatings).toBe(2)

    const one = await getClimb(climbOne, userA)
    expect(one.myRating).toBe(2)
    expect(one.rating.average).toBe(2)
    const two = await getClimb(climbTwo, userA)
    expect(two.myRating).toBe(3)
    expect(two.rating.average).toBe(3)

    const docs = await getClimbRatingModel().find({}).lean()
    expect(docs).toHaveLength(2)
    expect(docs.find(doc => ClimbRatingDataSource.toUuidString(doc.climbId) === climbOne)?.source).toBe('OB')
    expect(docs.find(doc => ClimbRatingDataSource.toUuidString(doc.climbId) === climbTwo)?.source).toBe('MP')

    // Another user's ratings are unaffected by a user's batch import.
    await importRatings([{ climbId: climbOne, rating: 4 }], userB)
    const forA = await getClimb(climbOne, userA)
    const forB = await getClimb(climbOne, userB)
    expect(forA.myRating).toBe(2)
    expect(forB.myRating).toBe(4)
    expect(forA.rating.count).toBe(2)
  })

  it('validates an entire rating import batch before writing anything', async () => {
    const before = await getClimbRatingModel().countDocuments({})
    const badRating = await importRatings([
      { climbId: climbOne, rating: 4 },
      { climbId: climbTwo, rating: 5 }
    ])
    expect(badRating.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
    expect(await getClimbRatingModel().countDocuments({})).toBe(before)

    const missingClimb = await importRatings([
      { climbId: climbOne, rating: 4 },
      { climbId: muuidToString(muuid.mode('relaxed').v4()), rating: 3 }
    ])
    expect(missingClimb.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
    expect(missingClimb.body.errors[0].message).toBe('Climb not found')
    expect(await getClimbRatingModel().countDocuments({})).toBe(before)

    const empty = await importRatings([])
    expect(empty.body.errors).toBeUndefined()
    expect(empty.body.data.importClimbRatings).toBe(0)

    const tooMany = await importRatings(
      Array.from({ length: 501 }, () => ({ climbId: climbOne, rating: 4 }))
    )
    expect(tooMany.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
  })

  it('requires authentication for batch rating import', async () => {
    const res = await request(app).post('/').send({
      query: IMPORT_CLIMB_RATINGS,
      operationName: 'ImportClimbRatings',
      variables: { input: [{ climbId: climbOne, rating: 4 }] }
    })
    expect(res.statusCode).toBe(401)
    expect(res.body.errors[0].extensions.code).toBe('FORBIDDEN')
  })

  it('looks up the caller own ratings for the climbs of all areas in one batch', async () => {
    await rate(climbOne, 4, userA)
    await rate(climbOne, 2, userB)
    await rate(climbTwo, 3, userB)
    await rate(climbThree, 1, userA)

    const getUserRatings = jest.spyOn(ratings, 'getUserRatings')
    try {
      const res = await queryAPI({
        app,
        query: BULK_AREAS_MY_RATING_QUERY,
        operationName: 'BulkAreasMyRating',
        variables: { ancestors: state.ancestors.split(',') },
        userUuid: userA
      })
      expect(res.body.errors).toBeUndefined()
      const areaClimbs = res.body.data.bulkAreas.flatMap(area => area.climbs)
      expect(areaClimbs).toHaveLength(3)
      expect(areaClimbs).toEqual(expect.arrayContaining([
        { uuid: climbOne, myRating: 4 },
        { uuid: climbTwo, myRating: null },
        { uuid: climbThree, myRating: 1 }
      ]))
      expect(getUserRatings).toHaveBeenCalledTimes(1)
    } finally {
      getUserRatings.mockRestore()
    }
  })

  it('aggregates ratings across an area subtree and returns null for unrated areas', async () => {
    await rate(climbOne, 4, userA)
    await rate(climbTwo, 3, userB)
    await rate(climbThree, 2, userC)

    // Global C = 9/3 = 3
    const cragOneData = await getArea(muuidToString(cragOne.metadata.area_id))
    expect(cragOneData.rating.average).toBe(3.5)
    expect(cragOneData.rating.count).toBe(2)
    expect(cragOneData.rating.qualityIndex).toBeCloseTo(22 / 7, 8)

    const cragTwoData = await getArea(muuidToString(cragTwo.metadata.area_id))
    expect(cragTwoData.rating.average).toBe(2)
    expect(cragTwoData.rating.count).toBe(1)
    expect(cragTwoData.rating.qualityIndex).toBeCloseTo(17 / 6, 8)

    const stateData = await getArea(muuidToString(state.metadata.area_id))
    expect(stateData.rating.average).toBe(3)
    expect(stateData.rating.count).toBe(3)
    expect(stateData.rating.qualityIndex).toBe(3)

    const countryData = await getArea(muuidToString(usa.metadata.area_id))
    expect(countryData.rating.count).toBe(3)

    const unrated = await getArea(muuidToString(unratedCrag.metadata.area_id))
    expect(unrated.rating).toBeNull()
  })

  it('deletes ratings when their climb is deleted', async () => {
    await rate(climbOne, 4, userA)
    await rate(climbTwo, 3, userB)
    expect(await getClimbRatingModel().countDocuments({})).toBe(2)

    const deleted = await climbs.deleteClimbs(user, cragOne.metadata.area_id, [muuid.from(climbOne)])
    expect(deleted).toBe(1)

    const remaining = await getClimbRatingModel().find({}).lean()
    expect(remaining).toHaveLength(1)
    expect(ClimbRatingDataSource.toUuidString(remaining[0].climbId)).toBe(climbTwo)
    expect(await ratings.getUserRatings(userA, [climbOne])).toEqual(new Map())
  })
})
