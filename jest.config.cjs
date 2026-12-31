module.exports = {
  testTimeout: 2 * 60 * 1000,
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
    '^jose$': '<rootDir>/src/utils/joseShim.cjs'
  },
  extensionsToTreatAsEsm: ['.ts'],
  transform: {
    '^.+\\.(mt|t|cj|j)s$': [
      'ts-jest',
      {
        useESM: true
      }
    ]
  },
  transformIgnorePatterns: [
    '/node_modules/',
    '/src/utils/joseShim\\.cjs$'
  ],
  testEnvironment: 'node',
  testMatch: [
    '<rootDir>/**/__tests__/*.ts'
  ]
}
