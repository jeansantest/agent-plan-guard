import type { Agent } from './types.ts';

export interface Graph {
  levels: string[][];
  /** Each cycle starts and ends with the same id. */
  cycles: string[][];
  /** Everyone who receives this agent's output, directly or not. */
  downstream(id: string): Set<string>;
}

/** Self-dependencies and unknown ids are ignored here: they have their own rules. */
export function buildGraph(agents: Agent[]): Graph {
  const deps = new Map<string, Set<string>>(agents.map((a) => [a.id, new Set()]));
  const dependents = new Map<string, Set<string>>(agents.map((a) => [a.id, new Set()]));
  for (const { id, depends_on } of agents) {
    for (const dep of depends_on) {
      if (dep === id || !deps.has(dep)) continue;
      deps.get(id)?.add(dep);
      dependents.get(dep)?.add(id);
    }
  }

  const missing = new Map([...deps].map(([id, set]) => [id, set.size]));
  const levels: string[][] = [];
  let ready = [...deps.keys()].filter((id) => missing.get(id) === 0);
  while (ready.length) {
    levels.push(ready);
    const next: string[] = [];
    for (const id of ready) {
      missing.delete(id);
      for (const child of dependents.get(id) ?? []) {
        const left = (missing.get(child) ?? 0) - 1;
        missing.set(child, left);
        if (left === 0) next.push(child);
      }
    }
    ready = next;
  }

  return {
    levels,
    cycles: findCycles(deps, new Set(missing.keys())),
    downstream(id) {
      const seen = new Set<string>();
      const queue = [id];
      for (const current of queue) {
        for (const child of dependents.get(current) ?? []) {
          if (seen.has(child)) continue;
          seen.add(child);
          queue.push(child);
        }
      }
      return seen;
    },
  };
}

// Every stuck agent waits for another stuck agent, so following any of them always ends in a cycle.
// Cycles that share agents may be reported as one: fixing it and checking again reveals the rest.
function findCycles(deps: Map<string, Set<string>>, stuck: Set<string>): string[][] {
  const cycles: string[][] = [];
  const visited = new Set<string>();
  for (const start of stuck) {
    const path: string[] = [];
    let current: string | undefined = start;
    while (current !== undefined && !visited.has(current)) {
      visited.add(current);
      path.push(current);
      current = [...(deps.get(current) ?? [])].find((dep) => stuck.has(dep));
    }
    const from = current === undefined ? -1 : path.indexOf(current);
    if (current !== undefined && from >= 0) cycles.push([...path.slice(from), current]);
  }
  return cycles;
}
