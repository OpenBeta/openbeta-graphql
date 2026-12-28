# Agent guide — openbeta-graphql

This repository is the OpenBeta GraphQL API (Apollo Server, Mongoose/MongoDB, TypeScript ESM). Read [`documentation/testing.md`](./documentation/testing.md) before adding or editing tests.

## Project basics

- Stack: Node 22.x, TypeScript ESM, Apollo GraphQL, Mongoose/MongoDB, Jest + ts-jest.
- Package manager: Yarn 1.x. Base branch for PRs: `develop`.
- Lint command: `yarn lint` (`ts-standard`). Avoid unrelated formatting/style edits.
- Run tests with `yarn test` (`NODE_OPTIONS="--experimental-vm-modules" jest --runInBand`).
- Use `.js` extensions on relative imports (ESM requirement).

## Rules for documentation

- [`documentation/api.md`](./documentation/api.md) is the **canonical consumer-facing API guide** for this repository. Update it whenever a change affects:
  - GraphQL fields, types, queries, mutations, resolvers, or schema descriptions
  - identifiers or hierarchy fields (`id` vs `uuid`, `metadata.area_id`, `ancestors`, `pathTokens`, `bulkAreas`)
  - authentication/permissions, pagination, limits, or error behavior
  - data export/download workflows or dataset locations
- Keep the relevant `src/graphql/schema/*.gql` descriptions in sync with `documentation/api.md`. Schema descriptions are exposed through GraphQL introspection and playgrounds.
- Link to `documentation/api.md` from `README.md` and other docs rather than duplicating API details.
- Keep API reference documentation in this repository; the separate `OpenBeta/docs.openbeta.io` repository is not the source of truth for current API behavior.

## Rules for test work

- Keep test-only PRs scoped and grouped by site/domain; do not open one PR per file and do not mix production behaviour changes.
- Tests must be deterministic and offline: no real Auth0 tokens, Typesense, GCS, or staging/production services. Use `queryAPI` from `src/utils/testUtils.ts` to mock JWT claims/roles.
- DB-backed tests use `mongodb-memory-server` via `setUpServer`/`inMemoryDB`; stop the server and close/clear the DB properly (`server.stop()`, `inMemoryDB.close()`, `inMemoryDB.clear()`).
- **Port 4000 must be free** for server-based suites; stop local API servers before running tests.
- Check relevant GitHub issues first. Do not add unskipped failing tests for unfixed bugs. For a confirmed bug with an open issue, a new test may be committed as `it.skip`/`test.skip` with an explicit reason and issue link (CI stays green; the fix PR removes `.skip` so it becomes the regression test). If no issue exists yet, document the bug and add the skipped test once the issue is filed; put fixes + regression tests in a separate PR.
- Verify new suites are actually discovered with `yarn test --listTests` (current config matches `**/__tests__/*.ts`; files outside `__tests__` are not currently picked up).
- Do not require secrets or editing `.env` for CI; compat with the Node version in `package.json` (22.x).
- Run focused tests, then relevant/full `yarn test` and `yarn lint` before finishing. Keep coverage from decreasing.

See `documentation/testing.md` for test categories, lifecycle patterns, fixtures, coverage notes, CI behavior, known baseline notes and current gaps.
