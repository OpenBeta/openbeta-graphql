import { ApolloServer } from '@apollo/server'
import express from 'express'
import request from 'supertest'
import muuid from 'uuid-mongodb'

import { InMemoryDB } from '../utils/inMemoryDB.js'
import { muuidToString } from '../utils/helpers.js'
import { queryAPI, setUpServer } from '../utils/testUtils.js'
import MutableAreaDataSource from '../model/MutableAreaDataSource.js'
import { AreaType } from '../db/AreaTypes.js'

const AREA_QUERY = `
  query AreaIndigenousNames($uuid: ID) {
    area(uuid: $uuid) {
      uuid
      areaName
      content {
        description
        areaLocation
        indigenousNames {
          name
          language
          nation
          source
        }
      }
    }
  }
`

const UPDATE_AREA = `
  mutation UpdateArea($input: AreEditableFieldsInput) {
    updateArea(input: $input) {
      uuid
      areaName
      content {
        description
        areaLocation
        indigenousNames {
          name
          language
          nation
          source
        }
      }
    }
  }
`

describe('Indigenous area names', () => {
  let server: ApolloServer
  let app: express.Application
  let inMemoryDB: InMemoryDB
  let user: muuid.MUUID
  let userUuid: string
  let areas: MutableAreaDataSource
  let usa: AreaType
  let area: AreaType
  let areaUuid: string

  beforeAll(async () => {
    ({ server, app, inMemoryDB } = await setUpServer())
    user = muuid.mode('relaxed').v4()
    userUuid = muuidToString(user)
  })

  beforeEach(async () => {
    await inMemoryDB.clear()
    areas = MutableAreaDataSource.getInstance()
    usa = await areas.addCountry('usa')
    area = await areas.addArea(user, 'Squamish', usa.metadata.area_id)
    areaUuid = muuidToString(area.metadata.area_id)
  })

  afterAll(async () => {
    await server?.stop()
    await inMemoryDB?.close()
  })

  const updateArea = async (input: Record<string, unknown>, roles: string[] = ['editor'], uuid: string = userUuid): Promise<any> => {
    return await queryAPI({
      app,
      query: UPDATE_AREA,
      operationName: 'UpdateArea',
      variables: { input: { uuid: areaUuid, ...input } },
      userUuid: uuid,
      roles
    })
  }

  const getArea = async (uuid: string = areaUuid): Promise<any> => {
    const res = await queryAPI({
      app,
      query: AREA_QUERY,
      operationName: 'AreaIndigenousNames',
      variables: { uuid }
    })
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    return res.body.data.area
  }

  it('returns an empty list for existing areas without indigenous names', async () => {
    const data = await getArea()
    expect(data.content.indigenousNames).toEqual([])
  })

  it('stores and returns multiple names while preserving exact Unicode orthography', async () => {
    const names = [
      { name: 'Sḵwx̱wú7mesh', language: 'Sḵwx̱wú7mesh sníchim', nation: 'Squamish Nation', source: 'https://example.org/squamish' },
      { name: "Wy'east", nation: 'Multnomah' },
      { name: 'Mato Tipila', language: 'Lakota' }
    ]

    const res = await updateArea({ indigenousNames: names })
    expect(res.statusCode).toBe(200)
    expect(res.body.errors).toBeUndefined()
    expect(res.body.data.updateArea.content.indigenousNames).toEqual([
      { name: 'Sḵwx̱wú7mesh', language: 'Sḵwx̱wú7mesh sníchim', nation: 'Squamish Nation', source: 'https://example.org/squamish' },
      { name: "Wy'east", language: null, nation: 'Multnomah', source: null },
      { name: 'Mato Tipila', language: 'Lakota', nation: null, source: null }
    ])

    const data = await getArea()
    expect(data.areaName).toBe('Squamish')
    expect(data.content.indigenousNames).toEqual([
      { name: 'Sḵwx̱wú7mesh', language: 'Sḵwx̱wú7mesh sníchim', nation: 'Squamish Nation', source: 'https://example.org/squamish' },
      { name: "Wy'east", language: null, nation: 'Multnomah', source: null },
      { name: 'Mato Tipila', language: 'Lakota', nation: null, source: null }
    ])
  })

  it('replaces the whole list, preserves names when omitted, and clears with an empty list', async () => {
    await updateArea({
      indigenousNames: [
        { name: 'First Name', language: 'Language One' },
        { name: 'Second Name' }
      ]
    })

    const replaced = await updateArea({
      indigenousNames: [{ name: 'Third Name', nation: 'Nation Three' }]
    })
    expect(replaced.body.data.updateArea.content.indigenousNames).toEqual([
      { name: 'Third Name', language: null, nation: 'Nation Three', source: null }
    ])

    const descriptionOnly = await updateArea({ description: 'Updated description' })
    expect(descriptionOnly.body.data.updateArea.content.description).toBe('Updated description')
    expect(descriptionOnly.body.data.updateArea.content.indigenousNames).toEqual([
      { name: 'Third Name', language: null, nation: 'Nation Three', source: null }
    ])

    const cleared = await updateArea({ indigenousNames: [] })
    expect(cleared.body.data.updateArea.content.indigenousNames).toEqual([])
    expect((await getArea()).content.indigenousNames).toEqual([])
  })

  it('trims names and drops blank optional fields', async () => {
    const res = await updateArea({
      indigenousNames: [{
        name: '  Trimmed Name  ',
        language: '   ',
        nation: ' Nation ',
        source: ''
      }]
    })
    expect(res.body.data.updateArea.content.indigenousNames).toEqual([
      { name: 'Trimmed Name', language: null, nation: 'Nation', source: null }
    ])
  })

  it('rejects blank, overly long, and too many names with BAD_USER_INPUT', async () => {
    const blank = await updateArea({ indigenousNames: [{ name: '   ' }] })
    expect(blank.statusCode).toBe(200)
    expect(blank.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')

    const tooLong = await updateArea({ indigenousNames: [{ name: 'a'.repeat(201) }] })
    expect(tooLong.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')

    const tooMany = await updateArea({
      indigenousNames: Array.from({ length: 21 }, (_, i) => ({ name: `Name ${i}` }))
    })
    expect(tooMany.body.errors[0].extensions.code).toBe('BAD_USER_INPUT')
  })

  it('requires the editor role to update indigenous names', async () => {
    const nonEditor = await updateArea({ indigenousNames: [{ name: 'Name' }] }, ['user_admin'])
    expect(nonEditor.statusCode).toBe(401)
    expect(nonEditor.body.errors[0].extensions.code).toBe('FORBIDDEN')

    const anonymous = await request(app).post('/').send({
      query: UPDATE_AREA,
      operationName: 'UpdateArea',
      variables: { input: { uuid: areaUuid, indigenousNames: [{ name: 'Name' }] } }
    })
    expect(anonymous.statusCode).toBe(401)
    expect(anonymous.body.errors[0].extensions.code).toBe('FORBIDDEN')
  })

  it('does not change canonical areaName, pathTokens, or UUID', async () => {
    const before = await getArea()
    await updateArea({ indigenousNames: [{ name: 'Sḵwx̱wú7mesh' }] })
    const after = await getArea()
    expect(after.areaName).toBe(before.areaName)
    expect(after.uuid).toBe(before.uuid)
    const modelArea = await areas.findOneAreaByUUID(area.metadata.area_id)
    expect(modelArea.pathTokens).toEqual(['United States of America', 'Squamish'])
    expect(modelArea.area_name).toBe('Squamish')
  })
})
