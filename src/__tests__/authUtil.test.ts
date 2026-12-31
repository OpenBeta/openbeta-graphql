import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { generateKeyPairSync } from 'node:crypto'
import jwt from 'jsonwebtoken'

const KID = 'test-auth-key'
const CLAIMS = {
  'https://tacos.openbeta.io/roles': ['editor'],
  'https://tacos.openbeta.io/uuid': 'test-user-uuid'
}

describe('verifyJWT', () => {
  let server: Server
  let verifyJWT: (token: string) => Promise<any>
  let privateKey: string
  let publicKey: string
  let previousDomain: string | undefined
  let previousKid: string | undefined

  beforeAll(async () => {
    const keyPair = generateKeyPairSync('rsa', { modulusLength: 2048 })
    privateKey = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    publicKey = keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const jwk = {
      ...keyPair.publicKey.export({ format: 'jwk' }),
      kid: KID,
      use: 'sig',
      alg: 'RS256'
    }

    server = createServer((req, res) => {
      if (req.url === '/.well-known/jwks.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ keys: [jwk] }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo

    previousDomain = process.env.AUTH0_DOMAIN
    previousKid = process.env.AUTH0_KID
    process.env.AUTH0_DOMAIN = `http://127.0.0.1:${port}`
    process.env.AUTH0_KID = KID

    ;({ verifyJWT } = await import('../auth/util.js'))
  })

  afterAll(async () => {
    if (previousDomain === undefined) delete process.env.AUTH0_DOMAIN
    else process.env.AUTH0_DOMAIN = previousDomain
    if (previousKid === undefined) delete process.env.AUTH0_KID
    else process.env.AUTH0_KID = previousKid

    await new Promise<void>((resolve, reject) => {
      server.close(err => err != null ? reject(err) : resolve())
    })
  })

  it('verifies an RS256 token signed with the JWKS key', async () => {
    const token = jwt.sign(CLAIMS, privateKey, {
      algorithm: 'RS256',
      keyid: KID,
      expiresIn: '5m'
    })

    await expect(verifyJWT(token)).resolves.toMatchObject(CLAIMS)
  })

  it('rejects an HS256 token signed with the public key', async () => {
    const token = jwt.sign(CLAIMS, publicKey, {
      algorithm: 'HS256',
      keyid: KID
    })

    await expect(verifyJWT(token)).rejects.toThrow()
  })

  it('rejects a token with an invalid signature', async () => {
    const token = jwt.sign(CLAIMS, privateKey, {
      algorithm: 'RS256',
      keyid: KID,
      expiresIn: '5m'
    })
    const [header, payload, signature] = token.split('.')
    const tamperedSignature = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`
    const tampered = `${header}.${payload}.${tamperedSignature}`

    await expect(verifyJWT(tampered)).rejects.toThrow()
  })
})
