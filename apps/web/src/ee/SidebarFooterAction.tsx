'use client';

import { BookOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import SidebarNavItem from '@/components/layout/SidebarNavItem';
import { SidebarMenu } from '@/components/ui/sidebar';
import { knowledgePath } from './knowledge/knowledgePaths';
import { useReadableKnowledge } from './knowledge/useKnowledgePages';

// One link to each knowledge base the user may read, named by its workspace when there are
// several. The core's Pro button is for its own editions, so Zuna shows these in its place.
export default function SidebarFooterAction() {
  const t = useTranslations('zuna.knowledge');
  const { data: readable = [] } = useReadableKnowledge();
  if (readable.length === 0) return null;

  return (
    <SidebarMenu>
      {readable.map((kb) => (
        <SidebarNavItem
          key={kb.workspaceId}
          href={knowledgePath(kb.workspaceId)}
          icon={BookOpen}
          label={readable.length > 1 ? `${t('title')} · ${kb.name}` : t('title')}
          active={false}
          disabled={false}
        />
      ))}
    </SidebarMenu>
  );
}
