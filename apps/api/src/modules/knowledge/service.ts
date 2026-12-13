import {
  aiAgent,
  aiAgentKnowledge,
  db,
  knowledgeEditor,
  knowledgePage,
  knowledgePageRevision,
  team,
  teamMember,
  user,
  workspaceKnowledge,
  workspaceManager,
} from '@repo/db';
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { HttpError, iso, likePattern } from '#shared/lib';
import { lockedWorkspaceIds } from '#shared/workspace-locks';
import { assertValidDocumentContentJson } from '#modules/documents/service';

export type KnowledgeAccess = 'off' | 'read' | 'edit';
export type KnowledgeReach = 'read' | 'edit';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const POSITION_STEP = 1024;
const SECTIONS = [
  {
    title: 'Customers',
    content:
      'One page per customer: summary, contacts, contract and renewal, services used, history, ' +
      'notes.',
  },
  {
    title: 'People',
    content:
      'One page per person: role, responsibilities, working hours, how to reach them, expertise.',
  },
  {
    title: 'Projects',
    content: 'One page per project: goal, status, owner, link to the matching project.',
  },
  {
    title: 'Processes',
    content: 'One page per process: when to use it, steps, who approves, exceptions.',
  },
];

// ---------------------------------------------------------------------------------------------
// Access

async function knowledgeEnabled(workspaceId: number): Promise<boolean> {
  const [row] = await db
    .select({ enabled: workspaceKnowledge.enabled })
    .from(workspaceKnowledge)
    .where(eq(workspaceKnowledge.workspaceId, workspaceId));
  return row?.enabled ?? false;
}

type SqlValue = string | ReturnType<typeof sql>;

const isAgentUser = (userId: SqlValue) =>
  sql`exists (select 1 from ${aiAgent} where ${aiAgent.userId} = ${userId})`;

const isWorkspaceManager = (workspaceId: number | ReturnType<typeof sql>, userId: SqlValue) =>
  sql`exists (select 1 from ${workspaceManager}
    where ${workspaceManager.workspaceId} = ${workspaceId} and ${workspaceManager.userId} = ${userId})`;

const isTeamPerson = (workspaceId: number | ReturnType<typeof sql>, userId: SqlValue) =>
  sql`exists (select 1 from ${teamMember} join ${team} on ${team.id} = ${teamMember.teamId}
    where ${team.workspaceId} = ${workspaceId} and ${teamMember.userId} = ${userId}
      and ${teamMember.role} <> 'agent')`;

// What the person may do in the workspace's knowledge base, whether it is on or not: its owner
// and admins edit, a person in one of its teams reads, and edits while on the editor list. An
// agent's bot user reaches it only through the agent's Knowledge setting, never as a person.
export async function personReach(
  workspaceId: number,
  userId: string,
): Promise<KnowledgeReach | null> {
  const [row] = await db.execute<{
    agent: boolean;
    manager: boolean;
    member: boolean;
    editor: boolean;
  }>(sql`
    select
      ${isAgentUser(userId)} as agent,
      ${isWorkspaceManager(workspaceId, userId)} as manager,
      ${isTeamPerson(workspaceId, userId)} as member,
      exists (
        select 1 from ${knowledgeEditor}
        where ${knowledgeEditor.workspaceId} = ${workspaceId} and ${knowledgeEditor.userId} = ${userId}
      ) as editor
  `);
  if (!row || row.agent) return null;
  if (row.manager) return 'edit';
  if (!row.member) return null;
  return row.editor ? 'edit' : 'read';
}

// The person's reach in an open knowledge base. 404 while it is off or they may not read it, so
// a workspace's knowledge base is not told apart from one that does not exist.
export async function requireReach(
  workspaceId: number,
  userId: string,
  wanted: KnowledgeReach = 'read',
): Promise<KnowledgeReach> {
  const reach = (await knowledgeEnabled(workspaceId))
    ? await personReach(workspaceId, userId)
    : null;
  if (!reach) throw new HttpError(404, 'Knowledge base not found');
  if (wanted === 'edit' && reach !== 'edit') {
    throw new HttpError(403, 'You may not edit the knowledge base');
  }
  return reach;
}

// The open knowledge bases the person reads, and whether they edit each.
export async function listReadableKnowledge(userId: string) {
  const rows = await db.execute<{
    workspaceId: number;
    name: string;
    canEdit: boolean;
    canDelete: boolean;
  }>(sql`
    select w.id as "workspaceId", w.name,
      ${isWorkspaceManager(sql`w.id`, userId)} as "canDelete",
      (${isWorkspaceManager(sql`w.id`, userId)} or exists (
        select 1 from ${knowledgeEditor}
        where ${knowledgeEditor.workspaceId} = w.id and ${knowledgeEditor.userId} = ${userId}
      )) as "canEdit"
    from workspace_knowledge k join workspace w on w.id = k.workspace_id
    where k.enabled
      and not ${isAgentUser(userId)}
      and (${isWorkspaceManager(sql`w.id`, userId)} or ${isTeamPerson(sql`w.id`, userId)})
    order by w.name, w.id
  `);
  const locked = await lockedWorkspaceIds();
  return rows.filter((row) => !locked.has(row.workspaceId));
}

// ---------------------------------------------------------------------------------------------
// Settings

export async function getKnowledgeSettings(workspaceId: number) {
  const editors = await db
    .select({ userId: user.id, name: user.name, email: user.email })
    .from(knowledgeEditor)
    .innerJoin(user, eq(user.id, knowledgeEditor.userId))
    .where(eq(knowledgeEditor.workspaceId, workspaceId))
    .orderBy(asc(user.name), asc(user.id));
  return { enabled: await knowledgeEnabled(workspaceId), editors };
}

// Turning it on while it holds no page writes the four section pages.
export async function setKnowledgeEnabled(
  workspaceId: number,
  enabled: boolean,
  actorUserId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const created = await tx
      .insert(workspaceKnowledge)
      .values({ workspaceId, enabled })
      .onConflictDoNothing()
      .returning({ workspaceId: workspaceKnowledge.workspaceId });
    if (created.length === 0) {
      await tx
        .update(workspaceKnowledge)
        .set({ enabled })
        .where(eq(workspaceKnowledge.workspaceId, workspaceId));
    }
    const seeded = await tx.$count(knowledgePage, eq(knowledgePage.workspaceId, workspaceId));
    if (!enabled || seeded > 0) return;
    await tx.insert(knowledgePage).values(
      SECTIONS.map((section, index) => ({
        workspaceId,
        title: section.title,
        content: section.content,
        position: (index + 1) * POSITION_STEP,
        createdByUserId: actorUserId,
        updatedByUserId: actorUserId,
      })),
    );
  });
}

// The list as asked, without the owner and admins, who edit anyway. Someone who is in no team
// of the workspace, or is an agent's bot user, is refused.
export async function setKnowledgeEditors(workspaceId: number, userIds: string[]): Promise<void> {
  const ids = [...new Set(userIds)];
  const rows =
    ids.length === 0
      ? []
      : await db.execute<{ id: string; manager: boolean; person: boolean }>(sql`
          select u.id,
            ${isWorkspaceManager(workspaceId, sql`u.id`)} as manager,
            (${isTeamPerson(workspaceId, sql`u.id`)} and not ${isAgentUser(sql`u.id`)}) as person
          from "user" u where u.id in ${ids}
        `);
  if (rows.length !== ids.length || rows.some((row) => !row.manager && !row.person)) {
    throw new HttpError(400, 'An editor must be a person of the workspace');
  }
  const wanted = rows.filter((row) => !row.manager).map((row) => row.id);
  await db.transaction(async (tx) => {
    await tx.delete(knowledgeEditor).where(eq(knowledgeEditor.workspaceId, workspaceId));
    if (wanted.length > 0) {
      await tx.insert(knowledgeEditor).values(wanted.map((userId) => ({ workspaceId, userId })));
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Pages

type PageRow = typeof knowledgePage.$inferSelect;

function pageSummary(row: PageRow) {
  return {
    id: row.id,
    parentId: row.parentId,
    title: row.title,
    icon: row.icon,
    position: row.position,
    archivedAt: row.archivedAt ? iso(row.archivedAt) : null,
    updatedAt: iso(row.updatedAt),
  };
}

export async function listPages(workspaceId: number, archived = false) {
  const rows = await db
    .select()
    .from(knowledgePage)
    .where(
      and(
        eq(knowledgePage.workspaceId, workspaceId),
        archived ? isNotNull(knowledgePage.archivedAt) : isNull(knowledgePage.archivedAt),
      ),
    )
    .orderBy(asc(knowledgePage.position), asc(knowledgePage.id));
  return rows.map(pageSummary);
}

export async function getPage(workspaceId: number, pageId: number) {
  const [row] = await db
    .select({ page: knowledgePage, updatedByName: user.name })
    .from(knowledgePage)
    .leftJoin(user, eq(user.id, knowledgePage.updatedByUserId))
    .where(and(eq(knowledgePage.id, pageId), eq(knowledgePage.workspaceId, workspaceId)));
  if (!row) throw new HttpError(404, 'Page not found');
  const { page } = row;
  return {
    ...pageSummary(page),
    content: page.content,
    contentJson: page.contentJson,
    version: page.version,
    updatedByUserId: page.updatedByUserId,
    updatedByName: row.updatedByName,
    createdAt: iso(page.createdAt),
  };
}

// Writers of one workspace's tree take this lock, so two moves cannot make a cycle together.
async function lockTree(tx: Transaction, workspaceId: number): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('knowledge_tree'), ${workspaceId})`);
}

async function subtreeIds(tx: Transaction, pageId: number): Promise<number[]> {
  const rows = await tx.execute<{ id: number }>(sql`
    with recursive tree as (
      select id from knowledge_page where id = ${pageId}
      union all
      select p.id from knowledge_page p join tree on p.parent_id = tree.id
    )
    select id from tree
  `);
  return rows.map((row) => row.id);
}

async function assertParent(
  tx: Transaction,
  workspaceId: number,
  parentId: number | null,
  pageId: number | null,
): Promise<void> {
  if (parentId === null) return;
  const [parent] = await tx
    .select({ archivedAt: knowledgePage.archivedAt })
    .from(knowledgePage)
    .where(and(eq(knowledgePage.id, parentId), eq(knowledgePage.workspaceId, workspaceId)));
  if (!parent || parent.archivedAt) throw new HttpError(400, 'The parent page was not found');
  if (pageId !== null && (await subtreeIds(tx, pageId)).includes(parentId)) {
    throw new HttpError(400, 'A page cannot move under itself or one of its subpages');
  }
}

async function nextPosition(tx: Transaction, workspaceId: number, parentId: number | null) {
  const [row] = await tx
    .select({ value: sql<number>`coalesce(max(${knowledgePage.position}), 0) + ${POSITION_STEP}` })
    .from(knowledgePage)
    .where(
      and(
        eq(knowledgePage.workspaceId, workspaceId),
        parentId === null ? isNull(knowledgePage.parentId) : eq(knowledgePage.parentId, parentId),
      ),
    );
  return Number(row!.value);
}

interface PageInput {
  title?: string;
  content?: string;
  contentJson?: Record<string, unknown> | null;
  icon?: string | null;
  parentId?: number | null;
  position?: number;
}

function assertPosition(position: number | undefined): void {
  if (position !== undefined && !Number.isFinite(position)) {
    throw new HttpError(400, 'The position must be a finite number');
  }
}

export async function createPage(workspaceId: number, userId: string, input: PageInput) {
  assertValidDocumentContentJson(input.contentJson);
  assertPosition(input.position);
  const parentId = input.parentId ?? null;
  const id = await db.transaction(async (tx) => {
    await lockTree(tx, workspaceId);
    await assertParent(tx, workspaceId, parentId, null);
    const [row] = await tx
      .insert(knowledgePage)
      .values({
        workspaceId,
        parentId,
        title: input.title ?? '',
        content: input.content ?? '',
        contentJson: input.contentJson ?? null,
        icon: input.icon ?? null,
        position: input.position ?? (await nextPosition(tx, workspaceId, parentId)),
        createdByUserId: userId,
        updatedByUserId: userId,
      })
      .returning({ id: knowledgePage.id });
    return row!.id;
  });
  return getPage(workspaceId, id);
}

// A write names the version it was made on; one made on an older version is refused, so a page
// changed by someone else is read again first. Markdown sent without editor JSON clears the JSON,
// which the editor then builds from the Markdown.
export async function updatePage(
  workspaceId: number,
  pageId: number,
  userId: string,
  input: PageInput & { version: number },
) {
  assertValidDocumentContentJson(input.contentJson);
  assertPosition(input.position);
  await db.transaction(async (tx) => {
    // Only a move can make a cycle; the row lock orders saves to one page.
    if (input.parentId !== undefined) await lockTree(tx, workspaceId);
    const [current] = await tx
      .select()
      .from(knowledgePage)
      .where(and(eq(knowledgePage.id, pageId), eq(knowledgePage.workspaceId, workspaceId)))
      .for('update');
    if (!current) throw new HttpError(404, 'Page not found');
    if (current.archivedAt) throw new HttpError(409, 'This page is archived');
    if (current.version !== input.version) {
      throw new HttpError(409, 'This page changed elsewhere. Read it again before saving.');
    }
    if (input.parentId !== undefined) await assertParent(tx, workspaceId, input.parentId, pageId);
    const moved = input.parentId !== undefined && input.parentId !== current.parentId;
    let contentJson = input.contentJson;
    if (contentJson === undefined && input.content !== undefined) contentJson = null;
    let position = input.position;
    if (position === undefined && moved) {
      position = await nextPosition(tx, workspaceId, input.parentId ?? null);
    }
    await tx
      .update(knowledgePage)
      .set({
        title: input.title,
        content: input.content,
        contentJson,
        icon: input.icon,
        parentId: input.parentId,
        position,
        version: sql`${knowledgePage.version} + 1`,
        updatedByUserId: userId,
        updatedAt: sql`now()`,
      })
      .where(eq(knowledgePage.id, pageId));
  });
  return getPage(workspaceId, pageId);
}

// Archiving a page archives its live subpages with it, marked with the page's id. Restoring a page
// restores the subpages under it that were archived with it, or with the ancestor it was archived
// with.
export async function setPageArchived(
  workspaceId: number,
  pageId: number,
  userId: string,
  archived: boolean,
) {
  await db.transaction(async (tx) => {
    await lockTree(tx, workspaceId);
    const [current] = await tx
      .select()
      .from(knowledgePage)
      .where(and(eq(knowledgePage.id, pageId), eq(knowledgePage.workspaceId, workspaceId)))
      .for('update');
    if (!current) throw new HttpError(404, 'Page not found');
    if (archived === (current.archivedAt !== null)) return;
    const written = {
      updatedByUserId: userId,
      updatedAt: sql`now()`,
      version: sql`${knowledgePage.version} + 1`,
    };
    if (archived) {
      const descendants = (await subtreeIds(tx, pageId)).filter((id) => id !== pageId);
      await tx
        .update(knowledgePage)
        .set({ archivedAt: sql`now()`, archivedByAncestorId: null, ...written })
        .where(eq(knowledgePage.id, pageId));
      if (descendants.length > 0) {
        await tx
          .update(knowledgePage)
          .set({ archivedAt: sql`now()`, archivedByAncestorId: pageId, ...written })
          .where(and(inArray(knowledgePage.id, descendants), isNull(knowledgePage.archivedAt)));
      }
      return;
    }
    // A page whose parent is still archived comes back at the top level.
    const [parent] = current.parentId
      ? await tx
          .select({ archivedAt: knowledgePage.archivedAt })
          .from(knowledgePage)
          .where(eq(knowledgePage.id, current.parentId))
      : [];
    await tx
      .update(knowledgePage)
      .set({
        archivedAt: null,
        archivedByAncestorId: null,
        ...(parent?.archivedAt ? { parentId: null } : {}),
        ...written,
      })
      .where(eq(knowledgePage.id, pageId));
    const batch = current.archivedByAncestorId ?? pageId;
    const descendants = (await subtreeIds(tx, pageId)).filter((id) => id !== pageId);
    if (descendants.length > 0) {
      await tx
        .update(knowledgePage)
        .set({ archivedAt: null, archivedByAncestorId: null, ...written })
        .where(
          and(
            inArray(knowledgePage.id, descendants),
            eq(knowledgePage.archivedByAncestorId, batch),
          ),
        );
    }
  });
  return getPage(workspaceId, pageId);
}

// Only an archived page is deleted, with its subpages.
export async function deletePage(workspaceId: number, pageId: number): Promise<void> {
  await db.transaction(async (tx) => {
    await lockTree(tx, workspaceId);
    const [current] = await tx
      .select({ archivedAt: knowledgePage.archivedAt })
      .from(knowledgePage)
      .where(and(eq(knowledgePage.id, pageId), eq(knowledgePage.workspaceId, workspaceId)));
    if (!current) throw new HttpError(404, 'Page not found');
    if (!current.archivedAt) throw new HttpError(409, 'Archive the page before deleting it');
    await tx.delete(knowledgePage).where(eq(knowledgePage.id, pageId));
  });
}

// ---------------------------------------------------------------------------------------------
// Revisions

async function assertPageOf(workspaceId: number, pageId: number): Promise<void> {
  const found = await db.$count(
    knowledgePage,
    and(eq(knowledgePage.id, pageId), eq(knowledgePage.workspaceId, workspaceId)),
  );
  if (!found) throw new HttpError(404, 'Page not found');
}

export async function listRevisions(workspaceId: number, pageId: number) {
  await assertPageOf(workspaceId, pageId);
  const rows = await db
    .select({
      id: knowledgePageRevision.id,
      version: knowledgePageRevision.version,
      title: knowledgePageRevision.title,
      createdByUserId: knowledgePageRevision.createdByUserId,
      createdByName: user.name,
      createdAt: knowledgePageRevision.createdAt,
    })
    .from(knowledgePageRevision)
    .leftJoin(user, eq(user.id, knowledgePageRevision.createdByUserId))
    .where(eq(knowledgePageRevision.pageId, pageId))
    .orderBy(desc(knowledgePageRevision.version));
  return rows.map((row) => ({ ...row, createdAt: iso(row.createdAt) }));
}

export async function getRevision(workspaceId: number, pageId: number, revisionId: number) {
  await assertPageOf(workspaceId, pageId);
  const [row] = await db
    .select()
    .from(knowledgePageRevision)
    .where(and(eq(knowledgePageRevision.id, revisionId), eq(knowledgePageRevision.pageId, pageId)));
  if (!row) throw new HttpError(404, 'Revision not found');
  return {
    id: row.id,
    version: row.version,
    title: row.title,
    content: row.content,
    contentJson: row.contentJson,
    createdByUserId: row.createdByUserId,
    createdAt: iso(row.createdAt),
  };
}

// A restore is a new version with the revision's text, kept as a revision of its own.
export async function restoreRevision(
  workspaceId: number,
  pageId: number,
  revisionId: number,
  userId: string,
) {
  const revision = await getRevision(workspaceId, pageId, revisionId);
  await db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.knowledge_checkpoint', 'true', true)`);
    const [row] = await tx
      .update(knowledgePage)
      .set({
        title: revision.title,
        content: revision.content,
        contentJson: revision.contentJson,
        version: sql`${knowledgePage.version} + 1`,
        updatedByUserId: userId,
        updatedAt: sql`now()`,
      })
      .where(and(eq(knowledgePage.id, pageId), isNull(knowledgePage.archivedAt)))
      .returning({ id: knowledgePage.id });
    if (!row) throw new HttpError(409, 'This page is archived');
  });
  return getPage(workspaceId, pageId);
}

// ---------------------------------------------------------------------------------------------
// Search

const SEARCH_WORDS = 8;
const SEARCH_RESULTS = 8;
const SNIPPET_LENGTH = 600;

// The live pages that match the most words of the query, by title and text. Words of fewer than
// three letters are left out, so a question still matches its subject.
export async function searchPages(workspaceId: number, query: string) {
  const words = [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^\p{L}\p{N}-]+/u)
        .filter((word) => word.length >= 3),
    ),
  ].slice(0, SEARCH_WORDS);
  if (words.length === 0) return [];
  const matches = words.map((word) =>
    or(
      ilike(knowledgePage.title, likePattern(word)),
      ilike(knowledgePage.content, likePattern(word)),
    ),
  );
  const score = sql<number>`(${sql.join(
    matches.map((match) => sql`(case when ${match} then 1 else 0 end)`),
    sql` + `,
  )})`;
  const rows = await db
    .select({ id: knowledgePage.id, title: knowledgePage.title, content: knowledgePage.content })
    .from(knowledgePage)
    .where(
      and(
        eq(knowledgePage.workspaceId, workspaceId),
        isNull(knowledgePage.archivedAt),
        or(...matches),
      ),
    )
    .orderBy(desc(score), desc(knowledgePage.updatedAt))
    .limit(SEARCH_RESULTS);
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    snippet: row.content.slice(0, SNIPPET_LENGTH),
  }));
}

// ---------------------------------------------------------------------------------------------
// Agents

export async function getAgentKnowledge(agentId: number): Promise<KnowledgeAccess> {
  const [row] = await db
    .select({ access: aiAgentKnowledge.access })
    .from(aiAgentKnowledge)
    .where(eq(aiAgentKnowledge.agentId, agentId));
  return (row?.access as KnowledgeAccess | undefined) ?? 'off';
}

export async function setAgentKnowledge(agentId: number, access: KnowledgeAccess): Promise<void> {
  if (access === 'off') {
    await db.delete(aiAgentKnowledge).where(eq(aiAgentKnowledge.agentId, agentId));
    return;
  }
  await db
    .insert(aiAgentKnowledge)
    .values({ agentId, access })
    .onConflictDoUpdate({ target: aiAgentKnowledge.agentId, set: { access } });
}

// The open knowledge base an agent of the team reaches, with its access, or null.
export async function agentKnowledgeBase(
  agentId: number,
  teamId: number,
): Promise<{ workspaceId: number; access: KnowledgeReach } | null> {
  const access = await getAgentKnowledge(agentId);
  if (access === 'off') return null;
  const [row] = await db
    .select({ workspaceId: team.workspaceId })
    .from(team)
    .innerJoin(workspaceKnowledge, eq(workspaceKnowledge.workspaceId, team.workspaceId))
    .where(and(eq(team.id, teamId), eq(workspaceKnowledge.enabled, true)));
  return row ? { workspaceId: row.workspaceId, access } : null;
}
