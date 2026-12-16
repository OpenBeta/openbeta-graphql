# Testing

This guide explains how tests are organised and how to run, write, and extend them in `openbeta-graphql`. It is intended for contributors and coding agents.

## Quick start

Requirements:

- Node.js 22.x (`package.json` engines: `>=22.0.0 <23`; see `.nvmrc`)
- Yarn 1.x
- Internet access on first test run if `mongodb-memory-server` needs to download its mongod binary

```bash
yarn install --immutable

# run all tests (uses the test script flags)
yarn test

# list suites Jest will actually run
yarn test --listTests

# run one suite
yarn test src/__tests__/gradeUtils.ts

# run tests matching a name
yarn test src/__tests__/ticks.ts -t "creates and updates a tick"

# lint (same command CI runs)
yarn lint

# coverage (see coverage note below)
yarn test --ci --coverage --coverageProvider=v8
```

The `test` script runs Jest in band with ESM support:

```text
NODE_OPTIONS="--experimental-vm-modules" jest --runInBand
```

## Test categories

Read [`layers.md`](./layers.md) for the GraphQL → data source → Mongo layering used by this repo.

### 1. GraphQL API / end-to-end tests

Location: `src/__tests__/*.ts`

These start the real Apollo/Express stack against an in-memory Mongo replica set and post GraphQL queries/mutations over HTTP using `queryAPI` and `setUpServer` from `src/utils/testUtils.ts`.

Examples: `areas.ts`, `bulkImport.test.ts`, `history.ts`, `media.e2e.ts`, `organizations.ts`, `ticks.ts`, `user.e2e.ts`.

Use these when you need to verify schema wiring, resolver behaviour, permissions, validation, or serialization end to end.

Typical lifecycle:

```ts
import { queryAPI, setUpServer } from '../utils/testUtils.js'

beforeAll(async () => {
  ({ server, app, inMemoryDB } = await setUpServer())
})

beforeEach(async () => {
  await inMemoryDB.clear()
})

afterAll(async () => {
  await server.stop()
  await inMemoryDB.close()
})
```

`queryAPI` mocks `jwt.verify` so tests can simulate an authenticated caller without real tokens:

- `userUuid`: user UUID string
- `roles`: array of roles (for example `['editor']`, `['user_admin']`, `['user_admin', 'editor']`)
- omitted/empty `roles`: anonymous or unprivileged caller

Always stop the Apollo server and close the in-memory DB in `afterAll`, even when tests fail, so Mongo processes and the HTTP server do not leak.

### 2. Data source / model integration tests

Location: `src/model/__tests__/*.ts`

These call data sources directly (for example `MutableAreaDataSource`, `MutableClimbDataSource`, `MutableMediaDataSource`, `TickDataSource`, `UserDataSource`) against the same in-memory Mongo replica set. They bypass GraphQL and are useful for query logic, transactions, validation, history and data-integrity edge cases.

They still need `inMemoryDB.connect()`/cleanup. The old note in this document claiming they require a local MongoDB instance is obsolete: the suite uses `mongodb-memory-server` replsets so Mongo transactions work.

### 3. Pure unit tests

Examples: `GradeUtils`, `db/import/usa/__tests__/Tree.test.ts`, `db/import/usa/__tests__/Utils.test.ts`, `db/utils/__tests__/Aggregate.test.ts`.

Use these for pure transformations, parsing, grade conversion, tree utilities and aggregation helpers. They should be fast and require no database or network.

## Test environment and setup

### In-memory MongoDB and port 4000

- `src/utils/inMemoryDB.ts` starts a `MongoMemoryReplSet` (`mongodb-memory-server`) and connects Mongoose.
- `src/utils/testUtils.ts` `setUpServer()` calls `createServer()`, which listens on **port 4000**.
- **Stop any local API server on port 4000 before running suites that call `setUpServer()`** (for example a local `yarn serve`/`yarn serve-dev` process). Otherwise `beforeAll` can fail/time out with `EADDRINUSE` and leave Mongo instances behind.
- Jest runs with `--runInBand`; the full suite can take several minutes because each database-backed suite starts a replset. Set a generous timeout when debugging (`testTimeout` is 2 minutes in `jest.config.cjs`).

### ESM imports and mocks

- This project uses ESM TypeScript via `ts-jest`. Relative imports in source and tests require the `.js` extension (e.g. `import { getUser } from '../model/UserDataSource.js'`).
- Use `jest`/`jest.spyOn` imported from `@jest/globals` when needed in ESM tests (see `src/__tests__/areas.ts` for examples).
- Do not require real Auth0 tokens, Typesense, GCS, or production/staging services. Mock external clients or use the `queryAPI` JWT spy.
- Do not depend on local `.env` secrets; CI uses the repository's test configuration plus a local Mongo service.

### Test discovery (current behavior)

`jest.config.cjs` currently uses:

```js
testMatch: ['<rootDir>/**/__tests__/*.ts']
```

Consequences to keep in mind:

- Tests must live directly inside a `__tests__` directory and end in `.ts` to be picked up.
- Existing files `src/db/export/json/area.resolver.test.ts` and `src/db/export/json/async-file.processor.test.ts` are currently **not matched**; test discovery coverage is a known gap being addressed separately.
- Prefer placing new tests in the nearest `__tests__` directory and verify with `yarn test --listTests` that your suite is actually discovered.
- Put shared fixtures/helpers outside test names or in clearly named helper files so they do not become empty/todo suites.

## Fixtures and test data

- `src/__tests__/import-example.json` and `src/db/import/usa/__tests__/` contain existing import fixtures.
- Build minimal fixtures in the test file for new cases; keep shared fixtures small and deterministic.
- Use `muuid.mode('relaxed').v4()` and `muuidToString()` when working with Mongo UUID fields (see `src/__tests__/areas.ts`).
- Do not depend on wall-clock time or randomness unless controlled/faked in the test.

## Writing good tests

- Test behavior and invariants, not implementation details. For GraphQL changes assert response data/errors and status codes; for data sources assert persisted state and side effects (history/changelog, cascades, rollbacks).
- Cover negative paths: validation failures, not-found IDs, duplicate values, wrong roles/owners, transaction rollback, malformed input.
- For bug fixes, add a regression test that fails before the fix and passes after it.
- For **test-only PRs**, do not add unskipped failing tests for unfixed bugs. A confirmed bug with an open issue may be documented as `it.skip`/`test.skip` with an explicit reason and issue link (CI stays green; the fix PR removes `.skip` so it becomes the regression test). If no issue exists yet, document the bug and add the skipped test once the issue is filed; put the fix plus regression test in a separate PR.
- Check GitHub issues in `OpenBeta/openbeta-graphql` and linked `OpenBeta/open-tacos` issues before writing tests for a reported bug. Do not encode known-buggy behavior as desired behavior just to get a green suite.

## Coverage

- Coverage is a guide, not a substitute for behavior assertions.
- Run with `--coverageProvider=v8` if default coverage instrumentation fails on legacy JSON import assertions (`assert { type: 'json' }`). Test tooling/coverage configuration is being improved separately; check `jest.config.cjs` and CI for the current setup.
- Do not lower coverage in files you touch; add tests for new branches and error paths.
- High-value coverage areas: auth middleware and GraphQL Shield permissions, untested GraphQL mutations/resolvers and scalars, importers/exporters/jobs, data-source edge cases, schema/index constraints, and import/export rollups.
- Avoid chasing 100% on generated types or thin wiring; prioritize logic with data-integrity/security risk.

## CI and pull requests

- `.github/workflows/nodejs.yml` runs on pushes to `develop` and on pull requests.
- The `test` job starts MongoDB 5 with replica set `rs0`, installs dependencies with `yarn install --immutable`, runs `yarn lint`, sets up the test user, runs `yarn test --ci`, and checks `yarn build-release --noEmit`.
- Node version comes from `.nvmrc` (currently Node 22.x; `package.json` engines require `>=22.0.0 <23`).
- Fork PRs may require maintainer approval before workflow checks run; secrets are not available to fork PRs, so tests must not require secrets.
- Keep test-only PRs grouped by domain/section rather than one PR per file. Do not mix production refactors into test-only PRs.
- PR description should include areas covered, commands run, issues checked/linked, coverage impact, any skipped tests with their issue links/reasons, and any discovered bugs left for separate fix PRs.

## Known baseline notes

- `src/model/__tests__/AreaDataSource.test.ts` has reported pre-existing image-byte-summing failures on unmodified `develop` (noted in the CodeRabbit config PR #491). Verify whether a failure is pre-existing before treating it as a regression, and fix it separately rather than suppressing it.
- Test discovery and coverage tooling are being expanded; existing test files with older naming conventions may remain until the test-infra PR lands.

## Current gaps (where new tests are useful)

- GraphQL auth/permission matrix for every mutation, including expired/malformed/missing JWTs (see issue #144 and auth files under `src/auth/**`).
- Missing resolver/mutation tests: climb mutations, area mutations, user/media/tag/tick operations, common scalars, history queries.
- Importers, exporters, jobs and migrations (`src/db/import/**`, `src/db/export/**`, `src/db/utils/jobs/**`) with fixture data.
- Data-source edge cases and schema/index constraints (`src/model/**`, `src/db/*Schema.ts`).
- Utilities such as `src/utils/CircuitBreaker.ts`, `ErrorMonitor.ts`, and sanitization helpers.
- Performance/load work (issues #466, #316) belongs in a separate benchmark/soak harness rather than unit coverage.
