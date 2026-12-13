'use client';

import type { AiAgent } from '@/lib/api/endpoints/agents';

// After the sections of a saved internal agent's form. A self-hosted instance adds none; a build
// renders its own here, each a TeamFormSection as the core's are. They save on their own, not
// with the form.
export default function AgentSectionExtras(_props: { teamId: number; agent: AiAgent }) {
  return null;
}
