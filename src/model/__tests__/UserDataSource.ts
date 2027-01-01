import mongoose from 'mongoose'
import muuid from 'uuid-mongodb'
import { jest } from '@jest/globals'

import { getUserModel } from '../../db/index.js'
import UserDataSource, { UsernameErrorCode } from '../UserDataSource.js'
import { UpdateProfileGQLInput } from '../../db/UserTypes.js'
import inMemoryDB from '../../utils/inMemoryDB.js'

describe('UserDataSource', () => {
  let users: UserDataSource

  beforeAll(async () => {
    await inMemoryDB.connect()
    const userModel = getUserModel()
    try {
      await userModel.collection.drop()
    } catch (e) {
      console.log('Cleaning up db before test')
    }
    await userModel.ensureIndexes()
    users = new UserDataSource({ modelOrCollection: mongoose.connection.db.collection('users') })
  })

  afterAll(async () => {
    await inMemoryDB.close()
  })

  afterEach(() => {
    jest.clearAllMocks()
  })

  it('should create a new user with just username', async () => {
    const userUuid = muuid.v4()
    const updater = muuid.v4()
    const input: UpdateProfileGQLInput = {
      userUuid: userUuid.toUUID().toString(),
      username: 'cat',
      email: 'cat@example.com'
    }

    let u = await users.getUsername(userUuid)

    expect(u).toBeNull()

    await users.createOrUpdateUserProfile(updater, input)

    u = await users.getUsername(muuid.from(input.userUuid))

    expect(u?._id.toUUID().toString()).toEqual(userUuid.toUUID().toString())
    expect(u?.username).toEqual(input.username)
    expect(u?.updatedAt.getTime() ?? 0).toBeGreaterThan(0)
    expect(u?.updatedAt.getTime()).toBeLessThan(Date.now())
  })

  it('should create a new user from username and other updatable fields', async () => {
    const updater = muuid.v4()
    const userUuid = muuid.v4()
    const username = 'new-test-profile'
    const input: UpdateProfileGQLInput = {
      userUuid: userUuid.toUUID().toString(),
      username,
      displayName: 'jane doe',
      bio: 'this is a test profile',
      website: 'https://example.com',
      email: 'cat@example.com'
    }

    const u = await users.getUsername(userUuid)

    expect(u).toBeNull()

    await users.createOrUpdateUserProfile(updater, input)

    let u2 = await users.getUserPublicProfile(username)

    // check selected fields
    expect(u2).toMatchObject({
      username: input.username,
      displayName: input.displayName,
      bio: input.bio,
      website: input.website,
      email: input.email
    })

    expect(u2?._id.toUUID().toString()).toEqual(input.userUuid)

    // should allow website as an empty string to clear existing value
    await users.createOrUpdateUserProfile(updater, { userUuid: input.userUuid, website: '' })

    u2 = await users.getUserPublicProfile(username)

    // verify
    expect(u2).toMatchObject({
      username: input.username,
      displayName: input.displayName,
      bio: input.bio,
      website: '',
      email: input.email
    })
  })

  it('should require an email when creating new profile', async () => {
    const updater = muuid.v4()
    const userUuid = muuid.v4()
    const input: UpdateProfileGQLInput = {
      userUuid: userUuid.toUUID().toString(),
      username: 'woof'
    }

    await expect(
      users.createOrUpdateUserProfile(updater, input)
    ).rejects.toThrowError(/Email is required/i)
  })

  it('should reject an invalid username', async () => {
    await expect(
      users.createOrUpdateUserProfile(muuid.v4(), {
        userUuid: muuid.v4().toUUID().toString(),
        username: 'not valid',
        email: 'cat@example.com'
      })
    ).rejects.toMatchObject({
      message: 'Invalid username format.',
      extensions: { code: UsernameErrorCode.INVALID }
    })
  })

  it('should reject a username that is already taken', async () => {
    const updater = muuid.v4()
    const userUuid = muuid.v4().toUUID().toString()
    const usernameTaken = {
      message: 'Username is already taken.',
      extensions: { code: UsernameErrorCode.TAKEN }
    }

    await users.createOrUpdateUserProfile(updater, {
      userUuid: muuid.v4().toUUID().toString(),
      username: 'taken-name',
      email: 'cat@example.com'
    })

    // when creating a profile
    await expect(
      users.createOrUpdateUserProfile(updater, {
        userUuid,
        username: 'taken-name',
        email: 'dog@example.com'
      })
    ).rejects.toMatchObject(usernameTaken)

    // when updating a profile, also if only the punctuation differs
    await users.createOrUpdateUserProfile(updater, {
      userUuid,
      username: 'free-name',
      email: 'dog@example.com'
    })
    await expect(
      users.createOrUpdateUserProfile(updater, { userUuid, username: 'taken.name' })
    ).rejects.toMatchObject(usernameTaken)
  })

  it('should enforce a waiting period for username update', async () => {
    const updater = muuid.v4()
    const userUuid = muuid.v4()
    const input: UpdateProfileGQLInput = {
      userUuid: userUuid.toUUID().toString(),
      username: 'woof',
      email: 'cat@example.com'
    }

    // Initial user creation
    await users.createOrUpdateUserProfile(updater, input)

    // First update should be allowed (username 'woof1234')
    await users.createOrUpdateUserProfile(updater, {
      userUuid: input.userUuid,
      username: 'woof1234'
    })

    // Mock implementation with a function
    // that correctly tracks call count
    let callCount = 0
    jest.spyOn(UserDataSource, 'calculateLastUpdatedInDays')
      .mockImplementation(() => {
      // For both calls in the third update operation:
      // First call (account age) - return 15 days (older than 14 days)
      // Second call (last username update) - return 1 day (very recent)
        callCount++
        return callCount % 2 === 1 ? 15 : 1
      })

    // Try the update operation that should fail
    let errorThrown = false
    try {
      await users.createOrUpdateUserProfile(updater, {
        userUuid: input.userUuid,
        username: 'bark1234'
      })
    } catch (error) {
      errorThrown = true
      expect(error.message).toMatch(/Too frequent update/i)
      expect(error.extensions).toEqual({
        code: UsernameErrorCode.CHANGED_TOO_RECENTLY,
        daysToWait: 13
      })
    }

    expect(errorThrown).toBe(true)
  })

  it('should reject invalid website url', async () => {
    const updater = muuid.v4()
    const userUuid = muuid.v4()
    const input: UpdateProfileGQLInput = {
      userUuid: userUuid.toUUID().toString(),
      website: 'badurl',
      email: 'cat@example.com'
    }

    await expect(
      users.createOrUpdateUserProfile(updater, input)
    ).rejects.toThrowError(/invalid website/i)
  })
})
