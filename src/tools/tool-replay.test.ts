/**
 * Layer 3 of the four-layer test plan: every case of
 * `src/test-support/tool-cases.ts` runs inside `npm test`, offline, against
 * the source's own recorded answer (`src/__fixtures__/tools/<id>.json`,
 * written by `scripts/record-tool-fixtures.ts` — never by hand: a fixture
 * written from the parser's assumptions confirms the parser).
 *
 * Red here = OUR code changed what a tool answers to the same source bytes.
 * The live layer (`src/integration/tools-live.integration.test.ts`) runs the
 * same checks against the real sources.
 *
 * Every recorded interaction must be consumed: a leftover means the tool
 * stopped asking the source something it used to ask, and the fixture no
 * longer describes the code (re-record it).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import nock from 'nock';
import '../register.js';
import { toolRegistry } from '../server-core.js';
import { cache } from '../utils/cache.js';
import { TOOL_CASES } from '../test-support/tool-cases.js';

const FIXTURE_DIR = join(process.cwd(), 'src', '__fixtures__', 'tools');
const WHO_TOKEN_HOST = 'https://icdaccessmanagement.who.int';

// The rate limiters still pace replayed calls: icd11_chapters makes 29 WHO
// requests at 5/s (~6 s), over vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

const saved = { id: process.env.WHO_CLIENT_ID, secret: process.env.WHO_CLIENT_SECRET };

beforeAll(() => {
  // The recordings never hold the token exchange; replay answers it with a fake.
  process.env.WHO_CLIENT_ID = 'replay';
  process.env.WHO_CLIENT_SECRET = 'replay';
  nock.disableNetConnect();
});

afterEach(() => {
  nock.cleanAll();
});

afterAll(() => {
  nock.enableNetConnect();
  // Assigning undefined to process.env stores the STRING "undefined".
  if (saved.id === undefined) delete process.env.WHO_CLIENT_ID;
  else process.env.WHO_CLIENT_ID = saved.id;
  if (saved.secret === undefined) delete process.env.WHO_CLIENT_SECRET;
  else process.env.WHO_CLIENT_SECRET = saved.secret;
});

describe('Layer 3 — every tool replayed against its recorded source answer', () => {
  for (const c of TOOL_CASES) {
    it(`${c.tool} — ${c.protects}`, async () => {
      const fixture = JSON.parse(readFileSync(join(FIXTURE_DIR, `${c.id}.json`), 'utf8'));
      expect(fixture.args, 'the case args changed since the recording — re-record').toEqual(c.args);

      cache.flush();
      nock.define(fixture.interactions);
      if (c.sources.includes('who')) {
        nock(WHO_TOKEN_HOST)
          .post('/connect/token')
          .reply(200, { access_token: 'replay', expires_in: 3600, token_type: 'Bearer' })
          .persist();
      }

      const r = await toolRegistry.getHandler(c.tool)!(c.args);
      const text = (r.content ?? []).map((x) => (x.type === 'text' ? x.text : '')).join('\n');
      expect(r.isError, text.slice(0, 500)).toBeFalsy();
      c.check(r.structuredContent, text);

      const leftover = nock.pendingMocks().filter((m) => !m.includes('icdaccessmanagement'));
      expect(leftover, 'recorded interactions the tool no longer makes — re-record').toEqual([]);
    });
  }
});
