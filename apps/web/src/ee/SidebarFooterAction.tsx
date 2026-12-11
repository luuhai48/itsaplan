'use client';

import { Code } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar';
import { SOURCE_URL } from './brand';

// A link to this fork's source for every user of the interface, which AGPL-3.0 section 13
// asks of a modified version people use over a network. The core's Pro button is for its
// own editions, so Zuna shows this in its place.
export default function SidebarFooterAction() {
  const t = useTranslations('zuna.source');
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton asChild size="sm" tooltip={t('label')}>
          <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
            <Code />
            <span>{t('label')}</span>
          </a>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
