import { ApolloServer } from '@apollo/server'
import express from 'express'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'

const UPDATE_PROFILE = `
  mutation UpdateUserProfile($input: UserProfileInput) {
    updateUserProfile(input: $input)
  }
`

describe('updateUserProfile email validation (issue #500)', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let userUuid: string

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    userUuid = muuidToString(muuid.mode('relaxed').v4())
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  const updateProfile = async (input: Record<string, unknown>): Promise<any> => {
    return await queryAPI({
      app,
      query: UPDATE_PROFILE,
      operationName: 'UpdateUserProfile',
      variables: { input },
      userUuid,
      roles: []
    })
  }

  it('rejects an invalid email address', async () => {
    const res = await updateProfile({
      userUuid,
      username: 'invalidemailuser',
      email: 'not-an-email'
    })

    expect(res.body.errors).toBeDefined()
    expect(res.body.errors[0].message).toContain('Please provide a valid email')
    expect(res.body.data?.updateUserProfile).toBeNull()
  })

  it('accepts a valid email address and updates without re-supplying email', async () => {
    const createRes = await updateProfile({
      userUuid,
      username: 'validemailuser',
      email: 'valid@example.com'
    })
    expect(createRes.body.errors).toBeUndefined()
    expect(createRes.body.data.updateUserProfile).toBe(true)

    const updateRes = await updateProfile({
      userUuid,
      displayName: 'Valid User'
    })
    expect(updateRes.body.errors).toBeUndefined()
    expect(updateRes.body.data.updateUserProfile).toBe(true)
  })
})
