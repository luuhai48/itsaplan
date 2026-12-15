// A workspace's knowledge base, an edition feature (apps/api/src/modules/knowledge): pages of
// the workspace, in no project, which its people and internal agents read and edit.
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';
import { user } from './auth';
import { aiAgent, workspace } from './app';

// A workspace with no row has never turned the knowledge base on. Turned off, the row and the
// pages stay.
export const workspaceKnowledge = pgTable('workspace_knowledge', {
  workspaceId: integer('workspace_id')
    .primaryKey()
    .references(() => workspace.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// The people besides the owner and admins who edit the pages.
export const knowledgeEditor = pgTable(
  'knowledge_editor',
  {
    workspaceId: integer('workspace_id')
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

export const knowledgePage = pgTable(
  'knowledge_page',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    parentId: integer('parent_id').references((): AnyPgColumn => knowledgePage.id, {
      onDelete: 'cascade',
    }),
    title: text('title').notNull().default(''),
    content: text('content').notNull().default(''),
    contentJson: jsonb('content_json').$type<Record<string, unknown>>(),
    icon: text('icon'),
    position: doublePrecision('position').notNull().default(0),
    version: integer('version').notNull().default(1),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    // The archived page whose archiving took this one with it; restoring that page restores it.
    archivedByAncestorId: integer('archived_by_ancestor_id').references(
      (): AnyPgColumn => knowledgePage.id,
      { onDelete: 'set null' },
    ),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    updatedByUserId: text('updated_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('knowledge_page_tree_idx').on(t.workspaceId, t.parentId, t.position, t.id),
    index('knowledge_page_parent_idx').on(t.parentId),
    index('knowledge_page_archived_by_idx').on(t.archivedByAncestorId),
    check('knowledge_page_version_check', sql`${t.version} > 0`),
  ],
);

// Filled by a trigger of migration 0229 on every page write, as project_document_revision is.
export const knowledgePageRevision = pgTable(
  'knowledge_page_revision',
  {
    id: serial('id').primaryKey(),
    pageId: integer('page_id')
      .notNull()
      .references(() => knowledgePage.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    title: text('title').notNull(),
    content: text('content').notNull(),
    contentJson: jsonb('content_json').$type<Record<string, unknown>>(),
    // A restore's revision, which a later edit never merges into.
    checkpoint: boolean('checkpoint').notNull().default(false),
    createdByUserId: text('created_by_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('knowledge_page_revision_page_version_unique').on(t.pageId, t.version)],
);

// An agent with no row has no access.
export const aiAgentKnowledge = pgTable(
  'ai_agent_knowledge',
  {
    agentId: integer('agent_id')
      .primaryKey()
      .references(() => aiAgent.id, { onDelete: 'cascade' }),
    access: text('access').notNull(),
  },
  (t) => [check('ai_agent_knowledge_access_check', sql`${t.access} IN ('read', 'edit')`)],
);

// Pages and issues whose chunks in the vector database are out of date, filled by the triggers
// of migration 0230. A source has one row however often it changes before the api indexes it.
export const knowledgeJob = pgTable(
  'knowledge_job',
  {
    sourceKind: text('source_kind').notNull(),
    sourceId: integer('source_id').notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    // While set in the future, one api replica is indexing the source.
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastError: text('last_error'),
    // Set again by each change. The replica that indexed the source deletes the row only while
    // it is unchanged, so a change made during indexing is indexed next.
    queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.sourceKind, t.sourceId] }),
    index('knowledge_job_due_idx').on(t.nextAttemptAt),
    check('knowledge_job_source_kind_check', sql`${t.sourceKind} IN ('page', 'issue', 'doc')`),
  ],
);
