# Backend integration tests (real Postgres)

`npm test` runs the fast unit tests against an in-memory mock database.
These tests run against a real Postgres and the real server, for what a
mock cannot show: SQL syntax, `ON CONFLICT … WHERE`, transactions under
concurrency, and whether `schema.sql` builds at all.

```bash
cd backend
npm run test:integration
```

Needs Docker running. Each run starts its own throwaway `postgres:16-alpine`
container on a random local port and removes it afterwards; the
docker-compose database and its volume are never touched. A run takes
about 10 seconds. Set `STUDYKIT_IT_PG_IMAGE` to try another Postgres image.

| File | Checks |
| --- | --- |
| `schema.test.js` | `schema.sql` builds an empty database in file order (as docker-compose does); start-up migrations in `init-db.js` run cleanly and can run again; a database from before the server-sequence change upgrades, numbering stored ops in arrival order. |
| `sync-api.test.js` | Over HTTP: personal device sync (cursor, paging, duplicates, table-name checks, ownership, parallel pushes), project collaboration (clock skew, parallel pushes, non-members), annotation sync (versions, id reuse across lectures, ownership). |
| `harness.js` | Starts Postgres and the server; shared helpers. |

Run them before changing `schema.sql`, `init-db.js`, `routes/sync.js` or
`routes/collab.js`.
