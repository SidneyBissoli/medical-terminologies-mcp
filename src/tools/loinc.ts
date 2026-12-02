/**
 * LOINC Tools for Medical Terminologies MCP Server
 *
 * - loinc_search: Search for LOINC codes by term
 * - loinc_details: Get detailed information for a LOINC code
 * - loinc_answers: Get answer lists for questionnaire items
 * - loinc_panels: Get panel/form structure for a LOINC code
 *
 * @author Sidney Bissoli
 * @license MIT
 */

import { Tool, CallToolResult } from '@modelcontextprotocol/server';
import { toolRegistry } from '../server-core.js';
import { getNLMClient, LOINCItem, LOINCAnswer, LOINCPanel } from '../clients/nlm-client.js';
import {
  LOINCSearchParamsSchema,
  LOINCByCodeParamsSchema,
  LOINCSearchOutputSchema,
  LOINCDetailsOutputSchema,
  LOINCAnswersOutputSchema,
  LOINCPanelsOutputSchema,
  LOINCSearchOutput,
  LOINCDetailsOutput,
  LOINCAnswersOutput,
  LOINCPanelsOutput,
  LOINC_MAX_OFFSET,
  nextOffset,
} from '../types/index.js';
import { nextPageLine, pastTheEndText, showingRange } from '../utils/page.js';
import {
  buildInputSchema,
  buildOutputSchema,
  handleToolError,
  READ_ONLY_TOOL_ANNOTATIONS,
  naoEncontrado,
} from '../utils/zod-schema.js';
import { medicalProvenance, provenancedResult, withProvenance } from '../provenance.js';

/** All loinc_* responses come from LOINC content via NLM Clinical Tables. */
const loincProvenance = () => medicalProvenance('CLINICALTABLES_LOINC');

function loincItemToOutput(item: LOINCItem): LOINCDetailsOutput {
  return {
    loinc_num: item.LOINC_NUM,
    long_common_name: item.LONG_COMMON_NAME,
    short_name: item.SHORTNAME ?? '',
    component: item.COMPONENT ?? '',
    property: item.PROPERTY ?? '',
    time_aspect: item.TIME_ASPCT ?? '',
    system: item.SYSTEM ?? '',
    scale_type: item.SCALE_TYP ?? '',
    method_type: item.METHOD_TYP ?? '',
    class: item.CLASS ?? '',
    status: item.STATUS ?? '',
    external_copyright_notice: item.EXTERNAL_COPYRIGHT_NOTICE || null,
  };
}

// ============================================================================
// Tool Definitions
// ============================================================================

const loincSearchTool: Tool = {
  name: 'loinc_search',
  title: 'Search LOINC',
  description: `Search for laboratory tests, clinical observations, and measurements in LOINC (Logical Observation Identifiers Names and Codes).

Use this tool to:
- Find LOINC codes for lab tests (e.g., "glucose", "hemoglobin")
- Search for clinical measurements and vital signs
- Look up diagnostic observations

Returns matching LOINC codes with names, components, and properties.`,
  inputSchema: buildInputSchema(LOINCSearchParamsSchema),
  outputSchema: buildOutputSchema(withProvenance(LOINCSearchOutputSchema)),
  annotations: READ_ONLY_TOOL_ANNOTATIONS,
};

const loincDetailsTool: Tool = {
  name: 'loinc_details',
  title: 'LOINC Code Details',
  description: `Get detailed information about a specific LOINC code.

Use this tool to:
- Get the full name and description of a LOINC code
- Find the component, property, timing, and system
- Check the scale type and method

Provide a LOINC number in format "XXXXX-X" (e.g., "2339-0" for Glucose).`,
  inputSchema: buildInputSchema(LOINCByCodeParamsSchema),
  outputSchema: buildOutputSchema(withProvenance(LOINCDetailsOutputSchema)),
  annotations: READ_ONLY_TOOL_ANNOTATIONS,
};

const loincAnswersTool: Tool = {
  name: 'loinc_answers',
  title: 'LOINC Answer Lists',
  description: `Get the list of valid answers for a LOINC questionnaire item.

Use this tool to:
- Find valid response options for survey questions
- Get answer codes (LA…) for data entry validation
- Get the item scores of scored instruments (e.g. PHQ-9: "Not at all" = 0 … "Nearly every day" = 3)

Returns each answer with its LOINC answer code (LA…), text, display order and score (null when the list has none). A valid LOINC code without a defined answer list (e.g. a numeric lab such as 2339-0) returns an empty list; a code LOINC does not know returns a "not found" error.

Only applicable to LOINC codes that represent questions with defined answer sets. For the questions of a whole questionnaire, use loinc_panels; to find a code by name, use loinc_search.`,
  inputSchema: buildInputSchema(LOINCByCodeParamsSchema),
  outputSchema: buildOutputSchema(withProvenance(LOINCAnswersOutputSchema)),
  annotations: READ_ONLY_TOOL_ANNOTATIONS,
};

const loincPanelsTool: Tool = {
  name: 'loinc_panels',
  title: 'LOINC Panel Structure',
  description: `Get the structure of a LOINC panel or form.

Use this tool to:
- See all tests included in a panel (e.g., CBC, metabolic panel)
- Get the structure of assessment forms
- Find related observations grouped together

Returns the list of LOINC codes that make up the panel.`,
  inputSchema: buildInputSchema(LOINCByCodeParamsSchema),
  outputSchema: buildOutputSchema(withProvenance(LOINCPanelsOutputSchema)),
  annotations: READ_ONLY_TOOL_ANNOTATIONS,
};

// ============================================================================
// Formatters
// ============================================================================

function formatLOINCItem(item: LOINCItem, index?: number): string {
  const lines: string[] = [];
  const prefix = index !== undefined ? `${index + 1}. ` : '';

  lines.push(`${prefix}**${item.LOINC_NUM}** - ${item.LONG_COMMON_NAME || item.SHORTNAME}`);

  const details: string[] = [];
  if (item.COMPONENT) details.push(`Component: ${item.COMPONENT}`);
  if (item.PROPERTY) details.push(`Property: ${item.PROPERTY}`);
  if (item.METHOD_TYP) details.push(`Method: ${item.METHOD_TYP}`);

  if (details.length > 0) {
    lines.push(`   ${details.join(' | ')}`);
  }

  if (item.EXTERNAL_COPYRIGHT_NOTICE) {
    lines.push(`   Copyright: ${item.EXTERNAL_COPYRIGHT_NOTICE}`);
  }

  return lines.join('\n');
}

function formatLOINCDetails(item: LOINCItem): string {
  const lines: string[] = [];

  lines.push(`# ${item.LOINC_NUM} - ${item.LONG_COMMON_NAME}`);
  lines.push('');

  if (item.SHORTNAME) {
    lines.push(`**Short Name:** ${item.SHORTNAME}`);
  }

  lines.push('');
  lines.push('## Attributes');
  lines.push('');
  lines.push(`| Attribute | Value |`);
  lines.push(`|-----------|-------|`);
  lines.push(`| Component | ${item.COMPONENT || 'none in the source'} |`);
  lines.push(`| Property | ${item.PROPERTY || 'none in the source'} |`);
  lines.push(`| Method | ${item.METHOD_TYP || 'none in the source'} |`);
  lines.push('');
  // Never filled in here: until 4.3.0 "Active" was printed for every term.
  lines.push(
    `_Time, system, scale, class and status are not served by the NLM Clinical Tables API; see https://loinc.org/${item.LOINC_NUM}/._`,
  );

  // LOINC License §10: terms with third-party copyright carry their
  // notice verbatim wherever the term content is displayed.
  if (item.EXTERNAL_COPYRIGHT_NOTICE) {
    lines.push('');
    lines.push(`> **Third-party copyright:** ${item.EXTERNAL_COPYRIGHT_NOTICE}`);
  }

  return lines.join('\n');
}

function formatLOINCAnswers(loincNum: string, answers: LOINCAnswer[]): string {
  const lines: string[] = [];

  lines.push(`# Answers for ${loincNum}`);
  lines.push('');

  if (answers.length === 0) {
    lines.push('No predefined answers available for this LOINC code.');
    lines.push('');
    lines.push('This may mean:');
    lines.push('- The code represents a numeric measurement (not a questionnaire)');
    lines.push('- The code has free-text responses');
    lines.push('- Answer list is not defined in LOINC');
  } else {
    lines.push(`Found ${answers.length} answer(s):`);
    lines.push('');
    const scored = answers.some((a) => a.score !== null);
    lines.push(scored ? '| # | Code | Answer | Score |' : '| # | Code | Answer |');
    lines.push(scored ? '|---|------|--------|-------|' : '|---|------|--------|');

    for (const answer of answers) {
      const base = `| ${answer.sequence} | ${answer.answerCode} | ${answer.answerString} |`;
      lines.push(scored ? `${base} ${answer.score ?? '—'} |` : base);
    }
  }

  return lines.join('\n');
}

function formatLOINCPanel(panel: LOINCPanel | null, loincNum: string): string {
  const lines: string[] = [];

  if (!panel) {
    lines.push(`# Panel Information for ${loincNum}`);
    lines.push('');
    lines.push('No panel structure found for this LOINC code.');
    lines.push('');
    lines.push('This may mean:');
    lines.push('- The code is not a panel/form');
    lines.push('- The code represents an individual observation');
    lines.push('- Panel definition is not available');
    return lines.join('\n');
  }

  lines.push(`# ${panel.name}`);
  lines.push(`LOINC: ${panel.loincNum}`);
  lines.push('');
  lines.push(`## Panel Members (${panel.items.length} items)`);
  lines.push('');

  if (panel.items.length > 0) {
    // `required` is null when the source does not state it; the column only
    // appears when at least one item says yes or no.
    const stated = panel.items.some((i) => i.required !== null);
    lines.push(stated ? '| # | LOINC | Name | Required |' : '| # | LOINC | Name |');
    lines.push(stated ? '|---|-------|------|----------|' : '|---|-------|------|');

    for (const item of panel.items) {
      const base = `| ${item.sequence} | ${item.loincNum} | ${item.name} |`;
      const req = item.required === null ? '—' : item.required ? 'Yes' : 'No';
      lines.push(stated ? `${base} ${req} |` : base);
    }
  }

  return lines.join('\n');
}

// ============================================================================
// Tool Handlers
// ============================================================================

async function handleLOINCSearch(args: Record<string, unknown>): Promise<CallToolResult> {
  try {
    const params = LOINCSearchParamsSchema.parse(args);
    const client = getNLMClient();
    // The schema bounds offset at LOINC_MAX_OFFSET and max_results at 100, so
    // offset + count never passes the source's 7,500 ("Bad request" beyond).
    const results = await client.searchLOINC(params.query, params.max_results, params.offset);
    const shown = results.items.length;
    // Clinical Tables serves only the first 7,500 results: a page that would
    // start past LOINC_MAX_OFFSET is not offered, and the text says why.
    const reachable = Math.min(results.totalCount, LOINC_MAX_OFFSET + 100);
    const candidate = nextOffset(params.offset, shown, reachable);
    const next = candidate !== null && candidate <= LOINC_MAX_OFFSET ? candidate : null;

    const structured: LOINCSearchOutput = {
      query: params.query,
      total_count: results.totalCount,
      shown_count: shown,
      offset: params.offset,
      next_offset: next,
      items: results.items.map(loincItemToOutput),
    };

    if (shown === 0) {
      return provenancedResult({
        text:
          results.totalCount > 0
            ? pastTheEndText(params.query, 'LOINC', params.offset, results.totalCount)
            : `No LOINC codes found for "${params.query}".`,
        structured,
        provenance: loincProvenance(),
      });
    }

    const formatted = results.items
      .map((item, index) => formatLOINCItem(item, params.offset + index))
      .join('\n\n');

    const header = `## LOINC Search Results for "${params.query}"\n\nFound ${results.totalCount} total results (showing ${params.offset === 0 ? shown : showingRange(params.offset, shown)}):\n\n`;
    const ceiling =
      next === null && params.offset + shown < results.totalCount
        ? `\n\n_The source serves only the first ${LOINC_MAX_OFFSET + 100} of the ${results.totalCount} results: narrow the query to reach the rest._`
        : '';

    return provenancedResult({
      text: header + formatted + nextPageLine(params.offset, shown, results.totalCount, next) + ceiling,
      structured,
      provenance: loincProvenance(),
    });
  } catch (error) {
    return handleToolError(error);
  }
}

async function handleLOINCDetails(args: Record<string, unknown>): Promise<CallToolResult> {
  try {
    const params = LOINCByCodeParamsSchema.parse(args);
    const client = getNLMClient();
    const item = await client.getLOINCDetails(params.loinc_num);

    if (!item) {
      return naoEncontrado(
        `LOINC code "${params.loinc_num}" not found. Please verify the code is correct.`,
      );
    }

    const structured: LOINCDetailsOutput = loincItemToOutput(item);

    return provenancedResult({
      text: formatLOINCDetails(item),
      structured,
      provenance: loincProvenance(),
    });
  } catch (error) {
    return handleToolError(error);
  }
}

async function handleLOINCAnswers(args: Record<string, unknown>): Promise<CallToolResult> {
  try {
    const params = LOINCByCodeParamsSchema.parse(args);
    const client = getNLMClient();
    const answers = await client.getLOINCAnswers(params.loinc_num);

    // The endpoint answers 404 both for "valid code without an answer list"
    // and "no such code" (measured 2026-10-03: 2339-0 and 99999-9 alike), so an
    // empty list is checked against the code itself before it is called
    // "no answers" — a wrong code must not read as a valid one.
    if (answers.length === 0) {
      const item = await client.getLOINCDetails(params.loinc_num);
      if (!item) {
        return naoEncontrado(
          `LOINC code not found: ${params.loinc_num}. Check the number, or find it by name with loinc_search.`,
        );
      }
    }

    const structured: LOINCAnswersOutput = {
      loinc_num: params.loinc_num,
      answers: answers.map((a) => ({
        sequence: a.sequence,
        answer_code: a.answerCode,
        answer_string: a.answerString,
        score: a.score,
      })),
    };

    return provenancedResult({
      text: formatLOINCAnswers(params.loinc_num, answers),
      structured,
      provenance: loincProvenance(),
    });
  } catch (error) {
    return handleToolError(error);
  }
}

async function handleLOINCPanels(args: Record<string, unknown>): Promise<CallToolResult> {
  try {
    const params = LOINCByCodeParamsSchema.parse(args);
    const client = getNLMClient();
    const panel = await client.getLOINCPanel(params.loinc_num);

    const structured: LOINCPanelsOutput = {
      loinc_num: params.loinc_num,
      panel: panel
        ? {
            loinc_num: panel.loincNum,
            name: panel.name,
            items: panel.items.map((it) => ({
              sequence: it.sequence,
              loinc_num: it.loincNum,
              name: it.name,
              required: it.required,
            })),
          }
        : null,
    };

    return provenancedResult({
      text: formatLOINCPanel(panel, params.loinc_num),
      structured,
      provenance: loincProvenance(),
    });
  } catch (error) {
    return handleToolError(error);
  }
}

// ============================================================================
// Tool Registration
// ============================================================================

toolRegistry.register(loincSearchTool, handleLOINCSearch);
toolRegistry.register(loincDetailsTool, handleLOINCDetails);
toolRegistry.register(loincAnswersTool, handleLOINCAnswers);
toolRegistry.register(loincPanelsTool, handleLOINCPanels);
