import { Kind } from 'graphql'
import muid from 'uuid-mongodb'

import dateScalar from '../DateScalar.js'
import MuuidScalar from '../MuuidScalar.js'
import { muuidToString } from '../../../utils/helpers.js'

describe('Date scalar', () => {
  it('serializes Date to epoch milliseconds', () => {
    expect(dateScalar.serialize(new Date(1700000000000))).toBe(1700000000000)
  })

  it('parses numeric values into Date', () => {
    const parsed = dateScalar.parseValue(1700000000000) as Date
    expect(parsed).toBeInstanceOf(Date)
    expect(parsed.getTime()).toBe(1700000000000)
  })

  it('parses integer AST literals into Date', () => {
    const parsed = dateScalar.parseLiteral({ kind: Kind.INT, value: '1700000000000' } as any, null as any)
    expect(parsed).toBeInstanceOf(Date)
    expect((parsed as Date).getTime()).toBe(1700000000000)
  })

  it('returns null for non-integer AST literals', () => {
    expect(dateScalar.parseLiteral({ kind: Kind.STRING, value: 'not-a-timestamp' } as any, null as any)).toBeNull()
  })
})

describe('MUUID scalar', () => {
  const value = muid.mode('relaxed').v4()
  const valueString = muuidToString(value)

  it('serializes MUUID to relaxed uuid string', () => {
    expect(MuuidScalar.serialize(value)).toBe(valueString)
  })

  it('parses uuid strings into MUUID', () => {
    const parsed = MuuidScalar.parseValue(valueString) as muid.MUUID
    expect(parsed.toUUID().toString()).toBe(valueString)
  })

  it('parses string AST literals into MUUID', () => {
    const parsed = MuuidScalar.parseLiteral({ kind: Kind.STRING, value: valueString } as any, null as any) as muid.MUUID
    expect(parsed.toUUID().toString()).toBe(valueString)
  })

  it('returns null for non-string AST literals', () => {
    expect(MuuidScalar.parseLiteral({ kind: Kind.INT, value: '123' } as any, null as any)).toBeNull()
  })

  it('throws for non-string values', () => {
    expect(() => MuuidScalar.parseValue(123 as any)).toThrow('expected a `string`')
  })
})
