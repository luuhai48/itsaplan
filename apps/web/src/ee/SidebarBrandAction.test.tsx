import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { JSDOM } from 'jsdom';
import { SidebarProvider } from '@/components/ui/sidebar';
import { cloudMessages } from './messages';

const globals = ['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT'] as const;

let dom: JSDOM;
let root: Root;
let previous: Map<string, PropertyDescriptor | undefined>;

beforeEach(async () => {
  dom = new JSDOM('<div id="root"></div>', { url: 'http://web.test/' });
  previous = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const key of globals) {
    const value = key === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[key];
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  dom.window.matchMedia = () =>
    ({ matches: false, addEventListener() {}, removeEventListener() {} }) as never;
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

describe('SidebarBrandAction', () => {
  it('links every user to the source of this fork', async () => {
    const { default: SidebarBrandAction } = await import('./SidebarBrandAction');
    await act(async () =>
      root.render(
        <NextIntlClientProvider locale="en" timeZone="UTC" messages={cloudMessages}>
          <SidebarProvider>
            <SidebarBrandAction />
          </SidebarProvider>
        </NextIntlClientProvider>,
      ),
    );
    const link = document.querySelector('a')!;
    assert.equal(link.getAttribute('href'), 'https://github.com/luuhai48/itsaplan');
    assert.equal(link.getAttribute('aria-label'), 'Source code');
    assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
  });
});
