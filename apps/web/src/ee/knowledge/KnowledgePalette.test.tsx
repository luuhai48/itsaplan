import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { JSDOM } from 'jsdom';
import { ShellCtx, type ShellContext } from '@/context/shellContext';
import palette from '../../../messages/en/palette.json';
import common from '../../../messages/en/common.json';
import documents from '../../../messages/en/documents.json';
import { cloudMessages } from '../messages';
import { readableKnowledgeKey } from './useKnowledge';

const replacedGlobals = [
  'window',
  'document',
  'navigator',
  'Node',
  'NodeFilter',
  'DocumentFragment',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'SVGElement',
  'ShadowRoot',
  'Event',
  'CustomEvent',
  'MouseEvent',
  'KeyboardEvent',
  'MutationObserver',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'ResizeObserver',
  'localStorage',
  'fetch',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

const hit = {
  sequenceNumber: 1,
  columnId: 1,
  typeId: null,
  initiativeId: null,
  cycleId: null,
  parentId: null,
  column: { name: 'Todo', stateType: 'unstarted', color: '#6b7280' },
  assigneeUserId: null,
  assignee: null,
  delegateUserId: null,
  priority: null,
  dueDate: null,
  labelIds: [],
  archived: false,
  source: null,
  snippet: null,
};
const currentHit = { ...hit, id: 1, identifier: 'MKT-1', title: 'Launch plan' };
const otherHit = {
  ...hit,
  id: 2,
  identifier: 'OPS-1',
  title: 'Launch runbook',
  projectId: 2,
  projectRef: 'eng.OPS',
  projectKey: 'OPS',
  projectName: 'Operations',
  teamName: 'Engineering',
};

let dom: JSDOM;
let root: Root;
let client: QueryClient;
let requests: URL[];
let initiativeHits: unknown[];
let currentHits: unknown[];
let held: Promise<void> | null;
let heldCurrent: Promise<void> | null;
let knowledge: {
  issues: unknown[];
  documents: unknown[];
  confident: boolean;
  firstKind: 'issue' | 'doc' | null;
};
let documentHits: unknown[];
let heldKnowledge: Promise<void> | null;
let originalGlobalDescriptors: Map<string, PropertyDescriptor | undefined>;

const headings = () =>
  [...document.querySelectorAll('[cmdk-group-heading]')].map((el) => el.textContent);
const otherRows = () =>
  [...document.querySelectorAll('[cmdk-item][data-value^="other-issue-hit:"]')].map(
    (el) => el.textContent,
  );
const issueRows = () =>
  [...document.querySelectorAll('[cmdk-item][data-value^="issue-hit:"]')].map(
    (el) => el.textContent,
  );

async function settle(ms = 0) {
  await act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
}

// `withDocuments` opens the project with Docs on, as a member who reads them.
async function render(project: { key: string; id: number } | null, withDocuments = false) {
  const { default: CommandPalette } = await import('@/components/layout/CommandPalette');
  const shell = withDocuments
    ? ({
        project: {
          project: { id: project!.id, ref: project!.key, documentsEnabled: true },
          viewer: { role: 'owner' },
          permissions: {},
        },
      } as unknown as ShellContext)
    : null;
  await act(async () =>
    root.render(
      <AppRouterContext.Provider value={{ push() {}, prefetch() {} } as never}>
        <QueryClientProvider client={client}>
          <NextIntlClientProvider
            locale="en"
            messages={{ ...cloudMessages, palette, common, documents }}
            timeZone="UTC"
          >
            <ShellCtx.Provider value={shell}>
              <CommandPalette
                open
                onOpenChange={() => {}}
                sections={[]}
                currentProjectKey={project?.key ?? null}
                currentProjectId={project?.id ?? null}
                onOpenIssue={() => {}}
              />
            </ShellCtx.Provider>
          </NextIntlClientProvider>
        </QueryClientProvider>
      </AppRouterContext.Provider>,
    ),
  );
  await settle();
}

// Types into the search input the way React sees a keystroke, then waits out the
// palette's debounce and the requests it sends.
async function type(value: string) {
  const input = document.querySelector<HTMLInputElement>('[cmdk-input]')!;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  await settle(300);
  await settle(20);
}

beforeEach(async () => {
  originalGlobalDescriptors = new Map(
    replacedGlobals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
  );
  dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://example.test/eng/MKT',
    pretendToBeVisual: true,
  });
  for (const name of replacedGlobals) {
    if (name in dom.window) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        value: dom.window[name as keyof typeof dom.window],
      });
    }
  }
  requests = [];
  held = null;
  heldCurrent = null;
  initiativeHits = [];
  currentHits = [currentHit];
  heldKnowledge = null;
  knowledge = { issues: [], documents: [], confident: false, firstKind: null };
  documentHits = [];
  Object.defineProperties(globalThis, {
    getComputedStyle: { configurable: true, value: dom.window.getComputedStyle.bind(dom.window) },
    requestAnimationFrame: {
      configurable: true,
      value: dom.window.requestAnimationFrame.bind(dom.window),
    },
    cancelAnimationFrame: {
      configurable: true,
      value: dom.window.cancelAnimationFrame.bind(dom.window),
    },
    ResizeObserver: {
      configurable: true,
      value: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    },
    fetch: {
      configurable: true,
      value: async (input: string | URL) => {
        const url = new URL(String(input));
        requests.push(url);
        if (url.pathname === '/knowledge/2/palette-search') {
          await heldKnowledge;
          return Response.json(knowledge);
        }
        if (url.pathname === '/issues/search') {
          await held;
          return Response.json([otherHit]);
        }
        if (url.pathname.endsWith('/issues/search')) {
          await heldCurrent;
          return Response.json(currentHits);
        }
        if (url.pathname === '/initiatives/search') return Response.json(initiativeHits);
        if (url.pathname.endsWith('/documents')) return Response.json(documentHits);
        return Response.json(null);
      },
    },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
  });
  Object.defineProperty(window, '__ITSAPLAN_ENV__', {
    value: { apiUrl: 'https://api.test', privacyUrl: '', termsUrl: '' },
  });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(readableKnowledgeKey, [
    { workspaceId: 2, name: 'Hub', canEdit: false, canDelete: false },
  ]);
  const { createRoot } = await import('react-dom/client');
  root = createRoot(document.querySelector('#root')!);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  // Better Auth's stores dispose their browser listeners one second after unmount.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  dom.window.close();
  for (const [name, descriptor] of originalGlobalDescriptors) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

// Waits out the knowledge search, which waits longer for typing to pause than the issues.
async function search(value: string) {
  await type(value);
  await settle(250);
  await settle(20);
}

// HUB-32 of the open project and OPS-9 of another, found by meaning.
const drift = {
  ...otherHit,
  id: 32,
  identifier: 'MKT-32',
  title: 'Daily totals use UTC',
  projectId: 1,
  projectKey: 'MKT',
};
const otherDrift = {
  ...otherHit,
  id: 9,
  identifier: 'OPS-9',
  title: 'Cron runs at the wrong hour',
};

describe('CommandPalette search by meaning', () => {
  it('puts a clear match first in the issue groups, with no group of its own', async () => {
    knowledge = { ...knowledge, issues: [drift, otherDrift], confident: true, firstKind: 'issue' };
    await render({ key: 'eng.MKT', id: 1 });
    await search('giờ bị lệch');
    assert.deepEqual(headings(), ['Issues', 'Engineering / OperationsOPS']);
    assert.deepEqual(issueRows(), ['Daily totals use UTCMKT-32', 'Launch planMKT-1']);
    assert.deepEqual(otherRows(), ['Cron runs at the wrong hourOPS-9', 'Launch runbookOPS-1']);
  });

  it('lists an issue found both ways once', async () => {
    knowledge = {
      ...knowledge,
      issues: [{ ...drift, ...currentHit }],
      confident: true,
      firstKind: 'issue',
    };
    await render({ key: 'eng.MKT', id: 1 });
    await search('the plan for going live');
    assert.deepEqual(issueRows(), ['Launch planMKT-1']);
  });

  it('keeps the text matches first when an issue title holds the query', async () => {
    knowledge = { ...knowledge, issues: [drift], confident: true, firstKind: 'issue' };
    await render({ key: 'eng.MKT', id: 1 });
    await search('launch');
    assert.deepEqual(issueRows(), ['Launch planMKT-1', 'Daily totals use UTCMKT-32']);
  });

  it('adds nothing when the match by meaning is not clear', async () => {
    knowledge = { ...knowledge, issues: [drift, otherDrift], firstKind: 'issue' };
    await render({ key: 'eng.MKT', id: 1 });
    await search('giờ bị lệch');
    assert.deepEqual(issueRows(), ['Launch planMKT-1']);
    assert.deepEqual(otherRows(), ['Launch runbookOPS-1']);
  });

  const doc = (id: number, title: string) => ({
    id,
    title,
    icon: null,
    parentId: null,
    position: id,
    isPrivate: false,
    isFavorite: false,
  });
  const documentRows = () =>
    [...document.querySelectorAll('[cmdk-item][data-value^="document-hit:"]')].map(
      (el) => el.textContent,
    );

  it('puts the documents first when a document of the open project is the clear match', async () => {
    documentHits = [doc(2, 'Engineering handbook')];
    knowledge = {
      ...knowledge,
      issues: [drift],
      documents: [
        { ...doc(7, 'Release process'), projectId: 1 },
        { ...doc(8, 'Ops'), projectId: 2 },
      ],
      confident: true,
      firstKind: 'doc',
    };
    await render({ key: 'eng.MKT', id: 1 }, true);
    await search('cách phát hành');
    assert.deepEqual(headings(), ['Docs', 'Issues', 'Engineering / OperationsOPS']);
    assert.deepEqual(documentRows(), ['Release process', 'Engineering handbook']);
    assert.deepEqual(issueRows(), ['Launch planMKT-1', 'Daily totals use UTCMKT-32']);
  });

  it('keeps the issues first when the clear document match is of another project', async () => {
    documentHits = [doc(2, 'Engineering handbook')];
    knowledge = {
      ...knowledge,
      documents: [{ ...doc(8, 'Ops'), projectId: 2 }],
      confident: true,
      firstKind: 'doc',
    };
    await render({ key: 'eng.MKT', id: 1 }, true);
    await search('cách phát hành');
    assert.deepEqual(headings(), ['Issues', 'Docs', 'Engineering / OperationsOPS']);
    assert.deepEqual(documentRows(), ['Engineering handbook']);
  });

  it('keeps the issues first when an issue title holds the query', async () => {
    knowledge = {
      ...knowledge,
      documents: [{ ...doc(7, 'Release process'), projectId: 1 }],
      confident: true,
      firstKind: 'doc',
    };
    await render({ key: 'eng.MKT', id: 1 }, true);
    await search('launch');
    assert.deepEqual(headings(), ['Issues', 'Docs', 'Engineering / OperationsOPS']);
    assert.deepEqual(documentRows(), ['Release process']);
  });

  it('shows only the searching row until the search by meaning answers', async () => {
    heldKnowledge = new Promise(() => {});
    await render({ key: 'eng.MKT', id: 1 });
    await search('giờ bị lệch');
    assert.deepEqual(headings(), ['Issues']);
    assert.deepEqual(issueRows(), ['Searching…']);
  });
});
