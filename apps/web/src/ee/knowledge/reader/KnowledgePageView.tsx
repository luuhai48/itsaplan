'use client';

import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { useTranslations } from 'next-intl';
import { Skeleton } from '@/components/ui/skeleton';
import DocumentMarkdownEditor from '@/features/documents/components/DocumentMarkdownEditor';
import DocumentPageTitle from '@/features/documents/components/page/DocumentPageTitle';
import { ApiError } from '@/lib/api/core/client';
import { formatDateTime } from '@/utils/dates';
import { useKnowledgePage, useUpdateKnowledgePage } from '../useKnowledgePages';
import KnowledgePageMenu from './KnowledgePageMenu';
import KnowledgeTopBar from './KnowledgeTopBar';

const SAVE_DELAY_MS = 1500;

type Draft = {
  title?: string;
  icon?: string | null;
  content?: string;
  contentJson?: Record<string, unknown>;
};

// One page. An editor's changes are saved a moment after they stop typing, on the version the
// page was read at; a page saved elsewhere in between is read again, with a notice. A version
// stored by anything else (archive, a restore, a refetch) replaces what the editor shows while
// it holds no unsaved change.
export default function KnowledgePageView({
  workspaceId,
  pageId,
  canEdit,
  canDelete,
}: {
  workspaceId: number;
  pageId: number;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const t = useTranslations('zuna.knowledge');
  const { data: page, isError, refetch } = useKnowledgePage(workspaceId, pageId);
  const update = useUpdateKnowledgePage(workspaceId, pageId);
  const [title, setTitle] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [conflict, setConflict] = useState(false);
  const draft = useRef<Draft>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const version = useRef<number | null>(null);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const inFlight = useRef(false);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const [editor, setEditor] = useState<Editor | null>(null);

  if (page && version.current === null) version.current = page.version;
  const editable = canEdit && page !== undefined && page.archivedAt === null;

  // Saves run one after another, so each one sends the version the one before it stored.
  function flush() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    saving.current = saving.current.then(save);
    return saving.current;
  }

  async function save() {
    const changes = draft.current;
    if (version.current === null || Object.keys(changes).length === 0) return;
    draft.current = {};
    inFlight.current = true;
    try {
      const saved = await update.mutateAsync({ ...changes, version: version.current });
      version.current = saved.version;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        // What was typed meanwhile is based on the refused text, so it goes too.
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        draft.current = {};
        version.current = (await refetch()).data?.version ?? null;
        setTitle(null);
        setRevision((value) => value + 1);
        setConflict(true);
        return;
      }
      draft.current = { ...changes, ...draft.current };
    } finally {
      inFlight.current = false;
    }
  }

  const storedVersion = page?.version;
  useEffect(() => {
    if (storedVersion === undefined || storedVersion === version.current) return;
    if (inFlight.current || Object.keys(draft.current).length > 0) return;
    version.current = storedVersion;
    setTitle(null);
    setRevision((value) => value + 1);
  }, [storedVersion]);

  function change(next: Draft) {
    draft.current = { ...draft.current, ...next };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
  }

  // What is typed is saved when the page is left.
  useEffect(() => () => void flush(), []); // eslint-disable-line react-hooks/exhaustive-deps

  if (isError && !page) {
    return <p className="p-10 text-sm text-muted-foreground">{t('pageNotFound')}</p>;
  }
  if (!page) return <Skeleton className="m-10 h-40" />;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <KnowledgeTopBar workspaceId={workspaceId} current={page.title.trim() || t('untitled')}>
        <KnowledgePageMenu
          workspaceId={workspaceId}
          page={page}
          canEdit={canEdit}
          canDelete={canDelete}
          onBeforeChange={flush}
        />
      </KnowledgeTopBar>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <article className="mx-auto w-full max-w-3xl px-[clamp(16px,3vw,40px)] pt-10 pb-40">
          {conflict && (
            <p className="mb-6 rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
              {t('conflict')}
            </p>
          )}
          {page.archivedAt && (
            <p className="mb-6 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
              {t('archivedNotice')}
            </p>
          )}
          <DocumentPageTitle
            ref={titleRef}
            title={title ?? page.title}
            icon={page.icon}
            canEdit={editable}
            editable={editable}
            onChange={(value) => {
              setTitle(value);
              change({ title: value });
            }}
            onSave={() => void flush()}
            onSubmit={() => editor?.commands.focus('start')}
            onIconChange={(icon) => {
              draft.current = { ...draft.current, icon };
              void flush();
            }}
          >
            <p className="text-xs text-muted-foreground">
              {page.updatedByName
                ? t('updatedBy', { name: page.updatedByName, at: formatDateTime(page.updatedAt) })
                : formatDateTime(page.updatedAt)}
            </p>
          </DocumentPageTitle>
          <DocumentMarkdownEditor
            key={`${page.id}:${revision}`}
            defaultValue={page.content}
            defaultJson={page.contentJson}
            editable={editable}
            placeholder={t('contentPlaceholder')}
            onReady={setEditor}
            onChange={({ markdown, json }) =>
              change({ content: markdown, contentJson: json as Record<string, unknown> })
            }
            onBlur={() => void flush()}
          />
        </article>
      </div>
    </div>
  );
}
