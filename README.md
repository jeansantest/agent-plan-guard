# agent-plan-guard

[![ci](https://github.com/jeansantest/agent-plan-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/jeansantest/agent-plan-guard/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Checks the plan of a multi-agent orchestrator before any subagent runs.

Structured outputs guarantee the shape of the plan, not its meaning. A plan can match the schema and still have two agents waiting for each other, cost far more than you want, or send someone's address to an agent that searches the web. This library and CLI catch those cases with plain code: no model calls, no network, no tokens.

## Quick start

The package is not on npm yet. From source:

```sh
git clone https://github.com/jeansantest/agent-plan-guard.git
cd agent-plan-guard
npm ci && npm run build
node dist/cli.js check examples/plan.json --policy examples/policy.json
```

```
error graph/cycle
      Dependency cycle: a2 -> a3 -> a2
      fix: Remove one of these dependencies
error pii/detected [31-40]
      The mission of "a1", which has web access, contains personal data: cep
      fix: Remove the data or describe it in general terms
warn  mission/dangling-context [20-32]
      The mission of "a2" refers to context the subagent may not have
      fix: Write the missing information in the mission itself
Order: a1
Estimate: 46,045 to 180,071 tokens (budget: 200,000)
  a1: 13,018 to 50,028 tokens
  a2: 15,013 to 50,021 tokens
  a3: 18,014 to 80,022 tokens
BLOCKED: 2 error(s)
```

Findings show the type and position of personal data, never the value, so the log does not become the leak.

## Set up a project

`init` asks for your limits and writes `policy.json`. Run it in the folder of your project:

```
$ node /path/to/agent-plan-guard/dist/cli.js init --plan plan.json
Found 2 agent(s) in .claude/agents:
  scout (web access)
  writer
Plan format: agents = tasks, id, role, mission = prompt, depends_on
Agent roles, separated by commas: (scout, writer)
Which roles can reach the web? Names, "all" or "none": (scout)
Which roles only make sense after another agent, such as a reviewer? Names, "all" or "none": (none) writer
Maximum number of agents in a plan? (6)
For reference, your example plan:
Estimate: 23,016 to 70,024 tokens
  a1: 13,008 to 50,012 tokens
  a2: 10,008 to 20,012 tokens
Token budget for a whole plan? A number such as 400k, or "none": (none) 100k
Personal data on its way to the web: "block" or "warn"? (block)
Personal data found in your git config and CLAUDE.md files:
  Protect name "Maria Clara Souza"? (yes)
  Protect email "maria@example.com"? (yes)
Anything else to protect, such as your address, company or clients?
  One per line, Enter to finish: Rua das Acácias, 42
  One per line, Enter to finish:

Saved 3 value(s) in facts.json, which .gitignore keeps out of git.

Created policy.json. Try it: agent-plan-guard check <plan.json> --policy policy.json
```

Roles come from the Claude Code subagents in `.claude/agents` and from the example plan, if you pass one. A subagent counts as having web access unless its `tools` are all local, such as `Read` and `Edit`: `Bash` and MCP tools can reach the web too. Agents defined in your own code are not detected, so pass a plan or type their names.

Personal data goes to `facts.json` only after you confirm each value, and `init` adds the file to `.gitignore`. Names, addresses, companies and clients have no fixed format, so this list is the only way to catch them.

`--yes` accepts every default without asking, and leaves personal data out.

## Plan format

```json
{
  "agents": [
    { "id": "a1", "role": "researcher", "mission": "...", "depends_on": [] },
    { "id": "a2", "role": "analyst", "mission": "...", "depends_on": ["a1"], "max_output_tokens": 4000 }
  ]
}
```

Other properties are ignored. If your orchestrator uses other names, map them with `fields` in the policy, as in [examples/policy.pt-br.json](examples/policy.pt-br.json).

## Rules

| Rule                       | Default | Flags                                                                                  |
| -------------------------- | ------- | -------------------------------------------------------------------------------------- |
| `schema/invalid`           | error   | Missing or mistyped property. Stops the other checks                                   |
| `plan/max-agents`          | error   | More agents than `max_agents`                                                          |
| `graph/cycle`              | error   | Agents that wait for each other, with the path                                         |
| `graph/missing-dependency` | error   | Dependency on an id that is not in the plan                                            |
| `graph/self-dependency`    | error   | Agent that depends on itself                                                           |
| `graph/duplicate-id`       | error   | Two agents with the same id                                                            |
| `role/unknown`             | error   | Role that is not in the policy                                                         |
| `role/missing-dependency`  | warn    | Role with `requires_deps` and no dependency, such as a reviewer with nothing to review |
| `role/web-without-access`  | warn    | Mission that asks for web research in a role without it                                |
| `mission/dangling-context` | warn    | "As discussed above": the subagent does not see what is above                          |
| `pii/detected`             | error   | E-mail, CPF, CNPJ, Brazilian phone or CEP in a mission with web access                 |
| `pii/known-fact`           | error   | One of your own facts in a mission with web access                                     |
| `pii/flows-to-web`         | warn    | Personal data in an agent without web access whose output reaches one that has it      |
| `budget/exceeded`          | error   | Even the low estimate is over the budget                                               |
| `budget/at-risk`           | warn    | Only the high estimate is over the budget                                              |

CPF and CNPJ are matched by check digit, including the alphanumeric CNPJ. The mission rules understand English and Portuguese.

## Policy

Everything is optional. See [examples/policy.json](examples/policy.json) and the [JSON Schema](schema/policy.schema.json).

| Property                         | Default                                        |                                                                                                                                                                                          |
| -------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fields`                         | names above                                    | Your plan's property names                                                                                                                                                               |
| `max_agents`                     | 6                                              |                                                                                                                                                                                          |
| `roles`                          | `researcher`, `analyst`, `builder`, `reviewer` | Replaces the defaults. Each role takes `web`, `requires_deps` and `output_tokens`                                                                                                        |
| `severity`                       | table above                                    | `error`, `warn`, `info` or `off` for each rule                                                                                                                                           |
| `pii.detectors`                  | all                                            | `email`, `cpf`, `cnpj`, `phone_br`, `cep`                                                                                                                                                |
| `pii.facts_file`                 | none                                           | `[{ "id": "home_address", "value": "..." }]`, relative to the policy. **Keep it out of git**. With `"kind": "name"`, "Maria Clara Souza" also matches "Maria Souza" and "Maria C. Souza" |
| `budget.max_total_tokens`        | none                                           |                                                                                                                                                                                          |
| `budget.web_overhead_tokens`     | 8,000 to 40,000                                | Input added for each agent with web access                                                                                                                                               |
| `budget.chars_per_token`         | 2.8 to 4.5                                     |                                                                                                                                                                                          |
| `budget.inject_upstream_outputs` | true                                           | Counts each dependency's output as input                                                                                                                                                 |

An unknown role counts as having web access, so a typo does not turn the PII checks off.

## Library

```js
import { checkPlan, loadPolicy, toRetryMessage } from 'agent-plan-guard';

const report = checkPlan(plan, loadPolicy('policy.json'));
if (!report.ok) messages.push({ role: 'user', content: toRetryMessage(report) });
```

[examples/retry-loop.mjs](examples/retry-loop.mjs) has the whole validation and retry loop, with a fake model.

## CLI

```
agent-plan-guard init [--plan <file>] [--out <file>] [--yes]
agent-plan-guard check <plan.json | -> [--policy <file>] [--json]
agent-plan-guard estimate <plan.json | -> [--policy <file>] [--json]
agent-plan-guard hook [--policy <file>]
```

`check` exits with 0 when the plan can run, 1 when it has errors and 2 on bad usage.

## Claude Code hook

`hook` stops `Agent`, `WebSearch` and `WebFetch` calls that would send personal data to the web. In `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Agent|WebSearch|WebFetch",
        "hooks": [
          {
            "type": "command",
            "command": "node",
            "args": ["/path/to/agent-plan-guard/dist/cli.js", "hook", "--policy", "/path/to/policy.json"],
            "onFailure": "block"
          }
        ]
      }
    ]
  }
}
```

Add your subagent types to `roles`: the ones without `web` can receive personal data, and all the others are blocked. The hook exits with 2 on any internal error, which blocks the call. `onFailure` covers what it cannot, such as a wrong path or a timeout, and needs Claude Code 2.1.295 or later.

## Limitations

- **PII detection is not a privacy guarantee.** The regexes only know data with a fixed format. Names, addresses and companies are caught only if they are in your facts, and matching tolerates accents, case, punctuation, address abbreviations ("R." for "Rua") and missing middle names, not nicknames, typos or a first name alone.
- **The estimate is a heuristic.** It ignores prompt caching, retries, thinking and the growth of the context at each tool call. The default output ranges come from 26 runs of one research system; the web overhead is a guess. Set your own numbers.
- **It only sees the mission**, not what the subagent gets from elsewhere, such as memory or `CLAUDE.md`.
- **It does not judge quality.** A valid plan can still be a bad plan.

## License

MIT
