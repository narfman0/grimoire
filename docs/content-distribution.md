# content distribution

How content rows reach the `content` table at runtime. Supersedes the
file-walk-everything spec in [pack-loader.md](./pack-loader.md).

Companion to [content-model.md](./content-model.md) (what a row is) and
[seed-sources.md](./seed-sources.md) (where rows come from / attribution).

## Overview

Two on-ramps, scoped by licensing model:

1. **First-boot SRD seed.** The server walks the in-repo
   `./content-packs/` directory once, on the first start against a fresh
   database. Idempotent — subsequent boots see the `srd-5.2` row in
   `packs` and skip the walk entirely. CC-BY content only; everything
   under this path is publishable open source.

2. **POST /api/homebrew/import.** Authenticated users upload pack-shaped
   JSON manifests. The `meta.slug` field decides where rows land:
   `'homebrew'` keeps the legacy fast-path bucket (per-user-scoped via
   `owner_user_id`); any other slug upserts a real `packs` row owned by
   the caller and stamps `content.pack_slug = meta.slug` on every row.
   Every row is stamped `owner_user_id = <caller>` and
   `visibility = 'unlisted'`. This is the bulk entry point for non-SRD
   content; the single-row CRUD endpoints (`POST /api/homebrew/[kind]`)
   accept the same optional `packSlug` body field. The old
   `$GRIMOIRE_PACKS_DIR` filesystem walk has been removed.

A companion `GET /api/homebrew/export` emits the same manifest shape so
import → export is a true roundtrip. The export accepts `?pack=<slug>` to
scope to one pack and `?kind=` / `?source=` for finer filtering.

## packs table — first-class object

`packs` rows are the FK target every `content.pack_slug` points at. The
table grew up in M3.6 from "directory-of-files pointer" to a real
user-owned object:

| Column          | Type    | Notes                                            |
| --------------- | ------- | ------------------------------------------------ |
| `slug`          | text PK | matches `meta.json`'s `slug`; URL-safe           |
| `name`          | text    | display label                                    |
| `description`   | text    | free-text blurb shown in browse / detail UI      |
| `version`       | text    | informational; e.g. `'1.0'`                      |
| `default_source`| text    | applied to rows that omit `source`               |
| `edition`       | text    | `'5e'` / `'5.5e'`; drives the browse filter      |
| `author`        | text    | informational; not the FK                        |
| `owner_user_id` | text    | NULL = system pack (SRD, `homebrew` bucket)      |
| `visibility`    | text    | `'private'`/`'unlisted'`/`'public'`              |
| `loaded_at`     | int ms  | last on-disk seed; null for API-created packs    |
| `created_at`    | int ms  | row creation time                                |
| `updated_at`    | int ms  | last metadata edit                               |

System pack slugs reserved for the migration layer: `srd-5.2` (public,
CC-BY) and `homebrew` (private, synthetic fast-path bucket). Neither can
be created, renamed, or deleted via the API.

## /api/packs endpoints

```
POST   /api/packs                 create a pack owned by the caller
GET    /api/packs[?owner=<id>]    list visible packs
GET    /api/packs/[slug]          detail + per-kind row counts
PATCH  /api/packs/[slug]          edit metadata or rename slug (owner only)
DELETE /api/packs/[slug]?cascade=true   wipe pack + rows (owner only)
```

Visibility rules:

- **Anonymous**: only `visibility='public'` packs are listed/visible.
- **Logged in**: caller sees own packs (any visibility) + every `public`
  pack + system packs (NULL owner). `?owner=<id>` scopes the list.
- **Detail GET**: 404 if the pack is `private` and the caller isn't the
  owner (system packs are always visible).

### Sharing packs with a campaign

A DM shares imported packs with a campaign through its content grants
(campaign page → Content grants; `POST /api/campaigns/{code}/grants` with
`grantType: 'pack'`). A pack grant makes the rows the campaign's DM
imported under that pack slug resolve for every character in the
campaign — sheets, pickers, party view, encounters, vitals, session log —
at the DM's latest version, private and unpublished rows included. It
never shares another user's rows filed under the same slug, and nothing
leaves the campaign. Global (SRD) rows need no grant.

Resolution order for an un-stamped ref (no `authorUserId`): the global
row, then the character owner's own rows (and subscriptions / author
grants), then the DM's granted rows. A stamped ref resolves to its
author. See `buildContentLookup` / `campaignPackGrantScope` in
`src/lib/server/content/lookup.ts`.

### What a character page ships

The sheet never ships a content library. The server derives the character
while recording every `kind/slug` group the lookup is asked for and ships
only those groups (`contentMap` + `contentGroups`, the "content closure",
`src/lib/rules/content-closure.ts`), with top-level `description` prose
dropped from rows whose description the page doesn't render. When an edit
needs a group it wasn't shipped, the page fetches it from
`GET /api/characters/{id}/content` (same scope as the page) and re-derives.

Picker option lists (feats, items, spells, subclasses, backgrounds) work
the same way. Page data carries only the entries the sheet names (with
their description prose, for hovers) — for editors and read-only viewers
alike. A picker fetches its kind's whole list from
`GET /api/characters/{id}/options?kind=…` the first time it opens (editors
only; no prose), and pending-choice prompts already on screen (no
background, a missing subclass, weapon masteries) fetch theirs when they
show. When an edit brings a slug onto the sheet, the page fetches that
entry with its prose (`?kind=…&slugs=…`, any viewer). Lists are held for
the sheet's life, keyed by character, campaign and the server's content
generation (`contentGeneration` in page data), which homebrew imports and
pack changes bump. Option rows are built in
`src/lib/server/content/picker-options.ts`; the client store is
`src/lib/client/picker-options.ts`.

Slug rename: `PATCH /api/packs/<old>` with `{ "newSlug": "<new>" }`
performs a transactional rename — both `packs.slug` and every
`content.pack_slug = '<old>'` row are updated atomically (FKs deferred
within the txn). Collisions return 409.

Deletes refuse system slugs (400). For non-empty packs, `?cascade=true`
is required so wiping rows is explicit.

## First-boot SRD seed

`seedSrdIfMissing()` in `src/lib/server/content/loader.ts`:

```ts
const result = await seedSrdIfMissing();
// { loaded: 717, skipped: false }   ← fresh DB
// { loaded: 0,   skipped: true }    ← srd-5.2 already in `packs`
```

Wired into `src/hooks.server.ts` at boot. Per-pack transaction inside; a
malformed file rolls back the pack's row + content insertions and leaves
the DB clean.

The probe is `SELECT slug FROM packs WHERE slug IN ('srd-5.2','srd-5.1')`.
Once at least one of those rows exists, the seed is treated as done. To
force a re-seed (e.g., after editing the in-repo pack files):

```sql
DELETE FROM packs WHERE slug = 'srd-5.2';
DELETE FROM content WHERE pack_slug = 'srd-5.2';
-- then restart the server
```

This is operator-explicit cleanup, never automatic.

## POST /api/homebrew/import

Body shape:

```jsonc
{
  "meta": {
    "slug": "my-pack",                 // pack identifier — informational
    "name": "Display name",
    "version": "1.0",
    "default_source": "my-pack",       // applied to rows without `source`
    "author": "narfman0"               // optional
  },
  "rows": [
    {
      "kind": "feature",
      "slug": "foo",
      "version": 1,
      "name": "Foo",
      "source": "my-pack",             // optional; falls back to meta.default_source
      "data": { /* kind-specific payload */ }
    }
    // … up to HOMEBREW_IMPORT_MAX_ROWS (2000) per request
  ]
}
```

Response:

```jsonc
{
  "created": 12,
  "updated": 3,
  "skipped": 1,
  "errors": [
    { "kind": "feat", "slug": "bad-feat", "reason": "data.foo: unknown key" }
  ]
}
```

Semantics:

- **Auth required.** Unauthenticated requests get `401`.
- **Pack target.** `meta.slug === 'homebrew'` keeps the legacy fast-path
  bucket; rows are FK'd at `packs.slug = 'homebrew'`. Any other
  `meta.slug` upserts a real `packs` row owned by the caller; cross-user
  slug collision returns `409` (the caller picks a different slug or
  forks).
- **Per-row validation.** Each row's `data` is validated against the
  kind-specific schema in `src/lib/server/content/schemas.ts`. Failures
  go into `errors[]` and the row is skipped — sibling rows continue.
- **Upsert key.** `(kind, slug, version, owner_user_id)`. Re-importing
  the same manifest as the same user updates that user's rows in place;
  it never touches SRD content (which has `owner_user_id IS NULL`) or
  another user's rows.
- **Atomicity.** The whole batch runs in one `db.transaction`. A
  catastrophic DB error rolls everything back; per-row validation errors
  do not.
- **Bulk cap.** Requests above `HOMEBREW_IMPORT_MAX_ROWS` (2000) get
  `413`. Split larger uploads into multiple requests.
- **Cross-user coexistence.** Two users can each own a `feat:fireball`
  in the fast-path bucket with no conflict — the DB unique index
  includes `owner_user_id`. For real packs the slug itself is the
  collision boundary (one pack per slug).

## GET /api/homebrew/export

Returns the caller's owned content in the same manifest shape POST
`/api/homebrew/import` accepts.

```bash
GET /api/homebrew/export
GET /api/homebrew/export?kind=feature
GET /api/homebrew/export?source=my-pack
GET /api/homebrew/export?pack=my-pack
```

Without `?pack`, every row across every pack the caller owns is exported.

When the user has no rows the response is `{ "meta": null, "rows": [] }`.
Otherwise `meta.slug` and `meta.default_source` are inferred from the most
common `source` slug across the user's rows. Rows whose source matches
`meta.default_source` omit the field in the export; rows that differ keep
their explicit `source` so the manifest is roundtrip-faithful.

Example roundtrip:

```bash
curl -b cookies.txt http://localhost:5173/api/homebrew/export > backup.json
# ... wipe DB, fresh boot, re-login ...
curl -b cookies.txt -X POST -H 'content-type: application/json' \
  --data-binary @backup.json http://localhost:5173/api/homebrew/import
```

## Scripts: personal API tokens

A script that imports content should not hold its owner's password. Make a
token at **/me/tokens** (the header's username link, then "API tokens") with
the **Import content** scope and send it as a bearer token:

```bash
curl -X POST -H "authorization: Bearer $GRIMOIRE_TOKEN" -H 'content-type: application/json' \
  --data-binary @backup.json https://<host>/api/homebrew/import
```

- The token is shown once, when it is made. The server keeps only its hash.
- It reaches only the routes its scopes name: a `content:import` token can
  call `POST /api/homebrew/import` and nothing else, whoever owns it. Every
  other route answers 403, including the ones that make and revoke tokens.
- A request with a token is judged by the token alone; a session cookie sent
  along is ignored.
- Revoke it at /me/tokens. A password reset by email revokes all of an
  account's tokens; changing the password while signed in does not.

- An admin-only scope is offered only to admins, and checked again on every
  request: if the account stops being an admin, its admin-only scopes grant
  nothing (403) while its other scopes keep working.

The scopes:

| Scope | Who | Reaches |
| --- | --- | --- |
| `content:import` (Import content) | anyone | `POST /api/homebrew/import` |
| `feedback:agent` (Work the feedback queue) | admins | `GET /api/feedback`, `GET`/`PATCH /api/feedback/[number]`, `GET /api/feedback/activity` (see feedback-flow.md) |
| `characters:sync` (Sync characters) | admins | `GET`/`POST /api/characters`, `GET`/`PATCH /api/characters/[id]`, `POST /api/campaigns/[code]/characters`. For the D&D Beyond sync script: read, create and write character documents and link them into campaigns. Writes go through PATCH with `baseUpdatedAt` (409 with the current character when stale); PUT, DELETE and the vitals route are out of reach. The token acts as its owner, so it writes only what that admin could write signed in. |

Adding a scope is one entry in `src/lib/server/auth/token-scopes.ts` (its
label and the `METHOD route-id` pairs it reaches).

## Bootstrap recipe — operator-owned grimoire-packs

A fresh deploy now has the SRD pack only. To load the operator's
private grimoire-packs content:

```bash
# 1. Dump the pack tree into one JSON manifest:
node scripts/dump-packs-to-import-tarball.mjs \
  --packs-dir ../grimoire-packs \
  --output grimoire-packs-import.json

# 2. Make a personal API token with the "Import content" scope at
#    /me/tokens (see above) and export it as GRIMOIRE_TOKEN.

# 3. Upload:
curl -X POST -H "authorization: Bearer $GRIMOIRE_TOKEN" -H 'content-type: application/json' \
  --data-binary @grimoire-packs-import.json \
  http://localhost:5173/api/homebrew/import
# {"created":N,"updated":0,"skipped":0,"errors":[]}
```

The script accepts `--pack <slug>` to limit to one top-level pack
directory; without it every pack under `--packs-dir` is concatenated
into one manifest, with each row's `source` stamped explicitly so the
merged upload roundtrips cleanly.

For large pack trees split across multiple POSTs (the 2000-row cap):

```bash
node scripts/dump-packs-to-import-tarball.mjs \
  --packs-dir ../grimoire-packs --pack phb-2014 --output phb-2014.json
node scripts/dump-packs-to-import-tarball.mjs \
  --packs-dir ../grimoire-packs --pack phb-2024 --output phb-2024.json
# upload each independently
```

## Loss of `GRIMOIRE_PACKS_DIR`

The environment variable previously read by the loader is gone. A
deployment that relied on it will continue to boot — the loader simply
won't pick up the directory anymore. Migrate by dumping the pack tree
to a manifest and uploading via the import endpoint (see above).

The `./content-packs/` directory in this repo is still file-shipped (in
the Dockerfile, in `fly.toml`) for the SRD seed.

## What got dropped vs the old pack-loader spec

- Filesystem walk of `$GRIMOIRE_PACKS_DIR` at boot.
- Cross-pack alphabetical ordering (only one pack ships now).
- Orphan-detection warnings for grimoire-packs.
- Conflict policy across multiple disk packs.

What survived:

- Per-pack transaction inside `loadAllPacks` (kept as `@deprecated`).
- The Zod row shape (`ContentRowFile`) — re-used by `/api/homebrew/import`.
- The `packs` table schema. The `homebrew` row in that table is the FK
  target for every user-owned content row, including imported ones.

## Related

- [content-model.md](./content-model.md) — what a row looks like.
- [seed-sources.md](./seed-sources.md) — which sources exist and where.
- [pack-loader.md](./pack-loader.md) — historical spec for the
  multi-root walker (superseded by this doc).
