/**
 * Layer 1 of the four-layer test plan — the COVERAGE GUARD (owner's decision
 * 2026-11-29). The deploy smoke called 6 of the 37 tools and the 4.3.x
 * defects were found by hand; this test makes a tool without tests impossible
 * to merge. Everything is derived from the registry (`toolRegistry`), never
 * from a hand-kept list, so a new tool fails here until it has:
 *
 *  1. a content-checked case in `src/test-support/tool-cases.ts`
 *     (run live by layer 2 and replayed by layer 3);
 *  2. a recorded replay for EVERY case, matching the case's args
 *     (`src/__fixtures__/tools/<id>.json`, by `scripts/record-tool-fixtures.ts`);
 *  3. a tool-selection fixture (`src/evals/fixtures/queries.ts`, layer 4a);
 *  4. an answer-eval question (`src/evals/answers.ts`, layer 4b).
 *
 * The reverse is guarded too: a case, recording or question for a tool that
 * no longer exists is an error, so the tables cannot rot silently.
 */

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { limiteSemPaginador, limitesAnunciados, problemasDeCobertura, problemasDeGravacao } from '@sbissoli/mcp-tool-tests';
import './register.js';
import { toolRegistry } from './server-core.js';
import { TOOL_CASES } from './test-support/tool-cases.js';
import { FIXTURES } from './evals/fixtures/queries.js';
import { ANSWER_QUESTIONS } from './evals/answers.js';

const FIXTURE_DIR = join(process.cwd(), 'src', '__fixtures__', 'tools');
const tools = toolRegistry.getTools().map((t) => t.name).sort();

// The guards are the portfolio's (`problemasDeCobertura`, `problemasDeGravacao`, since
// 2026-12-02); this file only names the tables. The hand copy it replaced lacked one check:
// a case recorded both as `.json` and `.json.gz`.
describe('Layer 1 — every tool is covered by every layer', () => {
  it('cases (2+3), tool-selection fixtures (4a) and answer questions (4b) cover every tool', () => {
    expect(
      problemasDeCobertura(
        tools,
        [
          { onde: 'src/test-support/tool-cases.ts', cobre: TOOL_CASES.map((c) => c.tool), ids: TOOL_CASES.map((c) => c.id) },
          { onde: 'src/evals/fixtures/queries.ts', cobre: FIXTURES.flatMap((f) => f.expectedTools), ids: FIXTURES.map((f) => f.id) },
          {
            onde: 'src/evals/answers.ts',
            cobre: ANSWER_QUESTIONS.map((q) => q.tool),
            cita: ANSWER_QUESTIONS.flatMap((q) => [q.tool, ...(q.alsoOk ?? [])]),
            ids: ANSWER_QUESTIONS.map((q) => q.id),
          },
        ],
        { minimoDeTools: 37 },
      ),
    ).toEqual([]);
  });

  it('layer 3: every case has a recording of the same call, none orphaned, none in both .json and .json.gz', () => {
    expect(
      problemasDeGravacao({
        casos: TOOL_CASES,
        pasta: FIXTURE_DIR,
        comandoDeGravar: (id) => `npm run fixtures:record -- ${id} (WHO cases: the record-tool-fixtures workflow)`,
      }),
    ).toEqual([]);
  });
});

/**
 * Every search that cuts its list at `max_results` must reach the rest with a
 * paginator (`offset`), or name here, with the measured reason, why it cannot
 * (owner's decision 2026-12-02, option C). An exception that is no longer
 * needed fails too, so the list cannot rot.
 */
const SEM_PAGINA: Record<string, string> = {
  mesh_search:
    'the NLM /lookup/descriptor has no offset (an offset sent is ignored: the same first page comes back) and refuses limit > 50 — measured 2026-12-02',
};

describe('Every capped search reaches the rest of its list', () => {
  it('a tool with max_results has offset, or a measured reason not to', () => {
    const limites = limitesAnunciados(toolRegistry.getTools(), { limite: 'max_results' });
    const { semPagina, excecoesMortas } = limiteSemPaginador(limites, SEM_PAGINA);
    expect(semPagina, 'tools that cut at max_results with no way to the rest').toEqual([]);
    expect(excecoesMortas, 'exceptions for tools that no longer need one').toEqual([]);
  });
});
