/**
 * Records, for each case of `src/test-support/tool-cases.ts`, the sources'
 * REAL answers to that call, into `src/__fixtures__/tools/<case id>.json`
 * (`.json.gz` above 64 KB) — the replay layer (`src/tools/tool-replay.test.ts`)
 * serves them back.
 *
 *   npx tsx scripts/record-tool-fixtures.ts              # every case it can reach
 *   npx tsx scripts/record-tool-fixtures.ts mesh_tree    # cases whose id contains it
 *
 * A case is written only when its own content check PASSES on the live answer:
 * a fixture that pins a wrong answer would turn the replay layer into a guard
 * of the defect. WHO cases need WHO_CLIENT_ID/WHO_CLIENT_SECRET; without them
 * they are skipped (the `record-tool-fixtures` workflow runs this with the
 * repository secrets).
 *
 * Since 2026-12-02 recording goes through the portfolio package
 * `@sbissoli/mcp-tool-tests` (swapping `globalThis.fetch`; `nock` before): it
 * keeps method, URL, request body, status, `content-type` and the DECODED body
 * (JSON when it parses). Request headers are never recorded. The WHO token
 * exchange is DROPPED before writing — its request body carries the client
 * secret and its response the bearer — and the writer refuses a recording that
 * still mentions the token host or the secret.
 */

import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { escreverGravacao, gravarFetch } from '@sbissoli/mcp-tool-tests';
import '../src/register.js';
import { toolRegistry } from '../src/server-core.js';
import { cache } from '../src/utils/cache.js';
import { TOOL_CASES } from '../src/test-support/tool-cases.js';

export const FIXTURE_DIR = join(process.cwd(), 'src', '__fixtures__', 'tools');
const WHO_TOKEN_HOST = 'icdaccessmanagement.who.int';

const filters = process.argv.slice(2);
const whoId = process.env.WHO_CLIENT_ID ?? '';
const whoSecret = process.env.WHO_CLIENT_SECRET ?? '';
const hasWho = Boolean(whoId && whoSecret);
mkdirSync(FIXTURE_DIR, { recursive: true });

let written = 0;
let failed = 0;
for (const c of TOOL_CASES) {
  if (filters.length > 0 && !filters.some((f) => c.id.includes(f))) continue;
  if (c.sources.includes('who') && !hasWho) {
    console.log(`skip  ${c.id} (no WHO credentials)`);
    continue;
  }
  cache.flush();
  const recordedAt = new Date().toISOString();
  const g = gravarFetch();
  let result;
  try {
    result = await toolRegistry.getHandler(c.tool)!(c.args);
  } finally {
    g.parar();
  }
  const text = (result.content ?? []).map((x) => (x.type === 'text' ? x.text : '')).join('\n');
  try {
    if (result.isError) throw new Error(`isError: ${text.slice(0, 300)}`);
    c.check(result.structuredContent, text);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${c.id} — not written: ${(e as Error).message.slice(0, 300)}`);
    continue;
  }
  const interacoes = g.interacoes.filter((i) => !i.url.includes(WHO_TOKEN_HOST));
  const serialized = JSON.stringify(interacoes);
  if (serialized.includes(WHO_TOKEN_HOST) || (whoSecret && serialized.includes(whoSecret))) {
    failed++;
    console.log(`FAIL  ${c.id} — not written: the recording still mentions the WHO token exchange or secret`);
    continue;
  }
  const base = join(FIXTURE_DIR, c.id);
  for (const ext of ['.json', '.json.gz']) if (existsSync(base + ext)) rmSync(base + ext);
  const file = escreverGravacao(base, { caso: c.id, tool: c.tool, args: c.args, gravadoEm: recordedAt, interacoes });
  written++;
  console.log(`ok    ${c.id} (${interacoes.length} interaction(s) → ${file.slice(FIXTURE_DIR.length + 1)})`);
}
console.log(`\n${written} written, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
