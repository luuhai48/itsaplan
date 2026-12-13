import type { AgentConfig } from '@mastra/core/agent';
import { ToolSearchProcessor } from '@mastra/core/processors';

// Tools the prompts tell the agent to call by name, so they are always sent.
const ALWAYS_SENT = new Set([
  'get_current_date',
  'read_skill',
  'get_project',
  'get_issue',
  'search_issues',
  'add_comment',
  'update_issue',
  'get_document',
  'add_document_comment',
  'read_chat_attachment',
  'prepare_issue_import',
  'kb_search',
]);

// Below this many searchable tools a search turn costs more than sending their schemas.
const MIN_SEARCHABLE = 8;

// Sends an internal agent the tools above plus search_tools; the model finds the others by
// keyword and they are loaded for its next step. Loaded tools are read back from the
// conversation ('context'), so a conversation with memory keeps them across messages.
export function withToolSearch(config: AgentConfig): AgentConfig {
  const tools = (config.tools ?? {}) as Record<string, unknown>;
  const sent: Record<string, unknown> = {};
  const searchable: Record<string, unknown> = {};
  for (const [name, tool] of Object.entries(tools)) {
    (ALWAYS_SENT.has(name) ? sent : searchable)[name] = tool;
  }
  if (Object.keys(searchable).length < MIN_SEARCHABLE) return config;
  return {
    ...config,
    tools: sent as AgentConfig['tools'],
    inputProcessors: [
      new ToolSearchProcessor({
        tools: searchable as ConstructorParameters<typeof ToolSearchProcessor>[0]['tools'],
        storage: 'context',
        search: { autoLoad: true },
      }),
    ],
  };
}
