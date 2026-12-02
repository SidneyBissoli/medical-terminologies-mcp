/**
 * Answer eval runner (layer 4b; questions in `answers.ts`).
 *
 *   npx tsx src/evals/run-answers.ts                      # production endpoint
 *   npx tsx src/evals/run-answers.ts --url http://localhost:8787/mcp
 *   npx tsx src/evals/run-answers.ts --only a-mesh_tree a-atc_classify
 *
 * Since 2026-12-02 the runner lives in `@sbissoli/mcp-evals/answers` (extracted from here and from the
 * senado): each question is one `claude -p` session that sees ONLY this server, on the logged-in CLI's
 * SUBSCRIPTION (the runner removes ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN from the child's environment).
 * A partial run (`--only`) now APPENDS to the day's report (`evals/results/answers-<date>.md`) instead of
 * overwriting it. Exit 1 when any question fails.
 */

import { passed, runAnswerEval } from '@sbissoli/mcp-evals/answers';
import { ANSWER_QUESTIONS } from './answers.js';

const { outcomes, file } = await runAnswerEval({
  server: 'medical',
  defaultUrl: 'https://medical.sidneybissoli.com/mcp',
  questions: ANSWER_QUESTIONS,
});
const failed = outcomes.filter((o) => !passed(o)).length;
console.log(`\n${outcomes.length - failed}/${outcomes.length} passed — ${file}`);
process.exit(failed > 0 ? 1 : 0);
