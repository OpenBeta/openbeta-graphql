# OpenBeta GraphQL API guide

> **Canonical API documentation:** This file is the source of truth for consumer-facing API usage in this repository. Update it together with the relevant `src/graphql/schema/*.gql` descriptions whenever GraphQL fields, identifiers, hierarchy semantics, authentication, pagination/limits, or data export instructions change. See [Rules for documentation](../AGENTS.md#rules-for-documentation).

## Endpoints

- **Production GraphQL:** `https://api.openbeta.io/`
- **Staging GraphQL:** `https://stg-api.openbeta.io/`
- **Health check:** `GET /health`

Queries and mutations use `POST` with a JSON body (`query`, optional `operationName`, optional `variables`). The schema descriptions in [`src/graphql/schema`](../src/graphql/schema) are exposed through GraphQL introspection and can be explored with a GraphQL playground (for example <https://graphiql-online.com/>).

## Authentication

Most read queries are public. Mutations and protected operations require a bearer token:

```http
Authorization: Bearer <access-token>
```

The token is an Auth0 JWT validated against the configured JWKS endpoint; roles and user identity are read from claims. Missing or invalid tokens can still access public queries, but protected operations return a `FORBIDDEN` error (`Not Authorised!`, HTTP 401). For local development, `yarn serve-dev` enables local auth bypass; see the [README](../README.md).

## Identifiers: `id` vs `uuid`

Use UUIDs for public API references. The `id` field does not have the same meaning on every type.

| Type | Field | Meaning |
| --- | --- | --- |
| `Area` | `id` | Internal MongoDB ObjectId as a 24-character hex string. **Do not use this as the public area identifier**; it is not what `ancestors` contains. |
| `Area` | `uuid` | Stable public area UUID. Also returned as `metadata.area_id` and `metadata.areaId`. Use it with `area(uuid:)` and in `bulkAreas` paths. |
| `Climb` | `uuid` | Stable public climb UUID. Use it with `climb(uuid:)`. |
| `Climb` | `id` | Currently returns the same UUID as `uuid` (kept for backward compatibility). Prefer `uuid` for new integrations. |
| `Climb` | `metadata.climb_id` / `metadata.climbId` | Same climb UUID as `climb.uuid`. |

Example: when an area has `uuid: "d5c5b1f0-..."`, `metadata.area_id` and `metadata.areaId` return the same UUID, while `id` is a different MongoDB ObjectId.

## Area and climb hierarchy fields

### `Area.ancestors` and `Area.pathTokens`

`Area.ancestors` is an array of **area UUIDs** describing the hierarchy path from the root area to this area, **inclusive**:

- Order is **root first, this area last**.
- Values match `Area.uuid` / `metadata.area_id` — they are **not** `Area.id` values.
- `Area.pathTokens` contains the corresponding **area names** in the same root-to-this-area order and has the same length.
- Internally the path is stored as a comma-separated materialized path; GraphQL exposes it as an array.

Example for a crag `Yosemite Valley` nested under `USA` → `California`:

```json
{
  "uuid": "33333333-3333-4333-8333-333333333333",
  "ancestors": [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
    "33333333-3333-4333-8333-333333333333"
  ],
  "pathTokens": ["United States of America", "California", "Yosemite Valley"]
}
```

(The UUIDs above are illustrative; in real responses each value is the `uuid` of that area.)

### `Climb.ancestors` and `Climb.pathTokens`

For a climb, these fields describe the **parent area hierarchy** from the root area to the climb's immediate parent area, inclusive:

- `Climb.ancestors` is the root-first array of parent area UUIDs (matching `Area.uuid`).
- `Climb.pathTokens` is the matching root-first array of area names.
- The climb's own UUID is not included in these arrays; use `Climb.uuid` / `Climb.id` for the climb itself.

### `EntityTag.area` and `EntityTag.climb`

A photo's `entityTags` link to what is tagged. `area` is set for area tags (`type` 1) and `climb` for climb tags (`type` 0). The other one is `null`, and both are `null` if the tagged area or climb no longer exists.

Unlike `areaName`, `climbName` and `ancestors` on the tag itself, which are saved when the tag is created, these return the current data.

### `bulkAreas` paths

`bulkAreas(ancestors: [String!]!, limit: Int, offset: Int)` downloads a target area and its descendants for a hierarchy path (inclusive):

- `ancestors` is an array of area UUIDs from the root to the target area, root first, target area last. It must contain **at least 2 elements** (for example `[countryUuid, stateUuid]`); fewer than 2 returns `Must provide at least 2 ancestors.`
- The target area itself is included, along with all descendant areas whose hierarchy starts with that path.
- Default `limit` is 500 and maximum is 2000; use `limit` and `offset` for pagination.

```graphql
query AreasInState($ancestors: [String!]!, $limit: Int, $offset: Int) {
  bulkAreas(ancestors: $ancestors, limit: $limit, offset: $offset) {
    uuid
    area_name
    ancestors
    pathTokens
    climbs {
      uuid
      name
      ancestors
      pathTokens
    }
  }
}
```

Pass `[countryUuid, stateUuid]` as `ancestors` to retrieve the state and everything beneath it.

## Adding areas with coordinates

`addArea` accepts optional `lat` and `lng` (WGS 84). They must be sent together and be in range, otherwise the mutation returns a `BAD_USER_INPUT` error. Without them, the new area gets the coordinates of its parent.

## Updating an area's grade context

`updateArea` accepts an optional `gradeContext` to set the grading system used for climbing and bouldering in the area. Supported values are `ALSK`, `AU`, `BRZ`, `FIN`, `FR`, `HK`, `NWG`, `POL`, `SA`, `SWE`, `SX`, `UIAA`, `UK`, and `US`.

```graphql
mutation UpdateAreaGradeContext($input: AreEditableFieldsInput) {
  updateArea(input: $input) {
    uuid
    gradeContext
  }
}
```

Pass the area UUID and the new value: `{ "uuid": "<area-uuid>", "gradeContext": "FR" }`. The change is persisted and returned in the mutation response. When `gradeContext` is omitted or `null`, the existing value is left unchanged. An empty string or unsupported value returns a `BAD_USER_INPUT` error without modifying the area.

Every area must have a grade context, so the field cannot be cleared. Newly created child areas and climbs inherit the nearest area's context; updating an area does not rewrite the stored context of existing child areas or climbs.

## Deleting organizations

`deleteOrganization(input: DeleteOrganizationInput!)` soft-deletes an organization. It requires the `user_admin` role. Pass the organization UUID as `orgId`:

```graphql
mutation DeleteOrganization($input: DeleteOrganizationInput!) {
  deleteOrganization(input: $input) {
    orgId
    displayName
  }
}
```

On success the mutation returns the soft-deleted organization. The organization is hidden immediately from `organization`, `organizations`, and `Area.organizations`; MongoDB TTL cleanup removes the document later. Deleting an organization that does not exist (or was already deleted) returns `Organization delete error. Reason: Organization not found.` Deletions are recorded in the organization change history.

## Photo descriptions

`MediaWithTags.description: String` is a plain-text description written for the photo. Select it in any media query, for example:

```graphql
query PhotoDescription($id: ID!) {
  media(input: { id: $id }) {
    id
    mediaUrl
    description
  }
}
```

It is `null` when the photo has no description, including photos uploaded before descriptions were added. The server removes HTML tags and trims surrounding whitespace from descriptions when storing them. If nothing remains, no description is stored.

### Setting a description when adding a photo

`addMediaObjects(input: [NewMediaObjectInput])` accepts an optional `NewMediaObjectInput.description: String` for each uploaded photo. The caller must be the user identified by `userUuid`.

```graphql
mutation AddPhotoWithDescription($input: [NewMediaObjectInput]) {
  addMediaObjects(input: $input) {
    id
    description
  }
}
```

Variables:

```json
{
  "input": [
    {
      "userUuid": "a0ca9ebb-aa3b-4bb0-8ddd-7c8b2ed228a5",
      "mediaUrl": "/u/a0ca9ebb-aa3b-4bb0-8ddd-7c8b2ed228a5/smith-rock.jpg",
      "description": "View of Monkey Face from the trail"
    }
  ]
}
```

Set `mediaUrl` to the uploaded file's path, which must start with `/u/<userUuid>/`; the server reads the image metadata from that file.

### Editing or clearing a description

`updateMediaObject(input: MediaUpdateInput!): MediaWithTags!` adds, changes or clears the description of an existing photo and returns the media object.

| Input field | Type | Meaning |
| --- | --- | --- |
| `mediaId` | `ID!` | The photo's `MediaWithTags.id`. |
| `description` | `String` | Omit to keep the current description. Send `null` or an empty string to clear it. A value that is empty after removing HTML tags and trimming whitespace also clears it. |

Only the photo owner or a user with the `user_admin` role can call this mutation, the same permission rule as tagging and deleting photos.

Set or change a description:

```graphql
mutation SetPhotoDescription {
  updateMediaObject(input: {
    mediaId: "64b7f0c2a1b2c3d4e5f60718"
    description: "Monkey Face at sunset"
  }) {
    id
    description
  }
}
```

Clear a description:

```graphql
mutation ClearPhotoDescription {
  updateMediaObject(input: { mediaId: "64b7f0c2a1b2c3d4e5f60718", description: null }) {
    id
    description
  }
}
```

If the photo does not exist, an update with a `description` value returns a `BAD_USER_INPUT` error (`Media Id not found ...`).

Editing or clearing a description does not change the photo's stored `updatedAt`, so the media feed ordering is unaffected.

## Climb star ratings

Climb ratings are stored **per user per climb**: each authenticated user has at most one rating for a climb, independent of ticks/ascents. Updating a rating replaces the existing value; deleting or re-importing ticks does not remove ratings. Users can rate without ticking, and only their own rating can be removed.

Ratings use a **whole-star 1–4 scale** (matching Mountain Project's voting scale). Averages are rounded to the nearest `0.5` so clients can display up to 4 stars with half stars.

- `Climb.rating: ClimbRatingSummary` — aggregate summary for the climb, or `null` when no one has rated it.
- `Climb.myRating: Int` — the authenticated caller's own 1–4 rating, or `null` if unauthenticated or unrated.
- `Area.rating: ClimbRatingSummary` — aggregate summary across all climbs in the area's subtree, or `null` if none are rated.
- `ClimbRatingSummary` fields:
  - `count` — number of distinct users who rated the climb(s).
  - `average` — simple average of the 1–4 ratings, rounded to the nearest `0.5` for display (for example `3.5`).
  - `qualityIndex` — Bayesian-weighted ranking score `(sum + 5 * C) / (count + 5)`, where `C` is the global average rating across all stored ratings (fallback `2.5`, the midpoint of the 1–4 scale, when there are no ratings). Area summaries use the same formula over summed descendant ratings/counts.

Mutations require authentication:

```graphql
mutation RateClimb($climbId: ID!, $rating: Int!) {
  rateClimb(climbId: $climbId, rating: $rating) {
    average
    count
    qualityIndex
  }
}

mutation RemoveClimbRating($climbId: ID!) {
  removeClimbRating(climbId: $climbId) {
    average
    count
    qualityIndex
  }
}

mutation ImportClimbRatings($input: [ClimbRatingInput!]!) {
  importClimbRatings(input: $input)
}
```

- `rateClimb(climbId, rating, source = OB)` upserts the caller's rating. `rating` must be an integer from 1 to 4; `source` is `OB` (native OpenBeta rating) or `MP` (imported from Mountain Project `Your Stars`). Invalid input, missing climbs, and invalid climb IDs return `BAD_USER_INPUT`.
- `removeClimbRating(climbId)` removes only the caller's rating and returns the updated summary (or `null` when no ratings remain).
- `importClimbRatings(input)` upserts up to 500 ratings for the authenticated caller in one request (used by server-side importers). Each `ClimbRatingInput` has `climbId`, `rating` (integer 1–4), and optional `source` (defaults to `MP`). All entries are validated before any write; duplicate `climbId`s are deduplicated with the last entry winning; returns the number of unique ratings upserted.

Mountain Project import policy: map `Your Stars` whole-star values (1–4, the same scale as OpenBeta ratings) 1:1 to the importing user's single per-climb rating with `source: MP` (via `importClimbRatings`); ignore blank, zero (`0` = MP "bomb"), `-1` (unrated), or out-of-range values and do not erase an existing rating when MP has no stars. Do not mix MP `Avg Stars` into OpenBeta averages or quality index because the CSV does not include vote counts. Ratings are removed when their climb is deleted.

## Indigenous/traditional area names

Areas can carry one or more Indigenous or traditional names alongside the canonical `areaName`:

```graphql
type AreaContent {
  description: String
  areaLocation: String
  indigenousNames: [IndigenousName!]!
}

type IndigenousName {
  name: String!
  language: String
  nation: String
  source: String
}
```

- `indigenousNames` is a non-null list and returns `[]` when an area has no recorded names.
- Names are stored in `Area.content.indigenousNames` and preserve exact UTF-8 orthography (no slugification, case-folding, or diacritic stripping). `name` is trimmed/sanitized and must be non-empty; optional `language`, `nation`, and `source` fields are trimmed and omitted when blank.
- Limits: at most 20 entries; `name` ≤ 200 characters, `language`/`nation` ≤ 100, `source` ≤ 500. Invalid input returns `BAD_USER_INPUT`.
- Update through `updateArea` (`AreEditableFieldsInput.indigenousNames`, editor role required). The list uses whole-list replace semantics: omit the field to leave existing names unchanged; pass `[]` to clear the list.
- Indigenous names are metadata/display only: they do not change `areaName` uniqueness, `pathTokens`, `ancestors`, friendly URL slugs, or search/Typesense behavior (area synonyms are tracked separately in #188). Changes are recorded in area edit history.

Example update:

```graphql
mutation UpdateAreaNames($input: AreEditableFieldsInput) {
  updateArea(input: $input) {
    uuid
    content {
      indigenousNames { name language nation source }
    }
  }
}
```

## Updating user profiles

`updateUser` updates the profile of the signed-in user and returns it. The profile is created if it doesn't exist yet, which requires `email`. Fields that are left out or `null` keep their value. Users can only update their own profile.

`updateUserProfile` does the same but only returns a `Boolean`. It is deprecated in favor of `updateUser`.

## Hierarchy change history

Renaming an area updates `pathTokens` on that area and all of its descendant areas. Descendant `pathTokens` updates are derived from the rename and are not recorded as separate full-document change-history entries; the change set records the directly edited area. Descendant queries and exports still reflect the updated path names.

## Pagination and limits

- `areas(limit, offset)`: default `limit` is 50, maximum is 500.
- `bulkAreas(limit, offset)`: default `limit` is 500, maximum is 2000.
- Other list queries that accept `limit`/`offset` apply the same style of offset pagination; always pass `limit` and `offset` when fetching complete datasets.

## Example queries

### Area by UUID with ancestry

```graphql
query AreaByUuid($uuid: ID) {
  area(uuid: $uuid) {
    id
    uuid
    areaName
    ancestors
    pathTokens
    metadata {
      area_id
      areaId
    }
  }
}
```

### Climb by UUID with parent hierarchy

```graphql
query ClimbByUuid($uuid: ID) {
  climb(uuid: $uuid) {
    id
    uuid
    name
    ancestors
    pathTokens
    parent {
      uuid
      areaName
    }
  }
}
```

## Data downloads and exports

### Public Parquet dataset

The current public route dataset is published by [OpenBeta/parquet-exporter](https://github.com/OpenBeta/parquet-exporter):

- A GitHub Release is published weekly (Sundays at 00:00 UTC) with `openbeta-climbs.parquet`.
- The Parquet file contains one row per climb with grades, discipline flags, location hierarchy, coordinates, length, bolts, first ascent, safety, and description. See [`schema.sql`](https://github.com/OpenBeta/parquet-exporter/blob/main/schema.sql).
- The exporter includes `parquet2json.py` for converting the file to JSON/GeoJSON.
- The exporter documents OpenBeta route data as CC0 and its code as MIT.

Download the latest release programmatically:

```bash
curl -L -o openbeta-climbs.parquet \
  https://github.com/OpenBeta/parquet-exporter/releases/latest/download/openbeta-climbs.parquet
```

Or discover the current release and asset via the GitHub API:

```bash
curl -sL https://api.github.com/repos/OpenBeta/parquet-exporter/releases/latest
```

### Self-hosted JSON export

`OpenBeta/openbeta-export` is a private/internal bot repository used by the production `export.sh` workflow; it is not publicly cloneable. To generate the same style of JSON export from your own MongoDB instance:

```bash
yarn export:json:full --output ./openbeta-export
```

This writes JSON documents for areas (with populated climbs) into directory paths derived from `pathTokens`. The command requires the MongoDB environment configuration in `.env` and a running MongoDB instance.

### Live API access

For selective or always-current data, query the GraphQL API directly using `areas`, `area`, `climb`, and `bulkAreas` with `limit`/`offset` pagination. See the examples above and the schema files for available fields.

## Maintaining this guide

When changing the GraphQL schema, resolvers, permissions, pagination behavior, or export/download workflows:

1. Update the affected `src/graphql/schema/*.gql` descriptions (they are surfaced through GraphQL introspection).
2. Update this file with any consumer-facing behavior or example changes.
3. Keep `README.md` links pointing here instead of duplicating details.
