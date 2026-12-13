'use client';

import type { AiAgent } from '@/lib/api/endpoints/agents';
import { AgentSectionExtras as CoreAgentSectionExtras } from '@/ce';
import AgentKnowledgeSection from './knowledge/AgentKnowledgeSection';
import proEdition from './proEdition';

export default function AgentSectionExtras(props: { teamId: number; agent: AiAgent }) {
  if (!proEdition) return <CoreAgentSectionExtras {...props} />;
  if (props.agent.kind !== 'internal') return null;
  return <AgentKnowledgeSection {...props} />;
}
