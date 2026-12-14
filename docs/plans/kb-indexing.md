# KB step 5: indexing

Spec: `docs/dev/knowledge-base.md`, "Search by meaning" (queue, indexing job, embedding server)
and "Build order" step 5. Step 4 (`docs/plans/kb-vector-database.md`) made `knowledge_chunk`.
Scope: fill and keep `knowledge_chunk` current. No search yet (step 6).

## Done when

- A change to a KB page or an issue reaches `knowledge_chunk` within seconds, through every
  writer: routes, agents, imports, moves, archive and restore.
- An archived or deleted source, an issue of an archived project and a page of a KB that is off
  have no chunks.
- A new or dropped vector schema, and a KB turned on, index everything they cover.
- An embedding server that is down delays indexing; nothing is lost and other jobs go on.
- With `VECTOR_DATABASE_URL` or `EMBEDDING_URL` unset, nothing is queued for work and the api
  runs as today.

## 1. Queue (migration in `@repo/db`)

Table `knowledge_job`:

| Column | Meaning |
|---|---|
| `source_kind` | `page` or `issue` |
| `source_id` | id of the source |
| `attempts` | failed tries so far |
| `next_attempt_at` | not taken before this time |
| `locked_until` | lease of the replica that took it |
| `last_error` | message of the last failure |
| `created_at` | |

Primary key `(source_kind, source_id)`: a second change to the same source updates the waiting
row (`ON CONFLICT DO UPDATE SET next_attempt_at = now(), attempts = 0`) instead of adding one.

Triggers (plpgsql, one migration, schema in `packages/db/src/schema/knowledge.ts`):

| Table | Fires on | Queues |
|---|---|---|
| `knowledge_page` | insert, delete, update of title, content, archived_at | the page |
| `issue` | insert, delete, update of title, description, archived_at, project_id | the issue |
| `project` | update of archived_at, team_id | every issue of the project |
| `workspace_knowledge` | insert, update of enabled | every page and issue of the workspace |

A delete queues the source too: the job finds it gone and removes its chunks.

## 2. Embedding client

`apps/api/src/modules/knowledge/vector/embed.ts`:
- `POST {EMBEDDING_URL}/embeddings` with `{ input: string[] }`, bearer `EMBEDDING_API_KEY`,
  plain `fetch` (operator-set URL, see the spec), 30 s timeout.
- Checks every vector has 1024 numbers; a wrong size is an error.
- Batches of up to 32 texts.
- No `model` field: the server serves one model. A server that requires a name needs a setting
  for it, added when one is used.

## 3. Chunking

`apps/api/src/modules/knowledge/vector/chunk.ts`, a pure function, unit-tested:
- Input: title and Markdown (page content; issue title + description).
- Splits on headings, then paragraphs, then sentences, into chunks of about 1,200 characters with
  about 150 characters of overlap.
- Each chunk starts with the source title, so a chunk alone still says what it is about.
- `content_hash` = sha256 of the chunk text.

## 4. Indexing job

`apps/api/src/modules/knowledge/vector/indexer.ts`, started from `startEditionJobs()` when both
`VECTOR_DATABASE_URL` and `EMBEDDING_URL` are set. Every 5 s, and again at once while it found
work:

1. Takes up to 16 jobs: `next_attempt_at <= now()` and the lease free, `FOR UPDATE SKIP LOCKED`,
   sets `locked_until = now() + 2 min`.
2. For each job, reads the source from the main database with its workspace and project:
   - page: live, KB on → index; else delete its chunks.
   - issue: live, project live, workspace KB on → index; else delete its chunks.
3. Chunks the text, compares hashes with the stored chunks, embeds only the new ones.
4. Replaces the source's chunks in one transaction of the vector database.
5. Deletes the job. A failure sets `attempts + 1`, `last_error`, `next_attempt_at` with backoff
   (30 s × 2^attempts, at most 1 h), and clears the lease.

Safe with several replicas: the lease and `SKIP LOCKED` give each job to one replica.

## 5. Full reindex

`queueAll()` adds a job for every live page of every enabled KB and every live issue of those
workspaces, in batches of 1,000. Called when:
- `ensureVectorSchema` returns true (new or dropped schema);
- a KB is turned on (the `workspace_knowledge` trigger covers it, no code).

## 6. Nightly sweep

Once a day: chunks whose source id no longer exists in the main database are deleted. Covers a
delete that happened while the queue was lost, such as a restored database backup.

## 7. Tests

- `chunk.test.ts` (unit): sizes, overlap, headings, title prefix, empty text.
- `indexer.test.ts` (integration, main and vector test databases, a local `Bun.serve` stub for the
  embedding server):
  - create, edit, archive, restore, delete a page; the chunks follow
  - an issue moved to an archived project loses its chunks; restored, they come back
  - KB off removes the pages' chunks; on queues them again
  - an unchanged chunk is not embedded again (stub counts inputs)
  - the stub returns 500: job retried later, other jobs done
  - two indexers at once: each job done once
  - the triggers: one row per source after several quick edits

## Decisions

1. Issues are indexed only in workspaces whose KB is on. A workspace that never uses the KB costs
   no embeddings.
2. No model setting: the request names no model.

## Order

1 → 3 → 2 → 4 → 5 → 6 → tests → docs → tidy, review, audit
→ commit `feat: index knowledge base pages and issues for search`.
