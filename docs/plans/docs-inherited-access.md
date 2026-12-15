# Docs: inherited access

Scope: a Docs page's subpages follow its access. Making a page private, or sharing it with
chosen members, applies to every page below it that has no access of its own. A subpage with
access of its own uses that, more open or more closed than its parent, as in Notion and Google
Drive. A page's owner can always open it.

## The problem

Access is stored per page (`project_document.is_private`, `project_document_member`) and read per
page (`documentVisibleTo` in `modules/documents/access.ts`). Changing a page's access changes that
page only.

- A page made private keeps its subpages public. Every project member who reads Docs still opens
  them, finds them in search and in search by meaning, and gets them in agent answers.
- The rail splits pages into two trees, Pages and Private, by each page's own `isPrivate`. The
  private parent moves to Private alone; its subpages stay in Pages as top-level pages.
- The rest of the module already assumes one access per subtree: a new subpage copies its
  parent's access (`inheritedMemberIds`), a move offers only parents with the same access
  (`documentMoveParents`), and a share link covers subpages (`share_include_children`).

## Done when

- Making a page private, or changing who it is shared with, applies at once to every subpage that
  has no access of its own, at any depth. No second step.
- A subpage can have access of its own: private inside a public tree, public inside a private
  tree, or shared with other people than its parent.
- A page's owner can always open it, whatever its ancestors allow.
- The subtree stays together in the rail, under Pages or Private by the access of its top page.
- Moving a page that inherits makes it follow its new parent. A page with access of its own keeps
  it.
- Existing data keeps who may open what, except that subpages of a private page are no longer
  open to everyone (the fix).
- Every reader of the access rule (list, page, comments, live editing, mentions, notifications,
  links, share links, search, search by meaning, agents, account deletion, project copy) uses the
  resolved access.

## 1. Model

Each page has an access mode, stored in two columns, `is_private` and `access_inherit`:

| Mode | Columns | Meaning |
|---|---|---|
| `inherit` | `is_private = false`, `access_inherit = true` | the access of the nearest page above it with a mode of its own; public when there is none |
| `public` | `is_private = false`, `access_inherit = false` | every project member who reads Docs |
| `private` | `is_private = true` | the owner of that page, and the members in `project_document_member` for it |

The resolved access of a page comes from the nearest page on the chain, starting with the page
itself, whose mode is not `inherit`. That page is the access source.

A user may open a page when one of these holds:

- the access source is `public`;
- they own the access source, or are on its member list;
- they own the page itself.

Comparison:

| | This plan | Google Drive | Notion |
|---|---|---|---|
| A child follows its parent | yes | yes | yes |
| A child opened to more people than its parent | yes, by access of its own | yes | yes |
| A child closed to people its parent has | yes, by access of its own | no in My Drive | yes |
| The owner always opens their own item | yes | yes | yes |

Considered and rejected:

- Copying the parent's setting to every subpage on each change. It needs no tree walk on read,
  but pages drift apart again whenever one subpage is edited alone, and the rail split returns.
- Every page on the chain must let the user in, so a subpage can only narrow access. It cannot
  share one subpage of a private page with an extra person, which Drive and Notion allow, and an
  owner outside the parent's audience would lose their own page.

## 2. Schema (migration in `@repo/db`)

- `project_document.access_inherit boolean NOT NULL DEFAULT true`, migration `0232`.
- `is_private` keeps its meaning, so `private` pages and their member rows need no change.
- Index `(project_id, parent_id)` exists (`project_document_project_tree_idx`); the chain walk
  uses it.

The default turns every public page into `inherit`. A public page below a private page therefore
takes that page's access. No data backfill runs: the production pages were set public by hand
before the release.

## 3. Access rule (api)

`documentVisibleTo(userId)` becomes one SQL expression usable in every `where`:

```sql
project_document.owner_user_id = :user OR EXISTS (
  WITH RECURSIVE chain AS (
    SELECT start_page.id, start_page.parent_id, start_page.is_private,
      start_page.access_inherit, start_page.owner_user_id, 0 AS depth
    FROM project_document start_page WHERE start_page.id = project_document.id
    UNION ALL
    SELECT p.id, p.parent_id, p.is_private, p.access_inherit, p.owner_user_id, c.depth + 1
    FROM project_document p JOIN chain c ON p.id = c.parent_id
    WHERE c.access_inherit AND NOT c.is_private AND c.depth < 64)
  SELECT 1 FROM chain src
  WHERE (src.is_private OR NOT src.access_inherit OR src.parent_id IS NULL OR src.depth = 64)
    AND (NOT src.is_private
      OR src.owner_user_id = :user
      OR EXISTS (SELECT 1 FROM project_document_member m
                 WHERE m.document_id = src.id AND m.user_id = :user)))
```

- The walk stops at the first page with a mode of its own, so a tree of public pages costs one
  step per inheriting level only.
- Depth is capped at 64, above any real tree; a cycle cannot form (`assertValidParent`). A chain
  that reaches the cap without a mode resolves to public, as a top-level `inherit` page does.
- A page whose parent the user cannot open is a top-level page for them in the rail, as it is today
  (`visibleDocumentParentId`).
- For a caller with no person (agents, share links) only the public branch applies: the access
  source must be `public`, or `inherit` with none above.
- The rule is defined once in `documents/access.ts`, as SQL for drizzle callers and as a raw
  fragment for `knowledge/vector/search.ts`.
- Measure the list route on a project with 2,000 pages, 6 levels deep. If it is slower than 50 ms,
  resolve every page's access source once per list request with one recursive query over the
  project, and filter in memory.

Callers that read `is_private` directly move to the resolved rule:

- `documents/service.ts`: the DTO's `isPrivate` and `visibility` describe the resolved access; new
  `accessInherit` gives whether the page inherits, and `accessSourceId` the page it inherits from,
  or null.
- `documents/links.ts`, `mentions/service.ts`, `notifications/service.ts`,
  `documents/comments.ts`, `documents/collaboration.ts`, `agents/core/run-queue.ts`: through
  `documentVisibleTo`.
- `mentions/service.ts`: the audience of a mention on a private page is the access source's owner
  and members, plus the page's own owner.
- `share/service.ts`: a page opens by link only while its resolved access is public. With
  `share_include_children`, each subpage is included while its own resolved access is public.
- `knowledge/vector/search.ts`: `docVisible` uses the same rule.
- `shared/account-deletion.ts`: a deleted owner's `private` pages are deleted as today. Their
  `inherit` subpages owned by others are detached to the top level and set to `private`, owned by
  their own owners, so the deletion opens nothing.
- `projects/copy.ts`: copies both columns; a page the copying owner may not open is left out, as
  today. A copied page whose private access source stays behind becomes `private`.

## 4. Writes

- `setDocumentAccess` takes `isPrivate` and `inherit`, and the member list for `private`. It touches no
  subpage: they follow through the chain. `inherit` is accepted on any page; on a top-level page it
  means public.
- Create: a subpage is created with `inherit`. A top-level page is created with `inherit` in Pages
  and `private` in Private. `inheritedMemberIds` is removed.
- Move: a moved page keeps its own mode; an `inherit` page follows its new parent. The move dialog
  offers every parent, since the same-access filter in `documentMoveParents` goes.
- Duplicate: the copy keeps the source's mode. A copy placed away from the private page its source
  follows becomes `private`.
- Restore of an archived subtree: modes are kept.
- Who may change access: the page's owner, as today.

## 5. Web

- Rail: each top-level page goes to Pages or Private by its resolved access, and its subtree stays
  under it. A subtree never splits. `documentBranchIds` no longer compares `isPrivate`.
- Access panel (`DocumentAccessPanel`):
  - on a subpage, the first option is "Same as the page above", with the parent's access;
  - "Everyone in the project", "Private" and "Only chosen members" as today;
  - a public page below a private one says "Open to more people than the page above".
- The lock and shared badges in the rail show the resolved access, so a subpage of a private page
  shows the lock.
- Messages in `messages/en/documents.json` and the other languages.

## 6. Tests

- api, `documents` suite:
  - a page made private hides its `inherit` subpages at every depth from a member, and shows them
    to its owner and to the members it is shared with;
  - a private subpage below a public parent hides only itself and its `inherit` subpages;
  - a public subpage below a private parent opens to every Docs reader;
  - a subpage shared with someone outside its private parent's audience opens to that person;
  - the owner of a subpage below a private parent they cannot open still opens their page;
  - moving an `inherit` page under a private parent hides it; moving it out shows it again; a
    page with a mode of its own keeps it on a move;
  - comments, mentions, notifications, links, share links and live editing refuse a page hidden
    through its parent;
  - the migration maps each case of section 2, run on rows written before it.
- api, `knowledge` search: a subpage of a private page is not found by a member; a public subpage
  of a private page is.
- api, account deletion: deleting the owner of a private parent opens none of its subpages.
- web: the rail keeps a subtree together under Private; the access panel offers "Same as the
  page above" on a subpage only, and says "Open to more people than the page above" when that holds.
- Mutation checks: read only the page's own mode; walk past the first mode of its own; drop the
  owner rule; drop the depth cap.

## 7. Docs

- `docs/dev/access-model.md` gets a "Docs pages" section: the modes, the access source, the owner
  rule, what a move does, what account deletion does.
- `docs/dev/knowledge-base.md`, "Search": the private-page rule refers to it.

## Limits

- An agent reads pages whose resolved access is public only, as today.
- A page more open than its parent is visible to people who cannot open the parent. They see it
  as a top-level page, as in Drive's "Shared with me".
