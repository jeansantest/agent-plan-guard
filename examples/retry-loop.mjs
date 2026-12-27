// Validation and retry loop with a fake LLM. Run `npm run build` first, then `node examples/retry-loop.mjs`.
import { checkPlan, toRetryMessage } from 'agent-plan-guard';

const MAX_RETRIES = 2;

const agent = (id, role, depends_on) => ({
  id,
  role,
  depends_on,
  mission: `Do the ${role} work on topic X.`,
});

const answers = [
  { agents: [agent('a1', 'researcher', ['a2']), agent('a2', 'analyst', ['a1'])] },
  { agents: [agent('a1', 'researcher', []), agent('a2', 'analyst', ['a1'])] },
];

// Replace this with your model call. Structured outputs guarantee the shape; the guard checks the meaning.
async function fakeLlm(messages) {
  return answers[messages.filter((m) => m.role === 'assistant').length];
}

const messages = [{ role: 'user', content: 'Plan the research on topic X.' }];

for (let attempt = 0; ; attempt++) {
  const plan = await fakeLlm(messages);
  const report = checkPlan(plan);
  if (report.ok) {
    console.log(`Plan accepted after ${attempt} retry(ies). Order: ${JSON.stringify(report.levels)}`);
    break;
  }
  if (attempt === MAX_RETRIES) throw new Error(`Still invalid after ${MAX_RETRIES} retries`);

  const feedback = toRetryMessage(report);
  console.log(`${feedback}\n`);
  messages.push({ role: 'assistant', content: JSON.stringify(plan) }, { role: 'user', content: feedback });
}
