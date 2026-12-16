import type { AgentConfig } from '@mastra/core/agent';
import { ToolSearchProcessor } from '@mastra/core/processors';
import type { AgentWork } from '#modules/agents/core/agent-build';

// Tools the instructions of every run tell the agent to call by name, so they are always sent.
const ALWAYS_SENT = new Set([
  'get_current_date',
  'read_skill',
  'get_project',
  'get_issue',
  'search_issues',
  'add_comment',
  'kb_search',
]);

// The marker the chat puts in a message for each file attached to it.
const FILE_MARKER = /\[file: "[^"]*" \(attachment id: /;

// Below this many searchable tools a search turn costs more than sending their schemas.
const MIN_SEARCHABLE = 8;

// The tools sent with the first call of this work: the ones above, a tool the message names,
// such as add_document_comment in a mention on a document, and the tools that read and import
// a file when one is attached.
function sentNames(tools: string[], prompt: string): Set<string> {
  const sent = new Set(ALWAYS_SENT);
  for (const name of tools) {
    if (new RegExp(`\\b${name}\\b`).test(prompt)) sent.add(name);
  }
  if (FILE_MARKER.test(prompt)) {
    sent.add('read_chat_attachment');
    sent.add('prepare_issue_import');
  }
  return sent;
}

// Sends an internal agent the tools above plus search_tools; the model finds the others by
// keyword and they are loaded for its next step. Loaded tools are read back from the
// conversation ('context'), so a conversation with memory keeps them across messages.
export function withToolSearch(config: AgentConfig, work: Pick<AgentWork, 'prompt'>): AgentConfig {
  const tools = (config.tools ?? {}) as Record<string, unknown>;
  const always = sentNames(Object.keys(tools), work.prompt);
  const sent: Record<string, unknown> = {};
  const searchable: Record<string, unknown> = {};
  for (const [name, tool] of Object.entries(tools)) {
    (always.has(name) ? sent : searchable)[name] = tool;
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
