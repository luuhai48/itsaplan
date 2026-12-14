# KB step 4: vector database

Spec: `docs/dev/knowledge-base.md`, "Search by meaning" and "Build order" step 4.
Scope: the `vectordb` service everywhere the stack is deployed, its client and schema in the api,
development setup and tests. No triggers, queue, indexing or search yet (steps 5 and 6).

## Done when

- `vectordb` (`pgvector/pgvector:pg17`) runs in dev, test and the five deploy compose files, and in
  the Helm chart, with an external-URL option.
- With `VECTOR_DATABASE_URL` set, the api creates `knowledge_chunk` on start, once across replicas.
- With it unset, the api starts and every KB feature works as today.
- Tests create the schema in a test vector database and check the version rule.

## 1. Config

| Variable | Where | Note |
|---|---|---|
| `VECTOR_DATABASE_URL` | `.env.example`, api in 5 compose files, Helm configmap/secret | unset = no search |
| `EMBEDDING_URL` | same | added now, read in step 5 |
| `EMBEDDING_API_KEY` | same, Helm `secret.yaml` | added now, read in step 5 |

Only the api reads them. worker, bot and migrate get nothing.

## 2. Compose

Service `vectordb`, image `pgvector/pgvector:pg17`, own volume `vectordb-data`, healthcheck
`pg_isready`, no host port in deploy files. Own password var (`VECTOR_POSTGRES_PASSWORD`,
Coolify `SERVICE_PASSWORD_VECTORDB`). api `depends_on: vectordb: service_healthy`.

Files:
- `docker-compose.yml`, `docker-compose.pro.yml`
- `docker-compose.coolify.yml` (no `image:` rule applies to built services only; `vectordb` is a
  stock image like `postgres`, so `image:` is right there), `docker-compose.coolify-images.yml`,
  `docker-compose.coolify-pro.yml`
- `docker-compose.dev.yml`: host port `${VECTOR_POSTGRES_PORT:-5433}`
- `docker-compose.test.yml`: `vectordb-test` on tmpfs, `api-test` gets the URL

Backups: none. The data is derived; an empty vector database is rebuilt by a full reindex.
`docs/dev/deploy-stack.md` says so in one line.

## 3. Helm

- `templates/statefulset-vectordb.yaml`, `templates/service-vectordb.yaml`, modelled on postgresql.
- `values.yaml`: `vectordb.enabled` (default true), image, persistence 5Gi, resources;
  `externalVectorDatabase.url`; `embedding.url`, `embedding.apiKey`.
- `secret.yaml`: built `VECTOR_DATABASE_URL`, `EMBEDDING_API_KEY`. `configmap.yaml`: `EMBEDDING_URL`.
- Values table in `charts/itsaplan/README.md`.

## 4. api client and schema

Folder `apps/api/src/modules/knowledge/vector/`:
- `client.ts`: a postgres-js client made on first use from `VECTOR_DATABASE_URL`; `vectorDb()`
  returns null when unset. Not in `@repo/db`: that package is the main database, and only the api
  reads vectors.
- `schema.ts`: `ensureVectorSchema()`, raw SQL in one transaction under
  `pg_advisory_xact_lock`:
  - `create extension if not exists vector` and `pg_trgm`
  - `schema_version (version int)`; a different version drops `knowledge_chunk` and returns
    `reindex: true` (step 5 acts on it)
  - `knowledge_chunk` with the spec's columns, `vector(1024)`
  - indexes: HNSW `vector_cosine_ops`, `(workspace_id, project_id)`, `(source_kind, source_id)`,
    GIN trigram on `content`
- Called from `startEditionJobs()` when the edition is on and the URL is set. A failure is logged;
  the api keeps running without search.

Drizzle is not used for this database: one table, created by the api, no migrations.

## 5. Development setup

- `scripts/setup.ts` (read its comments first): Develop mode starts `vectordb`, asks its port
  (default 5433), writes `VECTOR_DATABASE_URL` to `.env` and a `_test` database URL to `.env.test`.
- One dev `vectordb` container holds `itsaplan_vector` and `itsaplan_vector_test`.
- `docs/development.md`: one line on the second database.

## 6. Tests

`apps/api/src/modules/knowledge/__tests__/integration/vector-schema.test.ts`:
- creates the schema; a second call changes nothing; two calls at once both succeed
- a stored older version drops the table and reports `reindex: true`
- the URL unset: `vectorDb()` is null and `ensureVectorSchema` does nothing

The test empties the vector database itself (name must contain `test`, as `resetDb` requires).
Skipped with a message when `VECTOR_DATABASE_URL` is unset in `.env.test`.

## 7. devhub

- Add the `vectordb` service to the stack on devhub with the next image.
- `/srv/itsaplan/.env`: `VECTOR_POSTGRES_PASSWORD` (new random), `VECTOR_DATABASE_URL`.
  `EMBEDDING_URL` and `EMBEDDING_API_KEY` are there already.

## Decisions

1. Helm runs `vectordb` by default (`vectordb.enabled: true`), so search works with no extra values.
2. Coolify runs `vectordb` as one more service in each of its three compose files.

## Order

1 → 4 → 6 (code and tests against the dev container) → 2 → 3 → 5 → docs → tidy, review, audit →
commit `feat: add the vector database for knowledge base search`.
