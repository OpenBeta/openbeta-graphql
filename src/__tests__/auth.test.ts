import { ApolloServer } from '@apollo/server'
import express from 'express'
import { jest } from '@jest/globals'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import muid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'

const PUBLIC_QUERY = `
  query PublicAreas {
    areas(limit: 1) {
      area_name
    }
  }
`

interface ProtectedMutationCase {
  name: string
  query: string
  operationName: string
  variables: (userUuid: string, otherUserUuid: string) => Record<string, unknown>
  wrongRoles: string[]
  wrongUserUuid?: string
  allowedRoles: string[]
  ownershipTestMovedToFixPr?: boolean
}

const MEDIA_ID = '64b7f0a1f0a1f0a1f0a1f0a1'

const protectedMutations: ProtectedMutationCase[] = [
  {
    name: 'addOrganization (requires user_admin)',
    query: `
      mutation AddOrganization($input: AddOrganizationInput) {
        addOrganization(input: $input) { orgId }
      }
    `,
    operationName: 'AddOrganization',
    variables: () => ({
      input: { displayName: 'Auth Matrix Org', orgType: 'LOCAL_CLIMBING_ORGANIZATION' }
    }),
    wrongRoles: ['editor'],
    allowedRoles: ['user_admin']
  },
  {
    name: 'updateOrganization (requires user_admin)',
    query: `
      mutation UpdateOrganization($input: OrganizationEditableFieldsInput) {
        updateOrganization(input: $input) { orgId }
      }
    `,
    operationName: 'UpdateOrganization',
    variables: (userUuid) => ({ input: { orgId: userUuid } }),
    wrongRoles: ['editor'],
    allowedRoles: ['user_admin']
  },
  {
    name: 'deleteOrganization (requires user_admin)',
    query: `
      mutation DeleteOrganization($input: DeleteOrganizationInput) {
        deleteOrganization(input: $input) { orgId }
      }
    `,
    operationName: 'DeleteOrganization',
    variables: (userUuid) => ({ input: { orgId: userUuid } }),
    wrongRoles: ['editor'],
    allowedRoles: ['user_admin']
  },
  {
    name: 'setDestinationFlag (requires editor)',
    query: `
      mutation SetDestinationFlag($input: DestinationFlagInput) {
        setDestinationFlag(input: $input) { area_name }
      }
    `,
    operationName: 'SetDestinationFlag',
    variables: (userUuid) => ({ input: { id: userUuid, flag: true } }),
    wrongRoles: ['user_admin'],
    allowedRoles: ['editor']
  },
  {
    name: 'removeArea (requires editor)',
    query: `
      mutation RemoveArea($input: RemoveAreaInput) {
        removeArea(input: $input) { area_name }
      }
    `,
    operationName: 'RemoveArea',
    variables: (userUuid) => ({ input: { uuid: userUuid } }),
    wrongRoles: ['user_admin'],
    allowedRoles: ['editor']
  },
  {
    name: 'addArea (requires editor)',
    query: `
      mutation AddArea($input: AreaInput) {
        addArea(input: $input) { area_name }
      }
    `,
    operationName: 'AddArea',
    variables: () => ({ input: { name: 'Auth Matrix Area', countryCode: 'USA' } }),
    wrongRoles: ['user_admin'],
    allowedRoles: ['editor']
  },
  {
    name: 'updateArea (requires editor)',
    query: `
      mutation UpdateArea($input: AreEditableFieldsInput) {
        updateArea(input: $input) { area_name }
      }
    `,
    operationName: 'UpdateArea',
    variables: (userUuid) => ({ input: { uuid: userUuid, areaName: 'Renamed' } }),
    wrongRoles: ['user_admin'],
    allowedRoles: ['editor']
  },
  {
    name: 'updateClimb (requires editor)',
    query: `
      mutation UpdateClimb($input: SingleClimbInput!) {
        updateClimb(input: $input) { id }
      }
    `,
    operationName: 'UpdateClimb',
    variables: (userUuid) => ({ input: { id: userUuid } }),
    wrongRoles: ['user_admin'],
    allowedRoles: ['editor']
  },
  {
    name: 'updateClimbs (requires editor)',
    query: `
      mutation UpdateClimbs($input: UpdateClimbsInput) {
        updateClimbs(input: $input) { id }
      }
    `,
    operationName: 'UpdateClimbs',
    variables: (userUuid) => ({ input: { parentId: userUuid, changes: [] } }),
    wrongRoles: ['user_admin'],
    allowedRoles: ['editor']
  },
  {
    name: 'deleteClimbs (requires editor)',
    query: `
      mutation DeleteClimbs($input: DeleteManyClimbsInput) {
        deleteClimbs(input: $input)
      }
    `,
    operationName: 'DeleteClimbs',
    variables: (userUuid) => ({ input: { parentId: userUuid, idList: [] } }),
    wrongRoles: ['user_admin'],
    allowedRoles: ['editor']
  },
  {
    name: 'bulkImportAreas (requires editor)',
    query: `
      mutation BulkImportAreas($input: BulkImportInput) {
        bulkImportAreas(input: $input) { addedAreas { area_name } }
      }
    `,
    operationName: 'BulkImportAreas',
    variables: () => ({ input: { areas: [] } }),
    wrongRoles: ['user_admin'],
    allowedRoles: ['editor']
  },
  {
    name: 'updateAreasSortingOrder (requires editor)',
    query: `
      mutation UpdateAreasSortingOrder($input: [AreaSortingInput]) {
        updateAreasSortingOrder(input: $input)
      }
    `,
    operationName: 'UpdateAreasSortingOrder',
    variables: () => ({ input: [] }),
    wrongRoles: ['user_admin'],
    allowedRoles: ['editor']
  },
  {
    name: 'updateUser (requires owner + valid email)',
    query: `
      mutation UpdateUser($input: UserProfileInput) {
        updateUser(input: $input) { userUuid }
      }
    `,
    operationName: 'UpdateUser',
    variables: (userUuid) => ({
      input: { userUuid, username: 'authmatrixuser', email: 'auth-matrix@example.com' }
    }),
    wrongRoles: [],
    wrongUserUuid: 'other-user',
    allowedRoles: []
  },
  {
    name: 'updateUserProfile (requires owner + valid email)',
    query: `
      mutation UpdateUserProfile($input: UserProfileInput) {
        updateUserProfile(input: $input)
      }
    `,
    operationName: 'UpdateUserProfile',
    variables: (userUuid) => ({
      input: { userUuid, username: 'authmatrixuser', email: 'auth-matrix@example.com' }
    }),
    wrongRoles: [],
    wrongUserUuid: 'other-user',
    allowedRoles: []
  },
  {
    name: 'addEntityTag (requires media owner or user_admin)',
    query: `
      mutation AddEntityTag($input: MediaEntityTagInput) {
        addEntityTag(input: $input) { id }
      }
    `,
    operationName: 'AddEntityTag',
    variables: (userUuid) => ({
      input: { mediaId: MEDIA_ID, entityId: userUuid, entityType: 1 }
    }),
    wrongRoles: ['editor'],
    allowedRoles: ['user_admin'],
    ownershipTestMovedToFixPr: true
  },
  {
    name: 'removeEntityTag (requires media owner or user_admin)',
    query: `
      mutation RemoveEntityTag($input: EntityTagDeleteInput!) {
        removeEntityTag(input: $input)
      }
    `,
    operationName: 'RemoveEntityTag',
    variables: () => ({ input: { mediaId: MEDIA_ID, tagId: MEDIA_ID } }),
    wrongRoles: ['editor'],
    allowedRoles: ['user_admin'],
    ownershipTestMovedToFixPr: true
  },
  {
    name: 'addMediaObjects (requires owner)',
    query: `
      mutation AddMediaObjects($input: [NewMediaObjectInput]) {
        addMediaObjects(input: $input) { id }
      }
    `,
    operationName: 'AddMediaObjects',
    variables: (userUuid) => ({
      input: [{
        userUuid,
        width: 100,
        height: 100,
        format: 'jpeg',
        size: 1000,
        mediaUrl: `/u/${userUuid}/auth-matrix.jpg`
      }]
    }),
    wrongRoles: ['user_admin'],
    wrongUserUuid: 'other-user',
    allowedRoles: []
  },
  {
    name: 'deleteMediaObject (requires media owner or user_admin)',
    query: `
      mutation DeleteMediaObject($input: MediaDeleteInput!) {
        deleteMediaObject(input: $input)
      }
    `,
    operationName: 'DeleteMediaObject',
    variables: () => ({ input: { mediaId: MEDIA_ID } }),
    wrongRoles: ['editor'],
    allowedRoles: ['user_admin'],
    ownershipTestMovedToFixPr: true
  }
]

describe('GraphQL auth & permission matrix', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let userUuid: string
  let otherUserUuid: string

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    userUuid = muuidToString(muid.mode('relaxed').v4())
    otherUserUuid = muuidToString(muid.mode('relaxed').v4())
  })

  beforeEach(async () => {
    jest.restoreAllMocks()
    await inMemoryDB.clear()
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  const sendRawRequest = async ({
    query,
    operationName,
    variables,
    token
  }: {
    query: string
    operationName?: string
    variables?: Record<string, unknown>
    token?: string
  }): Promise<request.Response> => {
    let req = request(app).post('/')
    if (token != null) {
      req = req.set('Authorization', `Bearer ${token}`)
    }
    return await req.send({ query, operationName, variables })
  }

  const mockJwtFailure = (message: string): void => {
    const spy = jest.spyOn(jwt, 'verify')
    spy.mockImplementation((() => {
      throw new Error(message)
    }) as any)
  }

  it('allows public queries without a token', async () => {
    const res = await sendRawRequest({ query: PUBLIC_QUERY })
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.areas).toEqual([])
  })

  it('does not return 500 for a public query with an expired token', async () => {
    mockJwtFailure('jwt expired')
    const res = await sendRawRequest({ query: PUBLIC_QUERY, token: 'expired-token' })
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.areas).toEqual([])
  })

  it('returns 401 for a protected mutation with an expired token (issue #144)', async () => {
    mockJwtFailure('jwt expired')
    const testCase = protectedMutations.find(c => c.name.startsWith('addArea'))
    if (testCase == null) throw new Error('addArea test case missing')

    const res = await sendRawRequest({
      query: testCase.query,
      operationName: testCase.operationName,
      variables: testCase.variables(userUuid, otherUserUuid),
      token: 'expired-token'
    })

    expect(res.statusCode).toBe(401)
    expect(res.body.errors[0].message).toBe('Not Authorised!')
    expect(res.body.errors[0].extensions.code).toBe('FORBIDDEN')
  })

  it('returns 401 for a protected mutation with a malformed token', async () => {
    mockJwtFailure('invalid token')
    const testCase = protectedMutations.find(c => c.name.startsWith('addArea'))
    if (testCase == null) throw new Error('addArea test case missing')

    const res = await sendRawRequest({
      query: testCase.query,
      operationName: testCase.operationName,
      variables: testCase.variables(userUuid, otherUserUuid),
      token: 'not-a-valid-jwt'
    })

    expect(res.statusCode).toBe(401)
    expect(res.body.errors[0].message).toBe('Not Authorised!')
    expect(res.body.errors[0].extensions.code).toBe('FORBIDDEN')
  })

  describe.each(protectedMutations)('$name', (testCase) => {
    it('returns 401 for an anonymous caller', async () => {
      const res = await sendRawRequest({
        query: testCase.query,
        operationName: testCase.operationName,
        variables: testCase.variables(userUuid, otherUserUuid)
      })

      expect(res.statusCode).toBe(401)
      expect(res.body.errors[0].message).toBe('Not Authorised!')
      expect(res.body.errors[0].extensions.code).toBe('FORBIDDEN')
    })

    const wrongRoleTest = async (): Promise<void> => {
      const callerUuid = testCase.wrongUserUuid != null ? otherUserUuid : userUuid
      const res = await queryAPI({
        app,
        query: testCase.query,
        operationName: testCase.operationName,
        variables: testCase.variables(userUuid, otherUserUuid),
        userUuid: callerUuid,
        roles: testCase.wrongRoles
      })

      expect(res.statusCode).toBe(401)
      expect(res.body.errors[0].message).toBe('Not Authorised!')
      expect(res.body.errors[0].extensions.code).toBe('FORBIDDEN')
    }

    if (testCase.ownershipTestMovedToFixPr !== true) {
      it('returns 401 for an authenticated caller without the required role/ownership', wrongRoleTest)
    }

    it('passes the permission check with the required role/ownership', async () => {
      const res = await queryAPI({
        app,
        query: testCase.query,
        operationName: testCase.operationName,
        variables: testCase.variables(userUuid, otherUserUuid),
        userUuid,
        roles: testCase.allowedRoles
      })

      expect(res.statusCode).not.toBe(401)
      expect(res.body.errors?.[0]?.message).not.toBe('Not Authorised!')
    })
  })
})
