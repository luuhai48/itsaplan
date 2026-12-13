'use client';

import { Code } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { SOURCE_URL } from './brand';

// A link to this fork's source for every user of the interface, which AGPL-3.0 section 13
// asks of a modified version people use over a network.
export default function SidebarBrandAction() {
  const t = useTranslations('zuna.source');
  return (
    <Button
      asChild
      variant="ghost"
      size="icon-sm"
      className="ms-auto shrink-0 text-muted-foreground group-data-[collapsible=icon]:hidden"
    >
      <a
        href={SOURCE_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t('label')}
        title={t('label')}
      >
        <Code />
      </a>
    </Button>
  );
}
