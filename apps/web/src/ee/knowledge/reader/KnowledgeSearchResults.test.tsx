import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { JSDOM } from 'jsdom';
import { cloudMessages } from '../../messages';
import type { KnowledgeSearchHit } from '../useKnowledgePages';

const globals = ['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT'] as const;

let dom: JSDOM;
let root: Root;
let previous: Map<string, PropertyDescriptor | undefined>;

beforeEach(async () => {
  dom = new JSDOM('<div id="root"></div>', { url: 'http://web.test/' });
  dom.window.__ITSAPLAN_ENV__ = { apiUrl: 'http://api.test', privacyUrl: '', termsUrl: '' };
  previous = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const key of globals) {
    const value = key === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[key];
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const { createRoot } = await import('react-dom/client');
  root = createRoot(document.getElementById('root')!);
});

afterEach(async () => {
  await act(async () => root.unmount());
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
  }
  dom.window.close();
});

const hits: KnowledgeSearchHit[] = [
  { kind: 'page', id: 5, title: 'Acme', snippet: 'Renews in May.', issueKey: null },
  { kind: 'issue', id: 9, title: 'Login fails', snippet: 'Users see a 500.', issueKey: 'MKT-42' },
];

describe('KnowledgeSearchResults', () => {
  it('links a page to the reader and an issue to the issue, with its key', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    client.setQueryData(['knowledge', 2, 'search', 'acme'], { hits, confident: false });
    const { default: KnowledgeSearchResults } = await import('./KnowledgeSearchResults');
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <NextIntlClientProvider locale="en" messages={cloudMessages} timeZone="UTC">
            <KnowledgeSearchResults workspaceId={2} query="acme" activeId={null} />
          </NextIntlClientProvider>
        </QueryClientProvider>,
      );
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));

    const links = [...document.querySelectorAll('a')].map((a) => [
      a.getAttribute('href'),
      a.textContent,
    ]);
    assert.deepEqual(links, [
      ['/workspaces/2/knowledge/pages/5', 'Acme'],
      ['/issue/9', 'Login failsMKT-42'],
    ]);
  });
});
