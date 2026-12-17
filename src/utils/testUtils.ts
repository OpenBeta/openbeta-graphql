import jwt from 'jsonwebtoken'
import { jest } from '@jest/globals'
import request from 'supertest'
import { ApolloServer } from '@apollo/server'
import express from 'express'

import type { InMemoryDB } from './inMemoryDB.js'
import inMemoryDB from './inMemoryDB.js'
import { createServer } from '../server.js'
import MutableMediaDataSource from '../model/MutableMediaDataSource.js'
import { MediaMetadata, MediaMetadataProbe } from '../model/MediaMetadataProbe.js'

const PORT = 4000

export interface QueryAPIProps {
  query?: string
  operationName?: string
  variables?: any
  userUuid?: string
  roles?: string[]
  port?: number
  endpoint?: string
  app?: express.Application
  body?: any
}

/*
 * Helper function for querying the locally-served API. It mocks JWT verification
 * so we can pretend to have an role we want when calling the API.
 */
export const queryAPI = async ({
  query,
  operationName,
  variables,
  userUuid = '',
  roles = [],
  app,
  endpoint = '/',
  port = PORT
}: QueryAPIProps): Promise<request.Response> => {
  // Avoid needing to pass in actual signed tokens.
  const jwtSpy = jest.spyOn(jwt, 'verify')
  jwtSpy.mockImplementation(() => {
    return {
      // Roles defined at https://manage.auth0.com/dashboard/us/dev-fmjy7n5n/roles
      'https://tacos.openbeta.io/roles': roles,
      'https://tacos.openbeta.io/uuid': userUuid
    }
  })

  const queryObj = { query, operationName, variables }
  let req = request(app ?? `http://localhost:${port}`)
    .post(endpoint)
    .send(queryObj)

  if (userUuid != null) {
    req = req.set('Authorization', 'Bearer placeholder-jwt-see-SpyOn')
  }

  return await req
}

export interface SetUpServerReturnType {
  server: ApolloServer
  app: express.Application
  inMemoryDB: InMemoryDB
}

export const FAKE_MEDIA_METADATA: MediaMetadata = {
  width: 800,
  height: 600,
  format: 'jpeg',
  size: 12345
}

/*
 * Media metadata probe that returns FAKE_MEDIA_METADATA without contacting the media server.
 */
export const fakeMediaMetadataProbe: MediaMetadataProbe = {
  probe: async () => FAKE_MEDIA_METADATA
}

/*
 * Starts Apollo server and has Mongo inMemory replset connect to it.
 * Uploaded media metadata is faked so tests stay offline.
*/
export const setUpServer = async (): Promise<SetUpServerReturnType> => {
  await inMemoryDB.connect()

  const { app, server } = await createServer()
  MutableMediaDataSource.getInstance().metadataProbe = fakeMediaMetadataProbe
  return { app, server, inMemoryDB }
}

export const isFulfilled = <T>(
  p: PromiseSettledResult<T>
): p is PromiseFulfilledResult<T> => p.status === 'fulfilled'
export const isRejected = <T>(
  p: PromiseSettledResult<T>
): p is PromiseRejectedResult => p.status === 'rejected'
