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

describe('user GraphQL mutations and remaining queries', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let userUuid: string

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    user = muuid.mode('relaxed').v4()
    userUuid = muuidToString(user)
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  const updateProfile = async (input: Record<string, unknown>, callerUuid = userUuid): Promise<any> => {
    return await queryAPI({
      app,
      query: UPDATE_PROFILE,
      operationName: 'UpdateUserProfile',
      variables: { input },
      userUuid: callerUuid,
      roles: []
    })
  }

  it('creates, updates and returns a user profile via updateUser', async () => {
    const updateUser = async (input: Record<string, unknown>): Promise<any> => await queryAPI({
      app,
      query: `
        mutation UpdateUser($input: UserProfileInput) {
          updateUser(input: $input) {
            userUuid
            username
            displayName
            bio
            website
            avatar
          }
        }
      `,
      operationName: 'UpdateUser',
      variables: { input },
      userUuid,
      roles: []
    })

    const createRes = await updateUser({
      userUuid,
      username: 'profiletester',
      email: 'profiletester@example.com',
      displayName: 'Profile Tester',
      bio: 'First bio'
    })
    expect(createRes.statusCode).toBe(200)
    expect(createRes.body.errors).toBeUndefined()
    expect(createRes.body.data.updateUser).toEqual({
      userUuid,
      username: 'profiletester',
      displayName: 'Profile Tester',
      bio: 'First bio',
      website: null,
      avatar: null
    })

    const updateRes = await updateUser({ userUuid, avatar: '/u/avatar.jpg' })
    expect(updateRes.statusCode).toBe(200)
    expect(updateRes.body.errors).toBeUndefined()
    expect(updateRes.body.data.updateUser).toEqual({
      userUuid,
      username: 'profiletester',
      displayName: 'Profile Tester',
      bio: 'First bio',
      website: null,
      avatar: '/u/avatar.jpg'
    })
  })

  it('creates and updates a user profile via updateUserProfile', async () => {
    const createRes = await updateProfile({
      userUuid,
      username: 'profiletester',
      email: 'profiletester@example.com',
      displayName: 'Profile Tester',
      bio: 'First bio',
      website: 'https://example.com'
    })

    expect(createRes.statusCode).toBe(200)
    expect(createRes.body.errors).toBeUndefined()
    expect(createRes.body.data.updateUserProfile).toBe(true)

    const updateRes = await updateProfile({
      userUuid,
      displayName: 'Updated Tester',
      bio: 'Updated bio'
    })
    expect(updateRes.statusCode).toBe(200)
    expect(updateRes.body.errors).toBeUndefined()
    expect(updateRes.body.data.updateUserProfile).toBe(true)

    const profileRes = await queryAPI({
      app,
      query: `
        query UserProfile($input: LocateUserBy!) {
          user(input: $input) {
            userUuid
            username
            displayName
            bio
            website
          }
        }
      `,
      operationName: 'UserProfile',
      variables: { input: { userUuid } }
    })
    expect(profileRes.statusCode).toBe(200)
    expect(profileRes.body.data.user).toEqual({
      userUuid,
      username: 'profiletester',
      displayName: 'Updated Tester',
      bio: 'Updated bio',
      website: 'https://example.com'
    })
  })

  it('returns an error code when the username is rejected', async () => {
    const res = await updateProfile({
      userUuid,
      username: 'not valid',
      email: 'profiletester@example.com'
    })

    expect(res.body.errors[0].message).toBe('Invalid username format.')
    expect(res.body.errors[0].extensions.code).toBe('USERNAME_INVALID')
  })

  it('rejects updateUserProfile when caller is not the profile owner', async () => {
    const otherUuid = muuidToString(muuid.mode('relaxed').v4())
    const res = await updateProfile(
      { userUuid, username: 'hijack', email: 'hijack@example.com' },
      otherUuid
    )

    expect(res.statusCode).toBe(401)
    expect(res.body.errors[0].message).toBe('Not Authorised!')
  })

  it('resolves usernameExists, getUsername and getUserPublicProfileByUuid', async () => {
    await updateProfile({
      userUuid,
      username: 'querytester',
      email: 'querytester@example.com',
      displayName: 'Query Tester'
    })

    const existsRes = await queryAPI({
      app,
      query: `
        query UsernameExists($input: UsernameInput!) {
          usernameExists(input: $input)
        }
      `,
      operationName: 'UsernameExists',
      variables: { input: { username: 'querytester' } }
    })
    expect(existsRes.body.data.usernameExists).toBe(true)

    const missingRes = await queryAPI({
      app,
      query: `
        query UsernameExists($input: UsernameInput!) {
          usernameExists(input: $input)
        }
      `,
      operationName: 'UsernameExists',
      variables: { input: { username: 'no-such-user-name' } }
    })
    expect(missingRes.body.data.usernameExists).toBe(false)

    const getUsernameRes = await queryAPI({
      app,
      query: `
        query GetUsername($input: UserIDInput!) {
          getUsername(input: $input) { userUuid username }
        }
      `,
      operationName: 'GetUsername',
      variables: { input: { userUuid } }
    })
    expect(getUsernameRes.statusCode).toBe(200)
    expect(getUsernameRes.body.data.getUsername).toEqual(expect.objectContaining({
      userUuid,
      username: 'querytester'
    }))

    const byUuidRes = await queryAPI({
      app,
      query: `
        query ProfileByUuid($input: UserIDInput!) {
          getUserPublicProfileByUuid(input: $input) {
            userUuid
            username
            displayName
          }
        }
      `,
      operationName: 'ProfileByUuid',
      variables: { input: { userUuid } }
    })
    expect(byUuidRes.statusCode).toBe(200)
    expect(byUuidRes.body.data.getUserPublicProfileByUuid).toEqual(expect.objectContaining({
      userUuid,
      username: 'querytester',
      displayName: 'Query Tester'
    }))
  })

  it('resolves getUserPublicPage and errors for missing profiles', async () => {
    await updateProfile({
      userUuid,
      username: 'pageuser',
      email: 'pageuser@example.com'
    })

    const pageRes = await queryAPI({
      app,
      query: `
        query PublicUserPage($input: UsernameInput!) {
          getUserPublicPage(input: $input) {
            profile { userUuid username }
            media {
              mediaConnection {
                pageInfo { totalItems hasNextPage }
                edges { cursor node { id } }
              }
            }
          }
        }
      `,
      operationName: 'PublicUserPage',
      variables: { input: { username: 'pageuser' } }
    })
    expect(pageRes.statusCode).toBe(200)
    expect(pageRes.body.errors).toBeUndefined()
    expect(pageRes.body.data.getUserPublicPage.profile).toEqual(expect.objectContaining({
      userUuid,
      username: 'pageuser'
    }))
    expect(pageRes.body.data.getUserPublicPage.media.mediaConnection.pageInfo.totalItems).toBe(0)

    const missingRes = await queryAPI({
      app,
      query: `
        query PublicUserPage($input: UsernameInput!) {
          getUserPublicPage(input: $input) { profile { username } }
        }
      `,
      operationName: 'PublicUserPage',
      variables: { input: { username: 'missing-profile-user' } }
    })
    expect(missingRes.body.errors[0].message).toBe('User profile not found.')
  })
})
