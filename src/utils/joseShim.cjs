// jest-runtime (Jest 29) cannot require() ESM-only jose v6 from CJS jwks-rsa,
// even though Node 22.12+ supports require(esm) natively.
// This adapter implements the only jose APIs jwks-rsa uses, via Node crypto.
const { createPublicKey } = require('node:crypto')

const importJWK = async (jwk) => createPublicKey({ key: jwk, format: 'jwk' })

const exportSPKI = async (key) => key.export({ type: 'spki', format: 'pem' })

module.exports = { importJWK, exportSPKI }
