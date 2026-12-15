import fs from 'fs'
import { geometry } from '@turf/helpers'

import transformClimbRecord from '../ClimbTransformer.js'

const fixturePath = new URL('./climb-data.json', import.meta.url)
const climbData = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as any[]

describe('ClimbTransformer', () => {
  it('transforms an imported climb record into a ClimbType document', () => {
    const row = climbData[0]
    const transformed = transformClimbRecord(row)

    expect(transformed.name).toBe(row.route_name)
    expect(transformed.yds).toBe(row.grade.YDS)
    expect(transformed.grades?.yds).toBe(row.grade.YDS)
    expect(transformed.grades?.french).toBe(row.grade.French)
    expect(transformed.type.sport).toBe(true)
    expect(transformed.fa).toBe(row.fa)
    expect(transformed.metadata.mp_id).toBe(row.metadata.mp_route_id)
    expect(transformed.metadata.mp_crag_id).toBe(row.metadata.mp_sector_id)
    expect(transformed.metadata.left_right_index).toBe(row.metadata.left_right_seq)
    expect(transformed.metadata.lnglat).toEqual(geometry('Point', row.metadata.parent_lnglat))
    expect(transformed.content?.description).toBe(row.description.join('\n\n'))
    expect(transformed.content?.location).toBe(row.location.join('\n\n'))
    expect(transformed.content?.protection).toBe(row.protection.join('\n\n'))
    expect(transformed._id.toUUID().toString()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
  })

  it('produces deterministic UUIDs for the same route id', () => {
    const row = climbData[0]
    const first = transformClimbRecord(row)
    const second = transformClimbRecord(row)
    expect(first._id.toUUID().toString()).toBe(second._id.toUUID().toString())
  })

  it('handles missing mp_route_id using sector id + sequence', () => {
    const row = {
      ...climbData[0],
      metadata: {
        ...climbData[0].metadata,
        mp_route_id: '',
        mp_sector_id: '999',
        left_right_seq: '3'
      }
    }
    const transformed = transformClimbRecord(row)
    expect(transformed.metadata.mp_id).toBe('')
    expect(transformed.metadata.mp_crag_id).toBe('999')
    expect(transformed._id.toUUID().toString()).toBeTruthy()
  })

  it('joins array fields and defaults non-array descriptions to empty strings', () => {
    const row = {
      ...climbData[0],
      description: 'plain description',
      location: null,
      protection: undefined
    }
    const transformed = transformClimbRecord(row)
    expect(transformed.content?.description).toBe('')
    expect(transformed.content?.location).toBe('')
    expect(transformed.content?.protection).toBe('')
  })
})
