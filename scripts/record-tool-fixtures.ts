/**
 * Records, for each case of `src/test-support/tool-cases.ts`, the sources'
 * REAL answers to that call, into `src/__fixtures__/tools/<case id>.json` —
 * the replay layer (`src/tools/tool-replay.test.ts`) serves them back.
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
 * What is kept: scope, method, path, status, the DECODED body (JSON when it
 * parses) and the `content-type` header. What is dropped: the WHO token
 * exchange (it carries the client secret and the bearer; replay mocks a fake
 * token), every other header, request headers (never recorded).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import nock from 'nock';
import '../src/register.js';
import { toolRegistry } from '../src/server-core.js';
import { cache } from '../src/utils/cache.js';
import { TOOL_CASES } from '../src/test-support/tool-cases.js';

export const FIXTURE_DIR = join(process.cwd(), 'src', '__fixtures__', 'tools');
const WHO_TOKEN_HOST = 'icdaccessmanagement.who.int';

interface Recorded {
  scope: string;
  method: string;
  path: string;
  body?: unknown;
  status: number;
  response: unknown;
  rawHeaders?: Record<string, string> | string[];
}

function header(raw: Recorded['rawHeaders'], name: string): string | undefined {
  if (!raw) return undefined;
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i += 2) if (raw[i].toLowerCase() === name) return raw[i + 1];
    return undefined;
  }
  for (const [k, v] of Object.entries(raw)) if (k.toLowerCase() === name) return v;
  return undefined;
}

function decode(d: Recorded): unknown {
  let text: string;
  if (Array.isArray(d.response) && d.response.every((x) => typeof x === 'string')) {
    const buf = Buffer.concat((d.response as string[]).map((h) => Buffer.from(h, 'hex')));
    const enc = (header(d.rawHeaders, 'content-encoding') ?? '').toLowerCase();
    const plain =
      enc === 'gzip' ? gunzipSync(buf) : enc === 'br' ? brotliDecompressSync(buf) : enc === 'deflate' ? inflateSync(buf) : buf;
    text = plain.toString('utf8');
  } else if (typeof d.response === 'string') {
    text = d.response;
  } else {
    return d.response;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const filters = process.argv.slice(2);
const hasWho = Boolean(process.env.WHO_CLIENT_ID && process.env.WHO_CLIENT_SECRET);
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
  nock.recorder.clear();
  if (!nock.isActive()) nock.activate();
  nock.recorder.rec({ dont_print: true, output_objects: true });
  let result;
  try {
    result = await toolRegistry.getHandler(c.tool)!(c.args);
  } finally {
    nock.restore();
  }
  const defs = nock.recorder.play() as unknown as Recorded[];
  const text = (result.content ?? []).map((x) => (x.type === 'text' ? x.text : '')).join('\n');
  try {
    if (result.isError) throw new Error(`isError: ${text.slice(0, 300)}`);
    c.check(result.structuredContent, text);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${c.id} — not written: ${(e as Error).message.slice(0, 300)}`);
    continue;
  }
  const interactions = defs
    .filter((d) => !d.scope.includes(WHO_TOKEN_HOST))
    .map((d) => {
      const contentType = header(d.rawHeaders, 'content-type');
      return {
        scope: d.scope,
        method: d.method,
        path: d.path,
        ...(d.body !== undefined && d.body !== '' ? { body: d.body } : {}),
        status: d.status,
        response: decode(d),
        ...(contentType ? { rawHeaders: { 'content-type': contentType } } : {}),
      };
    });
  const file = {
    case: c.id,
    tool: c.tool,
    args: c.args,
    recorded_at: new Date().toISOString().slice(0, 10),
    interactions,
  };
  writeFileSync(join(FIXTURE_DIR, `${c.id}.json`), JSON.stringify(file, null, 2) + '\n');
  written++;
  console.log(`ok    ${c.id} (${interactions.length} interaction(s))`);
}
console.log(`\n${written} written, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
