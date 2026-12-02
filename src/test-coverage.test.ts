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

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gravacoesOrfas, lerGravacao, limiteSemPaginador, limitesAnunciados } from '@sbissoli/mcp-tool-tests';
import './register.js';
import { toolRegistry } from './server-core.js';
import { TOOL_CASES } from './test-support/tool-cases.js';
import { FIXTURES } from './evals/fixtures/queries.js';
import { ANSWER_QUESTIONS } from './evals/answers.js';

const FIXTURE_DIR = join(process.cwd(), 'src', '__fixtures__', 'tools');
const tools = toolRegistry.getTools().map((t) => t.name).sort();

const missing = (covered: Iterable<string>): string[] => {
  const set = new Set(covered);
  return tools.filter((t) => !set.has(t));
};
const unknown = (named: Iterable<string>): string[] => [...new Set(named)].filter((n) => !tools.includes(n));

describe('Layer 1 — every tool is covered by every layer', () => {
  it('the registry is not empty (the guard would pass vacuously)', () => {
    expect(tools.length).toBeGreaterThanOrEqual(37);
  });

  it('layers 2+3: every tool has a content-checked case', () => {
    expect(missing(TOOL_CASES.map((c) => c.tool)), 'tools without a case in tool-cases.ts').toEqual([]);
  });

  it('cases name only registered tools and have unique ids', () => {
    expect(unknown(TOOL_CASES.map((c) => c.tool))).toEqual([]);
    const ids = TOOL_CASES.map((c) => c.id);
    expect(ids.length).toBe(new Set(ids).size);
  });

  it('layer 3: every case has a recording of the same call, and no recording is orphaned', () => {
    const problems: string[] = [];
    for (const c of TOOL_CASES) {
      const rec = lerGravacao(join(FIXTURE_DIR, c.id));
      if (!rec) {
        problems.push(`${c.id}: no recording — run scripts/record-tool-fixtures.ts (WHO cases: the record-tool-fixtures workflow)`);
        continue;
      }
      if (rec.tool !== c.tool || JSON.stringify(rec.args) !== JSON.stringify(c.args)) {
        problems.push(`${c.id}: recorded for ${rec.tool} ${JSON.stringify(rec.args)} — the case changed, re-record`);
      }
    }
    const files = existsSync(FIXTURE_DIR) ? readdirSync(FIXTURE_DIR) : [];
    for (const id of gravacoesOrfas(files, TOOL_CASES.map((c) => c.id))) {
      problems.push(`${id}: recording without a case — delete it`);
    }
    expect(problems).toEqual([]);
  });

  it('layer 4a: every tool is the expected choice of some tool-selection fixture', () => {
    expect(missing(FIXTURES.flatMap((f) => f.expectedTools)), 'tools absent from evals/fixtures/queries.ts').toEqual([]);
  });

  it('layer 4b: every tool has an answer-eval question, and questions name real tools', () => {
    expect(missing(ANSWER_QUESTIONS.map((q) => q.tool)), 'tools without a question in evals/answers.ts').toEqual([]);
    expect(unknown(ANSWER_QUESTIONS.flatMap((q) => [q.tool, ...(q.alsoOk ?? [])]))).toEqual([]);
    const ids = ANSWER_QUESTIONS.map((q) => q.id);
    expect(ids.length).toBe(new Set(ids).size);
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
