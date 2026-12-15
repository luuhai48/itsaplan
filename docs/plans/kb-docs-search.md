# KB step 7: Docs by meaning

Spec: `docs/dev/knowledge-base.md`, "Search by meaning" and "Search". Steps 5–6
(`kb-indexing.md`, `kb-search.md`) index KB pages and issues and search them.
Scope: index project documents (Docs) with the same queue, chunks and job, and find them by
meaning in the command palette and in `kb_search`.

## Done when

- A question in Vietnamese or English finds the document that answers it, also when they share
  no word.
- A change to a document reaches `knowledge_chunk` within seconds, through every writer: the
  editor, agents, imports, archive and restore, moves between projects.
- Nobody finds a document they may not open:
  - a person: a document of a project where they may read Docs, while Docs are on in that project,
    and while the document is public, theirs, or shared with them;
  - an agent: a public document of the run's project, while the person the run is bound by may
    read Docs there.
- An archived or deleted document, a document of an archived project, and a document of a
  workspace whose KB is off have no chunks.
- The KB switch of a workspace covers its Docs: turning it on indexes them, turning it off removes
  their chunks.

## 1. Queue (migration in `@repo/db`)

- `knowledge_job.source_kind` accepts `doc`; `queue_knowledge_job` is unchanged.
- `knowledge_chunk.source_kind` (vector database) accepts `doc`: `VECTOR_SCHEMA_VERSION` 2, so the
  api drops and rebuilds the chunk table on start and queues everything again.

Triggers:

| Table | Fires on | Queues |
|---|---|---|
| `project_document` | insert, delete, update of title, content, archived_at, project_id | the document |
| `project` | update of archived_at, team_id (existing trigger) | its issues and documents |
| `workspace_knowledge` | insert, update of enabled (existing trigger) | its pages, issues and documents |

`project_document` checks the KB switch of the old and the new project, as the issue trigger does.
Visibility (`is_private`, the shared-with list) is read at search time, so a change to it queues
nothing.

## 2. Indexing job

`readSource` reads a `doc`: live, project live, workspace KB on → index title and `content`
(Markdown); else delete its chunks. Each chunk stores the document's `project_id`.

`queueAll` and `reindexWorkspace` also queue the workspace's documents. `sweepOrphans` also drops
the chunks of documents that are gone.

## 3. Search

`SearchScope` gets `docs: { projectIds: number[]; userId: string | null }`:
- the projects whose documents may be returned;
- `userId` set: private documents of that person, or shared with them, are kept too; null keeps
  public documents only.

The vector and keyword lists take `doc` chunks of those projects. `readHits` reads each document
from the main database with the visibility rule of the Docs list (`documentVisibleTo`), drops one
archived since indexing, and returns `{ kind: 'doc', id, title }`.
Fusion and `confident` treat a document like any source.

| Caller | Documents |
|---|---|
| Person, command palette | projects of the workspace where they hold `documents` read and Docs are on; private ones they may open |
| Person, KB rail search | none (the rail searches the KB) |
| Agent, `kb_search` | the run's project while the bound person holds `documents` read there and Docs are on; public only |

## 4. Routes and tools

- `GET /knowledge/:workspaceId/issues/search` becomes `GET /knowledge/:workspaceId/palette-search`,
  answering `{ issues, documents, confident, firstKind }`. A document hit carries the fields the
  palette row needs: id, title, icon, isPrivate, projectId.
- `kb_search` returns document hits too; its description says so. The agent opens one with the
  existing document tools.

## 5. Web

- `usePaletteExtras` returns `documents` beside `issues`. The palette merges them into the Docs
  group of the open project, after the text matches, each document once; documents of other
  projects get no group (the palette lists Docs of the open project only).
- A confident answer whose best hit is a document puts the Docs group first, unless an issue title
  holds the query.
- The index status on Settings counts document chunks with the rest.

## 6. Tests

- Indexer: a document is indexed on create and edit, its chunks go on archive, on delete, on a
  move to a project of a workspace whose KB is off, and when the KB is turned off.
- Search:
  - a document is found by meaning;
  - a private document is found by its owner and a person it is shared with, not by another member;
  - a member without `documents` read, or a project with Docs off, finds no document;
  - an agent finds a public document of its run project and no private one.
- Palette: a document found by meaning joins the Docs group once; a confident document match puts
  Docs first.

## Limits

- Comments on documents are not indexed.
- The thresholds of step 6 were measured on issues only; they are measured again once documents
  are indexed.
