/**
 * Layer 2 of the four-layer test plan: every tool, through its real handler,
 * against the real sources, with the CONTENT check of its case
 * (`src/test-support/tool-cases.ts`). Runs on the weekly integration cron
 * (`INTEGRATION_TESTS=1`); skipped in `npm test`.
 *
 * Reading a red run: the same case also runs in `src/tools/tool-replay.test.ts`
 * against the source's recorded answer. Replay green + live red = the source
 * changed (re-record with `npx tsx scripts/record-tool-fixtures.ts <id>` once
 * the change is understood); replay red = our code.
 *
 * A tool answering `isError` is thrown as a plain Error (not an assertion), so
 * `aoVivo` reads it as the source failing — the replay layer is the one that
 * catches our own errors. A failed `check` is an assertion: a real defect or a
 * real change in the data.
 */

import { describe, vi } from 'vitest';
import { suiteAoVivo } from '@sbissoli/mcp-live-source/vitest';
import '../register.js';
import { toolRegistry } from '../server-core.js';
import { cache } from '../utils/cache.js';
import { UPSTREAM_POLICY } from '../utils/upstream.js';
import { TOOL_CASES } from '../test-support/tool-cases.js';

const TRIP_MS = Math.max(...Object.values(UPSTREAM_POLICY.timeoutMs)) + UPSTREAM_POLICY.budgetSlackMs;
// harmonize_terms / find_equivalent fan out to several sources in sequence.
vi.setConfig({ testTimeout: 4 * TRIP_MS });

const ENABLED = process.env.INTEGRATION_TESTS === '1';
const HAS_WHO_CREDS = Boolean(process.env.WHO_CLIENT_ID && process.env.WHO_CLIENT_SECRET);

const { aoVivo } = suiteAoVivo({ retentativa: { tentativas: 1 } });

describe.runIf(ENABLED)('Layer 2 — every tool, live, content-checked', () => {
  for (const c of TOOL_CASES) {
    // Without WHO credentials (local run) the WHO cases skip; in CI the
    // credential presence is asserted by live-apis.integration.test.ts.
    if (c.sources.includes('who') && !HAS_WHO_CREDS) continue;
    aoVivo(
      `${c.tool} — ${c.protects}`,
      async () => {
        cache.flush();
        const handler = toolRegistry.getHandler(c.tool);
        if (!handler) throw new Error(`tool ${c.tool} is not registered`);
        const r = await handler(c.args);
        const text = (r.content ?? []).map((x) => (x.type === 'text' ? x.text : '')).join('\n');
        if (r.isError) throw new Error(`${c.tool} answered isError: ${text.slice(0, 400)}`);
        c.check(r.structuredContent, text);
      },
      { endpoint: c.id },
    );
  }
});
