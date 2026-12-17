/**
 * SDK v2 registration layer — the single place where the module-level
 * registries (populated by the side-effect imports below) are projected
 * onto a fresh `McpServer`.
 *
 * Design decisions of the v2 migration (Fase Medical, Sessão 02):
 *
 * - The advertised JSON Schemas are the exact objects `buildInputSchema` /
 *   `buildOutputSchema` already produce — passed through the SDK's
 *   `fromJsonSchema` so `tools/list` stays byte-identical to the 1.x
 *   surface. We do NOT hand the SDK the Zod schemas: its own emitter
 *   would re-derive slightly different JSON, and the tool files' JSON is
 *   the canonical published surface.
 *
 * - `fromJsonSchema` gets a permissive validator: SDK-level validation is
 *   deliberately OFF, matching the 1.x behavior where the low-level
 *   `Server` never validated. Input validation stays inside each handler
 *   (Zod, via `handleToolError`) so invalid arguments keep producing the
 *   pedagogical `isError` text results instead of protocol-level
 *   InvalidParams errors. Output validation is covered by the schema
 *   fixture tests, not at runtime.
 *   NOTE the SDK still requires `structuredContent` on every non-error
 *   result of a tool that declares `outputSchema` — that check runs
 *   before any validator and cannot be disabled.
 *
 * - The dispatcher behavior of the 1.x server-core is preserved verbatim
 *   in the `handle` wrapper: `recordInvocation` (StatsCounter, hosted
 *   only) fires after every handler resolution (including `isError`
 *   results), unexpected throws are logged and wrapped into an error
 *   result, and the optional `record` hook (UsageTracker on the Worker)
 *   sees `tool_call`/`tool_error` events — names and counts only, never
 *   arguments or results.
 */

import {
  McpServer,
  fromJsonSchema,
  type jsonSchemaValidator,
  type JsonSchemaValidator,
  type JsonSchemaValidatorResult,
  type JsonSchemaType,
  type Prompt,
  type StandardSchemaWithJSON,
} from '@modelcontextprotocol/server';
import {
  SERVER_INFO,
  SERVER_INSTRUCTIONS,
  SERVER_TITLE,
  SERVER_WEBSITE_URL,
  SERVER_ICONS,
  toolRegistry,
  promptRegistry,
  resourceRegistry,
  type ToolHandler,
} from './server-core.js';
import { espelharTituloNasAnotacoes } from '@sbissoli/mcp-surface/anotacoes';
import { logger } from './utils/logger.js';
import { recordInvocation } from './utils/stats.js';
import { runWithFetchMeta } from './utils/fetch-meta.js';
import { retrievalOfCall, withUpstreamCalls } from './utils/upstream.js';
import type { RetrievalInput } from '@sbissoli/mcp-provenance';
import { classeAnexada, classifyError, classifyThrown, errorText, paramNames } from './call-shape.js';
import { comClasse } from './utils/zod-schema.js';

// Tool side-effect imports — each module registers its tools at load time.
// This is now the ONLY place that needs the full list; both entry points
// (src/index.ts and the Worker) reach the registries through this module.
// The meta-test in src/index.test.ts pins the list against src/{tools,
// prompts,resources}/*.ts.
import './tools/icd11.js';
import './tools/icf.js';
import './tools/loinc.js';
import './tools/rxnorm.js';
import './tools/mesh.js';
import './tools/crosswalk.js';
import './tools/value-set.js';
import './tools/functioning.js';
import './tools/harmonize.js';
import './tools/atc.js';
import './tools/cid10.js';
import './tools/versioning.js';
// `search`/`fetch` (ChatGPT Deep Research contract) — registered last so the
// wire order keeps the terminology tools first.
import './tools/deep-research.js';

// Prompts — orchestration templates exposed to MCP clients
import './prompts/index.js';

// Resources — static reference content exposed by URI
import './resources/index.js';
// Stats counter resource — DO-backed on Workers, placeholder on stdio
import './resources/stats.js';
import { announceServedVersions } from './discover.js';

/**
 * Validator provider that accepts every value. See the module docstring:
 * SDK-level validation is intentionally disabled to keep 1.x behavior
 * (handlers validate with Zod and return pedagogical error results).
 */
const permissiveValidator: jsonSchemaValidator = {
  getValidator<T>(): JsonSchemaValidator<T> {
    return (input: unknown): JsonSchemaValidatorResult<T> => ({
      valid: true,
      data: input as T,
      errorMessage: undefined,
    });
  },
};

/** Advertise an existing JSON Schema verbatim, without SDK-side validation. */
function passthroughSchema(schema: unknown): StandardSchemaWithJSON {
  return fromJsonSchema(schema as JsonSchemaType, permissiveValidator);
}

/**
 * Rebuilds a prompt's `argsSchema` from its wire-format `arguments` list.
 * The SDK derives `prompts/list` arguments back from this schema via
 * properties + required, so the round trip preserves name/description/
 * required exactly.
 */
function promptArgsSchema(prompt: Prompt): StandardSchemaWithJSON | undefined {
  const args = prompt.arguments ?? [];
  if (args.length === 0) return undefined;
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const arg of args) {
    properties[arg.name] = {
      type: 'string',
      ...(arg.description !== undefined ? { description: arg.description } : {}),
    };
    if (arg.required) required.push(arg.name);
  }
  return passthroughSchema({
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
  });
}

/**
 * Optional per-tool usage hook: `tool_call` fires on every invocation,
 * `tool_error` additionally when the call fails (error result or throw).
 * The stdio entry passes nothing; the Cloudflare Worker passes its
 * UsageTracker Durable Object recorder.
 */
/**
 * A FORMA da chamada, quando o chamador sabe informá-la: nomes dos parâmetros
 * e classe do erro. Opcional para não quebrar quem já registra só nome e
 * desfecho (o stdio não passa recorder nenhum). Ver src/call-shape.ts para a
 * razão de gravar a forma e não o conteúdo.
 */
export interface FormaDaChamada {
  params: string;
  classe: string;
  /**
   * The upstream measurement of THIS call (trips, attempts, anomalies — the
   * raw `{requests, attempts, anomalies}` of `@sbissoli/mcp-upstream`), or
   * `null` when the call made no trip. It goes to the telemetry row
   * (blob11/double4/double5 on the Worker), never into the response: it is
   * captured inside the `withUpstreamCalls` scope by `handle`, because the
   * recorder runs after that scope has closed.
   */
  obtencao?: RetrievalInput | null;
}

export type ToolUsageRecorder = (
  kind: 'tool_call' | 'tool_error',
  name: string,
  forma?: FormaDaChamada,
) => void;

/**
 * Registers every tool, resource, and prompt from the module registries
 * onto a given `McpServer`. Kept separate from `createServer` so the
 * Cloudflare Worker (which builds its own `McpServer` per request) can
 * reuse the exact same registrations.
 */
export function registerAll(server: McpServer, record?: ToolUsageRecorder): void {
  // The Claude Connectors Directory reads a tool's display title from
  // `annotations.title` (directory policy, item 5E), not from its own `title`:
  // the shared piece mirrors one into the other before any registration. Here,
  // and not in createServer, because the Worker calls registerAll directly.
  espelharTituloNasAnotacoes(server);
  const handle = (name: string, handler: ToolHandler) =>
    async (args: unknown) => {
      let obtencao: RetrievalInput | null = null;
      try {
        // Two ambient collectors per dispatch, both AsyncLocalStorage:
        // fetch-meta gives the provenance block the REAL upstream extraction
        // instant per source (cache hits keep the original fetch instant —
        // src/utils/fetch-meta.ts); the upstream collectors count the trips,
        // attempts and anomalies of each source for the `retrieval` block
        // (src/utils/upstream.ts). `search`/`fetch` go through here too.
        const result = await runWithFetchMeta(() =>
          withUpstreamCalls(async () => {
            try {
              return await handler((args ?? {}) as Record<string, unknown>);
            } finally {
              // Still inside the collectors: the recorder below runs after
              // they close, so the measurement is taken here (thrown or not).
              obtencao = retrievalOfCall();
            }
          }),
        );
        // Fire-and-forget stats increment (StatsCounter DO on the hosted
        // endpoint, no-op on stdio). Counts every dispatch that resolved,
        // including isError results — same semantics as the 1.x dispatcher.
        recordInvocation(name);
        const forma = { params: paramNames(args), classe: '', obtencao };
        record?.('tool_call', name, forma);
        if (result.isError === true) {
          // The class the handler attached by the error's TYPE beats the
          // phrase; the phrase stays for errors born without one.
          const classe = classeAnexada(result) ?? classifyError(errorText(result));
          record?.('tool_error', name, { ...forma, classe });
        }
        return result;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.error({ tool: name, err: errorMessage }, 'Tool handler failed');
        // `classifyThrown` e não `classifyError`: aqui o OBJETO do erro existe,
        // e o tipo dele separa bug nosso (`TypeError` & cia. -> `defeito`) de
        // condição da fonte. Pela mensagem, um `TypeError` caía em `outro`.
        const forma = { params: paramNames(args), classe: classifyThrown(error), obtencao };
        record?.('tool_call', name, forma);
        record?.('tool_error', name, forma);
        // The class just recorded rides on the result too, so the result
        // never leaves without one (no literal `isError` outside the helpers).
        return comClasse(
          {
            content: [
              {
                type: 'text' as const,
                text: `Error executing tool "${name}": ${errorMessage}`,
              },
            ],
            isError: true,
          },
          forma.classe,
        );
      }
    };

  for (const tool of toolRegistry.getTools()) {
    const handler = toolRegistry.getHandler(tool.name);
    if (!handler) continue; // registry invariant: register() always pairs them
    server.registerTool(
      tool.name,
      {
        ...(tool.title !== undefined ? { title: tool.title } : {}),
        description: tool.description,
        inputSchema: passthroughSchema(tool.inputSchema),
        ...(tool.outputSchema !== undefined
          ? { outputSchema: passthroughSchema(tool.outputSchema) }
          : {}),
        ...(tool.annotations !== undefined ? { annotations: tool.annotations } : {}),
      },
      handle(tool.name, handler),
    );
  }

  for (const prompt of promptRegistry.getPrompts()) {
    const handler = promptRegistry.getHandler(prompt.name);
    if (!handler) continue;
    const argsSchema = promptArgsSchema(prompt);
    server.registerPrompt(
      prompt.name,
      {
        // Display title. The registry name is a kebab-case identifier
        // (`find-medical-code`); `mcpscore` flags prompts without a human title
        // (`prompts_titles_present`), and a client picker shows the title.
        // Derived from the name, so a prompt added later cannot forget it.
        title: displayTitle(prompt.name),
        description: prompt.description,
        ...(argsSchema !== undefined ? { argsSchema } : {}),
      },
      async (args: unknown) => handler((args ?? {}) as Record<string, string | undefined>),
    );
  }

  for (const resource of resourceRegistry.getResources()) {
    const handler = resourceRegistry.getHandler(resource.uri);
    if (!handler) continue;
    server.registerResource(
      resource.name,
      resource.uri,
      {
        // Resource names here are already human-readable ("CID-10 chapters"),
        // so the title IS the name — but it has to be declared, or the client
        // shows the URI and `mcpscore` fails `resources_titles_present`.
        title: resource.name,
        ...(resource.description !== undefined ? { description: resource.description } : {}),
        ...(resource.mimeType !== undefined ? { mimeType: resource.mimeType } : {}),
      },
      async (uri: URL) => handler(uri.href),
    );
  }
}

/**
 * Builds a fresh, fully registered `McpServer`. Side-effect-free beyond
 * object allocation — no transport is connected, so it is safe to call
 * from tests and once per request on stateless HTTP transports.
 */
/**
 * Turns a kebab-case prompt identifier into a display title
 * (`cid10-portuguese-lookup` -> `Cid10 Portuguese Lookup`). Derived rather than
 * hand-written so a prompt added later cannot ship without one.
 */
function displayTitle(nome: string): string {
  return nome
    .split(/[-_]/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

export function createServer(): McpServer {
  const server = new McpServer(
    {
      name: SERVER_INFO.name,
      version: SERVER_INFO.version,
      title: SERVER_TITLE,
      websiteUrl: SERVER_WEBSITE_URL,
      icons: SERVER_ICONS,
    },
    { instructions: SERVER_INSTRUCTIONS },
  );
  registerAll(server);
  // Announce every protocol revision this server actually serves on
  // `server/discover`, not only the modern ones the SDK filters — see
  // src/discover.ts.
  announceServedVersions(server);
  return server;
}
