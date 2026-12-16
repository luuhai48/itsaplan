import { t } from 'elysia';
import { CrossProjectIssueHitResponse } from '#modules/issues/model';

export const KnowledgeAccess = t.UnionEnum(['off', 'read', 'edit']);

export const KnowledgeSettingsResponse = t.Object({
  enabled: t.Boolean(),
  editors: t.Array(t.Object({ userId: t.String(), name: t.String(), email: t.String() })),
});

export const KnowledgeEnabledBody = t.Object({ enabled: t.Boolean() });

export const KnowledgeEditorsBody = t.Object({
  userIds: t.Array(t.String(), { maxItems: 500 }),
});

export const ReadableKnowledgeResponse = t.Array(
  t.Object({
    workspaceId: t.Number(),
    name: t.String(),
    canEdit: t.Boolean(),
    canDelete: t.Boolean(),
  }),
);

export const pageParams = t.Object({ workspaceId: t.Numeric(), pageId: t.Numeric() });

export const revisionParams = t.Object({
  workspaceId: t.Numeric(),
  pageId: t.Numeric(),
  revisionId: t.Numeric(),
});

export const PageListQuery = t.Object({
  archived: t.Optional(t.BooleanString({ description: 'The archived pages instead.' })),
});

export const PageSearchQuery = t.Object({ q: t.String({ minLength: 1, maxLength: 500 }) });

const PageSummaryFields = {
  id: t.Number(),
  parentId: t.Nullable(t.Number()),
  title: t.String(),
  icon: t.Nullable(t.String()),
  position: t.Number(),
  archivedAt: t.Nullable(t.String()),
  updatedAt: t.String(),
};

export const PageSummary = t.Object(PageSummaryFields);

export const PageResponse = t.Object({
  ...PageSummaryFields,
  content: t.String(),
  contentJson: t.Nullable(t.Any()),
  version: t.Number(),
  updatedByUserId: t.Nullable(t.String()),
  updatedByName: t.Nullable(t.String()),
  createdAt: t.String(),
});

export const CreatePageBody = t.Object({
  title: t.Optional(t.String({ maxLength: 255 })),
  content: t.Optional(t.String({ maxLength: 250_000 })),
  contentJson: t.Optional(t.Nullable(t.Any())),
  icon: t.Optional(t.Nullable(t.String({ maxLength: 64 }))),
  parentId: t.Optional(t.Nullable(t.Integer({ minimum: 1 }))),
  position: t.Optional(t.Number()),
});

export const UpdatePageBody = t.Object({
  ...t.Partial(CreatePageBody).properties,
  version: t.Integer({ minimum: 1, description: 'The version the change was made on.' }),
});

export const ArchivePageBody = t.Object({ archived: t.Boolean() });

export const PageSearchResponse = t.Object({
  hits: t.Array(
    t.Object({
      kind: t.Union([t.Literal('page'), t.Literal('issue'), t.Literal('doc')]),
      id: t.Number(),
      title: t.String(),
      snippet: t.String(),
      issueKey: t.Nullable(t.String()),
      url: t.Nullable(t.String({ description: 'The web page of the hit. Give it as the link.' })),
    }),
  ),
  confident: t.Boolean({
    description: 'The best hit is a clear match by meaning, well ahead of the next one.',
  }),
});

export const PaletteSearchResponse = t.Object({
  issues: t.Array(CrossProjectIssueHitResponse),
  documents: t.Array(
    t.Object({
      id: t.Number(),
      title: t.String(),
      icon: t.Nullable(t.String()),
      isPrivate: t.Boolean(),
      projectId: t.Number(),
    }),
  ),
  confident: t.Boolean({
    description: 'The best hit is a clear match by meaning, well ahead of the next one.',
  }),
  firstKind: t.Nullable(t.Union([t.Literal('issue'), t.Literal('doc')])),
});

export const IndexStatusResponse = t.Object({
  chunks: t.Number(),
  waiting: t.Number(),
  failed: t.Number(),
  lastError: t.Nullable(t.String()),
  embeddingServer: t.Union([t.Literal('up'), t.Literal('down'), t.Literal('off')]),
});

export const RevisionSummary = t.Object({
  id: t.Number(),
  version: t.Number(),
  title: t.String(),
  createdByUserId: t.Nullable(t.String()),
  createdByName: t.Nullable(t.String()),
  createdAt: t.String(),
});

export const RevisionResponse = t.Object({
  id: t.Number(),
  version: t.Number(),
  title: t.String(),
  content: t.String(),
  contentJson: t.Nullable(t.Any()),
  createdByUserId: t.Nullable(t.String()),
  createdAt: t.String(),
});

export const AgentKnowledgeBody = t.Object({ access: KnowledgeAccess });

export const AgentKnowledgeResponse = t.Object({ access: KnowledgeAccess });
