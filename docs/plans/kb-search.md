# KB step 6: search by meaning

Spec: `docs/dev/knowledge-base.md`, "Search", "The Knowledge pages" (settings) and "Build order"
step 6. Steps 4–5 (`kb-vector-database.md`, `kb-indexing.md`) fill `knowledge_chunk`.
Scope: one search over pages and issues for people and agents, the rail search showing it, and the
indexing status with Reindex on Settings.

## Done when

- A question in Vietnamese or English finds the page or issue that answers it, also when they
  share no word.
- An exact string (`MKT-42`, a name, a contract number) is found.
- Nobody sees a result they may not read: a page only while they read the KB, an issue only in a
  project they read. An agent sees the KB and its run's project only.
- With the embedding server down, or with no vector database, search falls back to keywords.
- The owner and admins see the indexing status and can start a full reindex.

## 1. Search service

`apps/api/src/modules/knowledge/vector/search.ts`, `searchKnowledge(workspaceId, query, scope)`:

- `scope`: `{ pages: boolean, projectIds: number[] }`, made by the caller (section 2).
- Vector list: embed the query; 30 nearest chunks by cosine (`embedding <=> $q`), filtered to
  `workspace_id` and to pages or the scope's projects.
- Keyword list: 30 best chunks by `pg_trgm` `word_similarity(query, content)` with the same filter.
  `pg_trgm` finds `MKT-42` and names that vectors miss.
- Merge by Reciprocal Rank Fusion (`1 / (60 + rank)` summed per chunk), keep at most 2 chunks per
  source, best 8 sources.
- Read each source from the main database: title, link fields (page id; issue key and number,
  project key), and drop one archived or deleted since indexing.
- Result: `{ kind, id, title, snippet, projectKey?, issueKey? }[]`. `snippet` is the best chunk
  without its title line, cut to 300 characters.
- Embedding fails: vector list is empty, the keyword list alone is ranked; logged once per minute.
- No vector database: `searchPages` (the existing title and content match on pages) answers.

## 2. Who sees what

| Caller | Pages | Issues |
|---|---|---|
| Person, `GET /knowledge/:workspaceId/search` | while they read the KB (`requireReach`) | projects of the workspace from `readableProjectIds(userId, [['issues','read']])` |
| Agent, `kb_search` for a person | while that person reads the KB | the run's project only, while that person reads it |
| Agent, project work | yes | the run's project |

The project list is filtered to the workspace in SQL before it reaches the vector query.

## 3. Routes and tools

- `GET /knowledge/:workspaceId/search?q=` answers the new result shape (pages and issues). The
  response model gets `kind`, `projectKey`, `issueKey`.
- `kb_search` returns the same shape; its description says it searches by meaning and finds
  issues of the run's project too. Its result for an issue gives the key, so the agent can read it
  with `get_issue`.
- `GET /workspaces/:workspaceId/knowledge/index` (owner and admins, `workspaceManager` guard):
  `{ enabled: boolean, chunks, waiting, failed, lastError, embeddingServer: 'up' | 'down' | 'off' }`.
  `failed` = jobs with `attempts > 0`. The embedding check sends one short text with a 5 s timeout.
- `POST /workspaces/:workspaceId/knowledge/index` (owner and admins): queues every page and issue
  of the workspace (the `queue_knowledge_job` function), answers the status.

## 4. Web

- Rail search (`KnowledgeSearchResults`) lists pages and issues. A page opens in the reader; an
  issue opens `/issue/:issueId`, which redirects to the issue in its project, and shows its key.
  Snippet in one muted line under the title.
- Settings (`WorkspaceKnowledgePage`, owner and admins): an "Index" section under Editors with
  chunks, waiting, failed, last error, server state (`OnOffStatus` style), and a Reindex button with
  a confirm and a success toast. Hidden while search is off on the instance (`embeddingServer:
  'off'`): one line says search is by keywords.
- Messages in `ee/messages.ts` and `ee/messages.vi.ts`.

## 5. Tests

- `search.test.ts` (integration, stub embedding server returning vectors that encode a topic):
  - a page and an issue found by meaning; an exact issue key found by keywords
  - an issue of a project the person does not read is never returned; a page is not returned to a
    person who does not read the KB
  - an agent for a person gets only the run's project
  - embedding server down: keyword results still come
  - archived after indexing: dropped
  - at most 2 chunks per source in the merge (unit test of the fusion function)
- Index status and reindex routes: owner 200, admin 200, plain member 404, counts move after
  reindex.
- Web: the rail lists an issue hit with its key (component test).

## 6. Measure (step 7, after deploy)

Time of the first full index on devhub; 20 real questions, top-3 hit rate. Results go into the
spec.

## Order

1 → 2 → 3 → tests → 4 → docs → tidy, review, audit → commit
`feat: search the knowledge base and issues by meaning`.
