# Knowledge base

The knowledge base (KB) holds what a workspace knows about its customers, people, projects and
processes. People and internal agents read and edit it. Search finds a page by the meaning of a
question, in Vietnamese or English, and answers with links to the source.

The KB is part of the pro edition. With `EDITION` unset, none of it exists.

## Shape

KB pages belong to the workspace and to no project. They are stored in edition tables of their
own, next to Docs pages and separate from them. Search by meaning is a separate index over KB pages
and issues, kept in its own Postgres with pgvector.

```
main Postgres                     vector Postgres (pgvector)           embedding server
  knowledge_page (+ revisions,      knowledge_chunk               <--  bge-m3, /v1/embeddings
  steps, assets)              -->   api job reads a source, embeds it, writes its chunks
  issues
  knowledge_job (queue)
```

The index holds only data that can be rebuilt from the main database. It needs no backup: dropped,
it is rebuilt by a full reindex.

**Why a table of its own.** A KB stored as a project of Docs pages showed up as a project nobody
created: in the project lists, the sidebar, the member pages and the statistics. Hiding such a
project was considered and rejected: every place that lists projects needs a filter, and one missed
place shows it again. The KB tables copy the Docs features they need (live editing, revisions,
assets) and share the editor package `@repo/editor`, so a page has the same blocks and Markdown.

## Pages

- A page is stored in `knowledge_page`, deleted with its workspace.
- Pages form a tree, ordered by position within a parent.
- Every KB page is readable by everyone who reads the KB. There are no private pages, shares or
  public links.
- A save names the page version it was made on. A save on an older version is refused with 409.
- Archiving a page archives its live subpages. Restoring any page of that set restores it with
  the pages under it that were archived in the same step. A page whose parent is
  still archived is restored at the top level.
- An archived page is read-only. The workspace owner or an admin deletes it, with its subpages.
- The first turn-on writes four parent pages: Customers, People, Projects, Processes. Each holds a short
  text that lists what its child pages contain:
  - Customer: summary, contacts, contract and renewal, services used, history, notes.
  - Person: role, responsibilities, working hours, how to reach them, expertise.
  - Project: goal, status, owner, link to the matching project.
  - Process: when to use it, steps, who approves, exceptions.

**Revisions.** A trigger writes a revision when a page's title or text changes:

- An edit by the person who wrote the last revision, within 10 minutes of it, updates that revision.
- A change of icon, parent or archive state writes no revision.
- A page keeps its last 20 revisions.
- Restoring a revision writes a new version with its title and text, kept as a revision of its own.

**Live editing.** Several people edit one page at the same time, as in Docs:

- Opening a page in edit mode joins its session (`knowledge_collaboration`: epoch and version).
- The browser sends editor steps every few seconds and receives the steps of the others
  (`knowledge_step`). A save that is behind the session version is refused until the browser
  has received the missing steps.
- A write to the page outside the session (a restore, an agent, an upload) ends the session. Open
  editors then rejoin.
- The session keeps the last 10,000 steps.

**Assets.** Images and files on a page are stored in the object store and listed in
`knowledge_asset` (`page_id`, `public_id`, file name, type, size, uploader). They are served by a
raw route that checks KB read access, with the headers of Docs assets. Deleting a page or its
workspace deletes the objects, best-effort.

**Limitations.**

- KB pages have no comments, mentions, issue links, pins or public share links.
- A KB page cannot be moved to a project's Docs, and a Docs page cannot be moved into the KB.

## Who may read and edit

The KB has one switch, on the workspace's Knowledge settings. Off by default.

| Person | Reads | Edits |
|---|---|---|
| Workspace owner, admins | yes | yes |
| A member of any team of the workspace | yes | when on the editor list |
| Anyone else | no | no |

- The workspace owner keeps the editor list on the Knowledge settings. Only a person in a team of
  the workspace can be added. The owner and admins are left off the list: they edit anyway.
- Access is checked on each request, from the team and workspace rows. Joining or leaving a team
  takes effect at once, with no membership to keep in step.
- An agent's bot user never reads or edits as a person: an agent reaches the KB only through its
  Knowledge setting.
- With the KB off, the pages stay stored. The page routes answer 404 and agents get no KB tools.
- To someone who may not read it, an open KB also answers 404, as a KB that does not exist does.

## Agents

An internal agent reaches the KB only through the **Knowledge** setting on its settings page: off
(the default), read, or read and edit.

- The setting is stored in the edition table `ai_agent_knowledge (agent_id, access)`. No row
  means off.
- Only a person who may manage the agent and is the workspace owner or an admin may change the
  setting. Only an internal agent has one.

**Tools.** An agent with access gets `kb_search`, `kb_list_pages`, `kb_get_page`, and with read and
edit `kb_create_page` and `kb_update_page`. They read and write `knowledge_page` of the agent's
workspace; an agent write is recorded as its bot user. `kb_search` is always sent to the model, as
the always-sent tools of tool search are.

**Run binding.** A run works in one project, and its route tools are refused outside it. The KB
tools do not call routes, so the binding does not apply to them: the run reaches its own project
and the KB of its workspace, and nothing else.

**Whose view.** What a KB tool may do depends on the work:

| Work | Read | Write |
|---|---|---|
| A run or chat for a person | while that person reads the KB | also while that person edits the KB |
| A Mattermost run | the same, for the person who asked | the same |
| A run on a schedule's timer | yes | with read and edit |
| A status or event run with no person | while the person who started the first run of its chain reads the KB | also while that person edits the KB |
| Any other work with no person, such as a run an external agent queues with its key | no tools | no tools |

The check runs inside each KB tool call. A person who may not read the KB gets an error from every
KB tool. A status or event run whose chain an agent started outside any run gets an error too.

**Prompt.** An agent with access gets a paragraph in its system prompt:

- Before answering about a customer, a person or a process, search the KB.
- On learning a lasting fact (a new contact, a renewal date), update its page and name the source.
  Only with read and edit.
- Never write or repeat the data listed in "What never goes into the KB".

## Search by meaning

Search covers the KB pages, and the issues and Docs pages of every project in the workspace.
Comments and notes are not indexed.

**Vector database.**

- A second Postgres, image `pgvector/pgvector:pg17`, service `vectordb`. The main `db` service is
  unchanged.
- Considered and rejected: Qdrant. It handles millions of vectors, but needs a new client and query
  language, and its keyword matching for exact strings takes extra work. A second Postgres uses the
  client, SQL and `pg_trgm` the api already uses.
- The api creates its schema on start, under an advisory lock, since several replicas start
  together. A `schema_version` row records the schema. A different version drops the table and
  starts a full reindex.
- About 300–500 MB of RAM for 50,000 chunks.

**Table `knowledge_chunk`.**

| Column | Meaning |
|---|---|
| `id` | primary key |
| `workspace_id` | the workspace of the source |
| `project_id` | the project of an issue or a Docs page, for the access filter; null for a KB page |
| `source_kind` | `page`, `issue` or `doc` (a Docs page) |
| `source_id` | id of the source |
| `chunk_index` | order of the chunk in its source |
| `content` | chunk text, shown in results and matched by keywords |
| `content_hash` | an unchanged chunk is not embedded again |
| `embedding` | `vector(1024)` |
| `updated_at` | |

Indexes: HNSW on `embedding` (cosine), `(workspace_id, project_id)`, trigram on `content`.

**What is indexed.**

- KB pages that are not archived, while the KB is on.
- Issues that are not archived, in projects that are not archived, while the KB of their workspace
  is on.
- Docs pages that are not archived, in projects that are not archived, while the KB of their
  workspace is on. Private pages and pages of a project with Docs off are indexed too; search
  filters them.
- An archived page, issue or Docs page, and one of an archived project, have no chunks.

**Queue.** Triggers in the main database add a row to `knowledge_job` when:

- a page, issue or Docs page is created, deleted, archived or restored, or its title, description
  or content changes;
- an issue or a Docs page moves to another project;
- a project is archived, restored or moved to another team;
- a KB is turned on or off: every page, issue and Docs page of the workspace.

An issue or a Docs page is queued only while the KB of its workspace, before or after the change,
is on. A source
has one row however often it changes. A change made while the source is being indexed keeps the
row, so the source is indexed again. The triggers catch every writer: the routes, live editing,
agents, uploads, imports and moves.

**Indexing job.** An api background job, started with the edition's jobs when
`VECTOR_DATABASE_URL` and `EMBEDDING_URL` are set. It runs every 5 seconds, and again at once
while jobs are waiting. Several replicas can run it: each job is taken by one replica, with a
2-minute lease.

1. It takes up to 16 jobs at a time.
2. For each, it reads the source from the main database. A source that is gone or not indexed loses
   its chunks.
3. It splits the text into chunks of at most 1,200 characters on Markdown headings, paragraphs and
   sentences, with an overlap of about 150 characters. Each chunk starts with the source title.
   The title is also a chunk of its own, so a query that names the topic finds a source whose long
   text covers other words. It embeds only the chunks whose text changed, 32 per request.
4. It replaces the source's chunks.
5. A failure sets `last_error` and retries after 30 seconds, doubling each time up to 1 hour.
   Other jobs go on.

A sweep every 24 hours deletes chunks whose source no longer exists. A full reindex adds a job per
source. It runs when the vector schema is new or dropped, and when a KB is turned on. It takes
about 1 hour per 5,000 chunks on the bge-m3 server.

**Embedding server.** Any server with an OpenAI-compatible `/v1/embeddings` that returns
1024-dimension vectors. The api calls it with `fetch` at `EMBEDDING_URL`, with `EMBEDDING_API_KEY`
as a bearer token. It is configured by the operator, so it does not go through `@repo/net`.

**Config.**

| Variable | Meaning |
|---|---|
| `VECTOR_DATABASE_URL` | the vector Postgres; the deploy compose files and the Helm chart set it |
| `EMBEDDING_URL` | base URL of the embedding server, ending in `/v1` |
| `EMBEDDING_API_KEY` | bearer token of the embedding server |

Search is on when `VECTOR_DATABASE_URL` and `EMBEDDING_URL` are set. Without them the KB pages and
agents work, and `kb_search` falls back to a title and content match on KB pages.

**Search.**

1. The api lists what the caller may read in the workspace:
   - the KB pages while they read the KB, except in the command palette;
   - the projects whose issues they may read;
   - in the command palette, the Docs pages of the projects with Docs on where they hold
     `documents` read: public pages, and private pages they own or that are shared with them.

   For an agent: the KB, and the run's project for issues while the person the run is bound by
   reads its issues, and for public Docs pages while that person holds `documents` read there and
   Docs are on.
2. It embeds the query and takes the 30 nearest chunks by cosine and the 30 best keyword matches
   by trigram word similarity, both filtered to those sources.
   - A chunk more than 0.05 in cosine distance further than the nearest one is dropped.
   - A keyword match needs a word similarity of 0.8: nearly the whole query is in the chunk.
3. It merges the two lists by Reciprocal Rank Fusion and keeps the best 8, at most 2 per source.
4. When the whole query is an issue key, such as `DEV-42` or `dev-42`, the issue with that key in
   those projects comes first. The indexed text holds no issue key.
5. It reads each source from the main database for its title and link, and drops one deleted,
   or archived since it was indexed.

Keywords find exact strings (names, contract numbers) that vectors miss. When the
embedding server does not answer, search returns the keyword matches only. Without
`VECTOR_DATABASE_URL` or `EMBEDDING_URL`, search matches the words of the query in page titles and
text, and finds no issues.

A result names its kind (`page`, `issue` or `doc`), title, a snippet of up to 300 characters, and
for an issue its key. A source found by its title shows the start of its text as the snippet. In the rail an issue opens in its project.

The answer also says whether it is `confident`. Both conditions must hold:

- The nearest source by meaning is at most 0.42 in cosine distance from the query.
- It is at least 0.03 nearer than the next source.

Keyword-only search is never confident. The thresholds were measured with bge-m3 on a workspace of
about 60 issues.

Search runs in two places:

- The rail of the KB searches that workspace's KB pages and issues.
- The command palette (`Ctrl+K`) finds issues and Docs pages by meaning through the index of every
  KB the user reads. It never lists or links a KB page.

The palette adds the hits of a confident answer only. An answer that is not confident lists the
least far sources, which would push the text matches down. The palette merges the hits into its
own groups:

- issues into the open project's issues and the other projects' groups;
- Docs pages of the open project into its Docs group. The palette lists no Docs group for other
  projects, so their Docs pages are left out.

A source found both by text and by meaning is listed once. The palette finds Docs pages by text in
the words of their title and content, and lists first the pages whose title holds the whole query.

The group order is set by the first rule that applies:

1. An issue title found by text contains the query, or the query is an issue key: the issues come
   first, text matches before hits by meaning.
2. The best hit by meaning is an issue: the issues come first, hits by meaning first.
3. The best hit by meaning is a Docs page of the open project: the Docs group comes first, hits
   by meaning first.
4. A Docs page title found by text holds the query: the Docs group comes first.

The palette shows its results once every search has answered, so the order is set once.

Both places send a query once typing has paused for 500 ms, because each query calls the embedding
server.

An agent searches only its own run project and the KB, so `kb_search` never returns issues or Docs
pages of a third project, and never a private Docs page.

## The Knowledge pages

**Layout.** The Knowledge section of a workspace has the layout of Docs: a rail beside the open
screen. The rail holds Settings, search, the page tree and the Archived link. The screens are:

| Path                                      | Screen                                         |
| ----------------------------------------- | ---------------------------------------------- |
| `/workspaces/:id/knowledge`               | Settings, the home of the section              |
| `/workspaces/:id/knowledge/pages/:pageId` | A page; without `:pageId` the first root page  |
| `/workspaces/:id/knowledge/archived`      | The archived pages, with Restore and Delete    |

Everyone who reads the KB opens the workspace for it. Someone who is not its owner or an admin sees
only the Knowledge section, and on Settings only that the KB is on. Any other path of the workspace
sends them to their first team, not into the workspace. The web app reads the workspace
list, not `GET /workspaces/:id`, for them, since that route is the owner's and admins'. The api
routes of the pages are under `/knowledge/:workspaceId` for the same reason.

**Reading and editing.** A person who reads only sees the page without the editor. An editor's
changes are saved 1.5 seconds after the last keystroke, and when the title or the text loses focus.
A save on a page that changed elsewhere loads the stored page and tells the editor that the last
changes were not saved. The KB is opened from the Knowledge item of the workspace settings menu.

**Settings.** The owner and admins see:

- The switch, which only the owner changes.
- The editor list, which only the owner changes.
- Indexing status, while the KB is on: chunks, waiting and failed jobs, last error, whether the
  embedding server answers. Reindex queues every page, issue and Docs page of the workspace. Without a search
  index on the instance, one line says search is by keywords.

**Upload.** On the reading page, an editor turns files of the company's own into KB pages.

- Accepted: `.docx`, `.pdf`, `.md`, `.txt`, `.html`, `.xlsx`, `.csv`. At most 20 files and 20 MB a
  file, within the instance's storage limit.
- Each file becomes one page under the parent the uploader picks, and the file is attached to the
  page as an asset.
- The upload answers at once. An api background job converts the file; the page shows
  "converting", then the Markdown, or "failed" with the error and a Retry button.
- Converters:
  - `.docx`: `mammoth` to HTML, then HTML to Markdown with `turndown` (new dependency).
  - `.html`: `turndown`.
  - `.pdf`: `pdfToMarkdown` of chat attachments. A PDF with no text layer fails with its message.
  - `.xlsx`: every sheet as a Markdown table under its sheet name, with `exceljs`.
  - `.csv`: one Markdown table.
  - `.md`, `.txt`: as is.
- `.docx` and `.xlsx` go through the unpacked-size check of chat attachments first.
- Uploading a file with the name of a file already attached to a KB page asks whether to replace
  that page's content. The old content stays in its revisions.

The page state (converting, failed with its error, needs review) is kept in
`knowledge_page.state` and `knowledge_page.state_error`.

**Who may do what.**

| Action | Owner, admins | Editors | Other readers | Agents |
|---|---|---|---|---|
| Read pages | yes | yes | yes | with read |
| Create, edit, archive pages, upload | yes | yes | no | with read and edit |
| Delete an archived page | yes | no | no | no |
| The switch, the editor list | owner only | no | no | no |
| Indexing status, reindex | yes | no | no | no |
| Set an agent's Knowledge | when they may manage the agent | no | no | no |

Turning the KB on or off, a change of the editor list, a page delete, a reindex and an agent's
Knowledge change each write an audit log entry. Each write shows a success toast.

## What never goes into the KB

A KB page is read across the workspace, sent to the model provider of the agents that read it, and
sent to the embedding server. The KB holds how to work with someone, not data that identifies or
pays them.

**Never stored:**

- National ID, passport, tax ID and social insurance numbers of people.
- Bank account and card numbers, card security codes, e-wallet account ids.
- Passwords, API keys, tokens, private keys, recovery codes, OTPs.
- Health data, and data on religion, ethnicity, politics or sexual life.
- Salaries and personal income of staff.
- Data of a customer's own end users: their phone numbers, transactions, balances.
- Home addresses and dates of birth.

**Stored when the work needs it:** a contact's name, role, work email and work phone; contract dates
and values; a company's tax ID and the bank details printed on its invoices.

**The check.** A pattern check scans text for:

- 9 or 12 digits next to "CMND" or "CCCD";
- card numbers that pass the Luhn check;
- account numbers next to "STK", "số tài khoản" or "account";
- strings shaped like API keys and private keys.

It runs:

- in `kb_create_page` and `kb_update_page`: a match refuses the write and tells the agent why;
- on a converted upload: a match marks the page "needs review" and keeps it out of the index;
- in the indexing job, for every KB page and every issue: a match keeps the source out of the index
  and marks a KB page "needs review". This covers what people write and live editing.

The check finds patterns only. The prompt paragraph and people reviewing agent changes cover the
rest.

## Tests

- Every api test worker gets its own vector database, as it gets its own main database.
- A fake embedding server in the tests returns fixed vectors, as the fake model server of the agent
  tests does.
- Cases:
  - A person who joins a team of the workspace reads the KB; one who leaves loses it at once.
  - A reader cannot edit; an editor on the list can; removing them from the list stops it.
  - Two editors' steps on one page both apply; a save behind the session is refused; a restore
    ends the session.
  - A revision is written and restored; edits within 10 minutes coalesce.
  - An asset is served to a reader and refused to someone outside the workspace.
  - An agent with read reads and cannot write; with read and edit writes; with off gets nothing.
  - A KB tool refuses a person who may not read, and a write for a person who may not edit.
  - A change to a page or an issue is indexed; an unchanged chunk is not embedded again.
  - An archived page, a deleted source and an issue moved to another project lose their chunks.
  - Search returns nothing from a project the caller may not read.
  - Search falls back to keywords when the embedding server is down.
  - Each upload type converts; a PDF with no text layer and an oversized archive fail; Retry works.
  - A pattern match refuses an agent write and marks an upload "needs review".
  - With the KB off, every KB route answers 404.

## Build order

1. Tables, access, the switch and the editor list, page CRUD with revisions, the agent Knowledge
   setting and KB tools without vectors, the pattern check on agent writes.
2. The reading page with the editor, live editing and assets; the settings page.
3. Upload.
4. The vector database in the compose files, the Helm chart, development setup and the tests.
5. The triggers, queue and indexing job.
6. Search: `kb_search` on vectors, the search box on the reading page, indexing status.
7. Measure on real data: time of the first full index, and answers to 20 real questions.

## Risks

- **Two copies of the editor features.** Live editing, revisions and assets exist for Docs pages
  and for KB pages. A fix in one needs a check in the other.
- **Runs with no person.** A schedule run on its timer works for nobody, so its KB tools use the
  agent's access only. Whoever sets up such a schedule decides what it reads into the project. A
  status or event run is bounded by the person whose change started it. A schedule run by hand
  works for the person who runs it.
- **Agent writes.** An agent can write a wrong fact. Revisions restore it, and the page history
  shows what agents changed.
- **Model provider.** Every KB page an agent reads goes to its model provider.
- **One embedding server.** When it is down, search is keywords only and indexing waits.
- **Index lag.** A change is searchable after its job runs: seconds normally, hours during a full
  reindex.
- **Fork maintenance.** The `vectordb` service adds lines to every deploy file. It is a new service,
  so upstream changes to `db` do not conflict with it.
