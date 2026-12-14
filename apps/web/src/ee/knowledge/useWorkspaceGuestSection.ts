'use client';

import proEdition from '../proEdition';
import { useReadableKnowledge } from './useKnowledgePages';

// A person who reads a workspace's knowledge base opens its Knowledge section.
export default function useWorkspaceGuestSection(
  workspaceId: number | null,
): string | null | undefined {
  const { data, isError } = useReadableKnowledge();
  if (!proEdition || workspaceId === null || isError) return null;
  if (!data) return undefined;
  return data.some((kb) => kb.workspaceId === workspaceId) ? 'knowledge' : null;
}
