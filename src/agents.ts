import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export interface ProjectAgent {
  name: string;
  web: boolean;
}

// Any other tool, such as Bash or an MCP server, may send text out of the machine.
const OFFLINE_TOOLS = new Set(['Read', 'Write', 'Edit', 'Glob', 'Grep', 'NotebookEdit', 'TodoWrite']);

const unquote = (text: string) => text.trim().replace(/^(['"])(.*)\1$/, '$2');

/** Reads `key: value` and simple lists, which is all the fields used here need. */
function frontmatter(text: string): Map<string, string[]> {
  const fields = new Map<string, string[]>();
  const block = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  let current: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    const field = /^([\w-]+):(.*)$/.exec(line);
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (field) {
      const value = (field[2] ?? '').replace(/\s#.*$/, '').trim();
      current = value
        .replace(/^\[(.*)\]$/, '$1')
        .split(',')
        .map(unquote)
        .filter(Boolean);
      fields.set(field[1] ?? '', current);
    } else if (item) {
      current.push(unquote((item[1] ?? '').replace(/\s#.*$/, '')));
    }
  }
  return fields;
}

export function parseAgent(text: string): ProjectAgent | null {
  const fields = frontmatter(text);
  const name = fields.get('name')?.[0];
  if (!name) return null;
  // Without `tools`, a subagent inherits everything, including web search.
  const tools = fields.get('tools');
  const offline =
    tools?.length && tools.every((tool) => OFFLINE_TOOLS.has(tool)) && !fields.has('mcpServers');
  return { name, web: !offline };
}

/** Claude Code subagents defined in the project. */
export function findProjectAgents(root: string): ProjectAgent[] {
  const dir = path.join(root, '.claude', 'agents');
  let files: string[];
  try {
    files = readdirSync(dir, { recursive: true, encoding: 'utf8' });
  } catch {
    return [];
  }
  const agents = new Map<string, ProjectAgent>();
  for (const file of files.filter((f) => f.endsWith('.md')).sort()) {
    const agent = parseAgent(readFileSync(path.join(dir, file), 'utf8'));
    if (!agent) continue;
    // With a repeated name there is no telling which file wins, so the web access of either counts.
    agents.set(agent.name, { ...agent, web: agent.web || agents.get(agent.name)?.web === true });
  }
  return [...agents.values()];
}
