/**
 * Answer eval runner (layer 4b; questions in `answers.ts`).
 *
 *   npx tsx src/evals/run-answers.ts                      # production endpoint
 *   npx tsx src/evals/run-answers.ts --url http://localhost:8787/mcp
 *   npx tsx src/evals/run-answers.ts --only a-mesh_tree a-atc_classify
 *
 * Each question is one `claude -p` session that sees ONLY this server
 * (`--strict-mcp-config`, claude.ai connectors off, `--restricted`: no
 * user/project settings, hooks or code-running tools, `--tools ""`: no
 * built-in tools at all). The model therefore answers from this server or
 * not at all.
 *
 * COST: runs on the Claude subscription of the logged-in CLI, NOT the API —
 * but only if ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN are absent: with a key
 * in the environment Claude Code bills the API (portfolio lesson of
 * 2026-09-07). The runner removes both from the child's environment. The
 * "total_cost_usd" the CLI reports is an informative equivalent, not a charge.
 * `--bare` is NOT used: it only authenticates by API key.
 *
 * A question passes when every `mustMatch` matches the final answer, no
 * `mustNotMatch` does, and the intended tool (or an `alsoOk`) was called.
 * Results: evals/results/answers-<date>.md. Exit 1 when any question fails.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ANSWER_QUESTIONS, type AnswerQuestion } from './answers.js';

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const URL = flag('--url') ?? 'https://medical.sidneybissoli.com/mcp';
const MODEL = flag('--model') ?? 'sonnet';
const CONCURRENCY = Number(flag('--concurrency') ?? 3);
const onlyIdx = argv.indexOf('--only');
const ONLY = onlyIdx >= 0 ? argv.slice(onlyIdx + 1).filter((a) => !a.startsWith('--')) : [];
const SERVER = 'medical';
const PREFIX = `mcp__${SERVER}__`;

// A neutral working directory: no CLAUDE.md, no project memory.
const workdir = mkdtempSync(join(tmpdir(), 'medical-answers-'));
const mcpConfig = join(workdir, 'mcp.json');
writeFileSync(mcpConfig, JSON.stringify({ mcpServers: { [SERVER]: { type: 'http', url: URL } } }));

interface Outcome {
  q: AnswerQuestion;
  answer: string;
  toolsCalled: string[];
  toolOk: boolean;
  missing: string[];
  forbidden: string[];
  error?: string;
  seconds: number;
}

function ask(q: AnswerQuestion): Promise<Outcome> {
  const env: NodeJS.ProcessEnv = { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  const args = [
    '-p', q.question,
    '--restricted', '--strict-mcp-config', '--mcp-config', mcpConfig,
    '--allowedTools', `${PREFIX}*`, '--tools', '',
    '--model', MODEL, '--output-format', 'stream-json', '--verbose',
  ];
  const t0 = Date.now();
  return new Promise((resolve) => {
    const child = spawn('claude', args, { cwd: workdir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    const timer = setTimeout(() => child.kill(), 300_000);
    child.on('close', (code) => {
      clearTimeout(timer);
      const seconds = Math.round((Date.now() - t0) / 1000);
      const toolsCalled: string[] = [];
      let answer = '';
      let error: string | undefined;
      for (const line of out.split('\n')) {
        if (!line.trim()) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.type === 'assistant') {
          for (const c of msg.message?.content ?? []) {
            if (c.type === 'tool_use' && String(c.name).startsWith(PREFIX)) toolsCalled.push(c.name.slice(PREFIX.length));
          }
        }
        if (msg.type === 'result') {
          answer = String(msg.result ?? '');
          if (msg.is_error) error = `result error: ${msg.subtype}`;
        }
      }
      if (!answer && !error) error = `exit ${code}: ${err.trim().slice(0, 300)}`;
      const accepted = [q.tool, ...(q.alsoOk ?? [])];
      resolve({
        q,
        answer,
        toolsCalled,
        toolOk: toolsCalled.some((t) => accepted.includes(t)),
        missing: q.mustMatch.filter((r) => !r.test(answer)).map(String),
        forbidden: (q.mustNotMatch ?? []).filter((r) => r.test(answer)).map(String),
        error,
        seconds,
      });
    });
  });
}

const questions = ONLY.length > 0 ? ANSWER_QUESTIONS.filter((q) => ONLY.includes(q.id)) : ANSWER_QUESTIONS;
const outcomes: Outcome[] = [];
let next = 0;
async function worker(): Promise<void> {
  while (next < questions.length) {
    const q = questions[next++];
    const o = await ask(q);
    const pass = !o.error && o.toolOk && o.missing.length === 0 && o.forbidden.length === 0;
    console.log(`${pass ? 'ok  ' : 'FAIL'} ${q.id} (${o.seconds}s) tools=[${o.toolsCalled.join(',')}]${o.error ? ' ' + o.error : ''}${o.missing.length ? ' missing ' + o.missing.join(' ') : ''}${o.forbidden.length ? ' forbidden ' + o.forbidden.join(' ') : ''}`);
    outcomes.push(o);
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, questions.length) }, worker));

outcomes.sort((a, b) => ANSWER_QUESTIONS.indexOf(a.q) - ANSWER_QUESTIONS.indexOf(b.q));
const failed = outcomes.filter((o) => o.error || !o.toolOk || o.missing.length || o.forbidden.length);
const date = new Date().toISOString().slice(0, 10);
const lines = [
  `# Answer eval — ${date}`,
  '',
  `Endpoint: ${URL} · model: ${MODEL} · ${outcomes.length - failed.length}/${outcomes.length} passed`,
  '',
  '| Question | Result | Tools called | Problem |',
  '|---|---|---|---|',
  ...outcomes.map((o) => {
    const ok = !(o.error || !o.toolOk || o.missing.length || o.forbidden.length);
    const problem = [
      o.error,
      !o.toolOk ? `expected ${[o.q.tool, ...(o.q.alsoOk ?? [])].join(' or ')}` : '',
      o.missing.length ? `missing ${o.missing.join(' ')}` : '',
      o.forbidden.length ? `forbidden ${o.forbidden.join(' ')}` : '',
    ].filter(Boolean).join('; ');
    // Escape the backslash first, then the pipe, so a cell cannot break the table.
    const cell = problem.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
    return `| ${o.q.id} | ${ok ? 'pass' : '**FAIL**'} | ${o.toolsCalled.join(', ')} | ${cell} |`;
  }),
  '',
  // Four-backtick fence: the model's answer may itself contain ``` blocks.
  ...failed.flatMap((o) => [`## ${o.q.id}`, '', `> ${o.q.question}`, '', '````', o.answer.slice(0, 3000), '````', '']),
];
mkdirSync(join(process.cwd(), 'evals', 'results'), { recursive: true });
const file = join(process.cwd(), 'evals', 'results', `answers-${date}.md`);
writeFileSync(file, lines.join('\n'));
console.log(`\n${outcomes.length - failed.length}/${outcomes.length} passed — ${file}`);
process.exit(failed.length > 0 ? 1 : 0);
