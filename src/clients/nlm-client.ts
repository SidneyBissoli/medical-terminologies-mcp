import { HttpClient, HttpError } from '../utils/http.js';
import { cache, CACHE_PREFIX, DEFAULT_TTL } from '../utils/cache.js';
import { rateLimiters } from '../utils/rate-limiter.js';
import { ApiError } from '../types/index.js';
import { extractErrorMessage } from '../utils/extract-error-message.js';

/**
 * NLM Clinical Tables API Configuration
 */
const NLM_CONFIG = {
  /** Base URL for Clinical Tables API (LOINC) */
  clinicalTablesUrl: 'https://clinicaltables.nlm.nih.gov/api',
  /** LOINC answers endpoint */
  loincAnswersUrl: 'https://clinicaltables.nlm.nih.gov/loinc_answers',
  /** LOINC forms endpoint */
  loincFormsUrl: 'https://clinicaltables.nlm.nih.gov/loinc_form_definitions',
} as const;

/**
 * Default LOINC fields to return in search results
 */
const DEFAULT_LOINC_FIELDS = [
  'LOINC_NUM',
  'LONG_COMMON_NAME',
  'COMPONENT',
  'PROPERTY',
  'METHOD_TYP',
  'SHORTNAME',
] as const;

/**
 * The LOINC axes the Clinical Tables API does NOT serve. Its documented field
 * list (clinicaltables.nlm.nih.gov/apidoc/loinc/v3/doc.html, read 2026-11-28)
 * has COMPONENT, PROPERTY and METHOD_TYP but no TIME_ASPCT, SYSTEM,
 * SCALE_TYP, CLASS or STATUS; asked for anyway, it answers null. Until 4.3.0
 * these went out as "" next to fields that do come from the source.
 */
export const LOINC_FIELDS_NOT_SERVED = ['TIME_ASPCT', 'SYSTEM', 'SCALE_TYP', 'CLASS', 'STATUS'] as const;

/** One row of `df` values, read by field name (the order of DEFAULT_LOINC_FIELDS). */
function loincRow(
  fields: string[] | undefined,
): Omit<LOINCItem, 'LOINC_NUM' | 'EXTERNAL_COPYRIGHT_NOTICE' | 'RELATEDNAMES2' | 'CONSUMER_NAME'> {
  const at = (name: (typeof DEFAULT_LOINC_FIELDS)[number]): string =>
    (fields ?? [])[DEFAULT_LOINC_FIELDS.indexOf(name)] || '';
  return {
    LONG_COMMON_NAME: at('LONG_COMMON_NAME'),
    COMPONENT: at('COMPONENT'),
    PROPERTY: at('PROPERTY'),
    METHOD_TYP: at('METHOD_TYP'),
    SHORTNAME: at('SHORTNAME'),
    // Not served by the source (LOINC_FIELDS_NOT_SERVED).
    TIME_ASPCT: '',
    SYSTEM: '',
    SCALE_TYP: '',
    CLASS: '',
    STATUS: '',
  };
}

/**
 * NLM API Client for LOINC, RxNorm, and MeSH
 *
 * Handles:
 * - Rate limiting (10 requests/second for courtesy)
 * - Retry with exponential backoff
 * - Response caching
 */
export class NLMClient {
  private httpClient: HttpClient;

  constructor() {
    this.httpClient = new HttpClient({
      source: CACHE_PREFIX.LOINC,
      headers: {
        'Accept': 'application/json',
      },
    });
  }

  /**
   * Makes a request to the NLM API
   *
   * @param url - Full URL to request
   * @param params - Query parameters
   * @returns API response data
   * @throws ApiError on request failure
   */
  async request<T>(
    url: string,
    params: Record<string, string | number | boolean> = {}
  ): Promise<T> {
    // Apply rate limiting
    await rateLimiters.nlm.acquire();

    try {
      const response = await this.httpClient.get<T>(url, { params });
      return response.data;
    } catch (error) {
      if (error instanceof HttpError) {
        const status = error.status;
        const message = extractErrorMessage(error);

        if (status === 404) {
          throw new ApiError(`Resource not found`, 'NOT_FOUND', status, undefined, { cause: error });
        }
        if (status === 429) {
          throw new ApiError('Rate limit exceeded', 'RATE_LIMIT', status, undefined, { cause: error });
        }

        throw new ApiError(
          `NLM API error: ${message}`,
          'API_ERROR',
          status,
          error.data,
          { cause: error }
        );
      }
      throw error;
    }
  }

  // ===========================================================================
  // LOINC Methods
  // ===========================================================================

  /**
   * Searches for LOINC codes by term
   *
   * @param query - Search term
   * @param maxResults - Maximum results to return (default: 25)
   * @param offset - Results to skip (pagination; default 0)
   * @returns Array of LOINC items
   */
  async searchLOINC(query: string, maxResults: number = 25, offset: number = 0): Promise<LOINCSearchResponse> {
    const cacheKey = `loinc:search:${query}:${maxResults}:${offset}`;

    return cache.getOrSet(
      CACHE_PREFIX.LOINC,
      cacheKey,
      async () => {
        const url = `${NLM_CONFIG.clinicalTablesUrl}/loinc_items/v3/search`;
        // `maxList` "does not support pagination" (the API's doc); the pages
        // after the first use count/offset, which return exactly the next
        // slice of the same ranking (offset 5 + count 5 = items 6-10 of
        // maxList 10, measured 2026-12-02). The first page keeps `maxList`,
        // the request every caller has always made.
        const page: Record<string, number> = offset === 0 ? { maxList: maxResults } : { count: maxResults, offset };
        const response = await this.request<ClinicalTablesResponse>(url, {
          terms: query,
          ...page,
          df: DEFAULT_LOINC_FIELDS.join(','),
          // LOINC License §10: terms with third-party copyright must carry
          // their notice — request it and pass it through verbatim.
          // RELATEDNAMES2 / CONSUMER_NAME are LOINC's own synonyms ("HbA1c"
          // for 4548-4): the server ranks against them (PROGRESS.md 24.5a).
          ef: 'EXTERNAL_COPYRIGHT_NOTICE,RELATEDNAMES2,CONSUMER_NAME',
        });

        // Parse the Clinical Tables API response format
        // [totalCount, codes, extraFieldsObjOrNull, [fields arrays]]
        const [totalCount, codes, extraFields, fieldsArrays] = response;
        const notices = extraFields?.EXTERNAL_COPYRIGHT_NOTICE ?? [];
        const related = extraFields?.RELATEDNAMES2 ?? [];
        const consumer = extraFields?.CONSUMER_NAME ?? [];

        const items: LOINCItem[] = codes.map((code, index) => {
          return {
            LOINC_NUM: code,
            ...loincRow(fieldsArrays[index]),
            EXTERNAL_COPYRIGHT_NOTICE: notices[index] || '',
            RELATEDNAMES2: related[index] || '',
            CONSUMER_NAME: consumer[index] || '',
          };
        });

        return {
          totalCount,
          items,
        };
      },
      DEFAULT_TTL.SEARCH
    );
  }

  /**
   * Gets detailed information for a specific LOINC code by exact LOINC_NUM match.
   *
   * Uses sf=LOINC_NUM to scope the Clinical Tables search to the LOINC_NUM
   * field. Without that scope, the API does ranked text search across all
   * fields, and an unrelated entity whose description happens to contain the
   * code's digits can be ranked above the actual code — making maxList=1
   * miss perfectly valid lookups. With sf=LOINC_NUM, total=0 means the code
   * doesn't exist; total=1 means we got it exactly.
   *
   * @param loincNum - LOINC number (e.g., "2339-0")
   * @returns LOINC item details or null if not found
   */
  async getLOINCDetails(loincNum: string): Promise<LOINCItem | null> {
    const cacheKey = `loinc:details:${loincNum}`;

    return cache.getOrSet(
      CACHE_PREFIX.LOINC,
      cacheKey,
      async () => {
        const url = `${NLM_CONFIG.clinicalTablesUrl}/loinc_items/v3/search`;
        // maxList: 10 because the Clinical Tables search ranks by relevance,
        // not by exact-code match. Codes that are prefixes of others (e.g.
        // "2-1") can be outranked by longer codes that share the prefix, so
        // a maxList of 1 silently returned null for valid LOINC numbers.
        // 10 is large enough to surface the exact match while keeping the
        // payload small.
        const response = await this.request<ClinicalTablesResponse>(url, {
          terms: loincNum,
          sf: 'LOINC_NUM',
          maxList: 10,
          df: DEFAULT_LOINC_FIELDS.join(','),
          // Only fields the API documents; the parser reads these three.
          ef: 'EXTERNAL_COPYRIGHT_NOTICE,RELATEDNAMES2,CONSUMER_NAME',
        });

        const [totalCount, codes, extraFields, fieldsArrays] = response;

        if (totalCount === 0 || codes.length === 0) {
          return null;
        }

        const exactIndex = codes.findIndex(code => code === loincNum);
        if (exactIndex === -1) {
          return null;
        }

        return {
          LOINC_NUM: codes[exactIndex],
          ...loincRow(fieldsArrays[exactIndex]),
          EXTERNAL_COPYRIGHT_NOTICE:
            extraFields?.EXTERNAL_COPYRIGHT_NOTICE?.[exactIndex] || '',
          // Already requested in `ef`; kept so match_value_set can rank a
          // member by LOINC's own synonyms (24.5a).
          RELATEDNAMES2: extraFields?.RELATEDNAMES2?.[exactIndex] || '',
          CONSUMER_NAME: extraFields?.CONSUMER_NAME?.[exactIndex] || '',
        };
      },
      DEFAULT_TTL.LOOKUP
    );
  }

  /**
   * Gets answers for a LOINC code (for forms/questionnaires)
   *
   * @param loincNum - LOINC number
   * @returns Array of answers or empty array if not applicable
   */
  async getLOINCAnswers(loincNum: string): Promise<LOINCAnswer[]> {
    const cacheKey = `loinc:answers:${loincNum}`;

    return cache.getOrSet(
      CACHE_PREFIX.LOINC,
      cacheKey,
      async () => {
        try {
          const response = await this.request<LOINCAnswersResponse>(
            NLM_CONFIG.loincAnswersUrl,
            { loinc_num: loincNum }
          );

          if (!response || !Array.isArray(response)) {
            return [];
          }

          // Field names as the endpoint serves them (captured 2026-10-03:
          // AnswerStringID / DisplayText / SequenceNo / Score). Until 1.18.2 the
          // client read AnswerListId / AnswerStringId / Sequence — names the
          // response never had — so every answer came back with an empty code
          // and sequence 0, and the score was dropped.
          return response.map((item, index) => ({
            answerCode: item.AnswerStringID ?? '',
            answerString: item.DisplayText ?? '',
            sequence: typeof item.SequenceNo === 'number' ? item.SequenceNo : index + 1,
            score: typeof item.Score === 'number' ? item.Score : null,
          }));
        } catch (error) {
          // Return empty array if answers not available
          if (error instanceof ApiError && error.code === 'NOT_FOUND') {
            return [];
          }
          throw error;
        }
      },
      DEFAULT_TTL.LOOKUP
    );
  }

  /**
   * Gets form/panel information for a LOINC code
   *
   * @param loincNum - LOINC number
   * @returns Panel information or null if not a panel
   */
  async getLOINCPanel(loincNum: string): Promise<LOINCPanel | null> {
    const cacheKey = `loinc:panel:${loincNum}`;

    return cache.getOrSet(
      CACHE_PREFIX.LOINC,
      cacheKey,
      async () => {
        try {
          const response = await this.request<LOINCFormResponse>(
            NLM_CONFIG.loincFormsUrl,
            { loinc_num: loincNum }
          );

          if (!response || !response.items || response.items.length === 0) {
            return null;
          }

          // The form definition carries neither `required` nor `displayOrder`
          // (captured 2026-10-03, PHQ-9 panel 44249-1): items come in display
          // order, and whether one is required is not stated — null, never a
          // made-up false. Until 1.18.2 every item read sequence 0, required false.
          const panelItems = response.items.map((item, index) => ({
            loincNum: item.questionCode || '',
            name: item.question || '',
            required: null,
            sequence: index + 1,
          }));

          return {
            loincNum,
            name: response.name || `Panel ${loincNum}`,
            items: panelItems,
          };
        } catch (error) {
          // Return null if panel info not available
          if (error instanceof ApiError && error.code === 'NOT_FOUND') {
            return null;
          }
          throw error;
        }
      },
      DEFAULT_TTL.LOOKUP
    );
  }
}

// =============================================================================
// LOINC Types
// =============================================================================

/**
 * LOINC search response
 */
export interface LOINCSearchResponse {
  totalCount: number;
  items: LOINCItem[];
}

/**
 * Clinical Tables tabular response:
 * [totalCount, codes, extraFieldsObjOrNull (ef), displayFieldsArr (df)]
 */
type ClinicalTablesResponse = [
  number,
  string[],
  Record<string, string[]> | null,
  Array<string[]>,
];

/**
 * LOINC item
 */
export interface LOINCItem {
  LOINC_NUM: string;
  LONG_COMMON_NAME: string;
  COMPONENT: string;
  PROPERTY: string;
  TIME_ASPCT: string;
  SYSTEM: string;
  SCALE_TYP: string;
  METHOD_TYP: string;
  CLASS: string;
  STATUS: string;
  SHORTNAME: string;
  /** LOINC §10: third-party copyright notice of the term; '' when none. */
  EXTERNAL_COPYRIGHT_NOTICE?: string;
  /** LOINC related names, ';'-separated (search only; '' when none). */
  RELATEDNAMES2?: string;
  /** LOINC consumer-friendly name (search only; '' when none). */
  CONSUMER_NAME?: string;
}

/** LOINC's own synonyms for a search item: related names, consumer name, short name. */
export function loincSynonyms(item: Pick<LOINCItem, 'SHORTNAME' | 'RELATEDNAMES2' | 'CONSUMER_NAME'>): string[] {
  return [
    ...(item.RELATEDNAMES2 ?? '').split(';'),
    item.CONSUMER_NAME ?? '',
    item.SHORTNAME ?? '',
  ]
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * LOINC answer for questionnaires
 */
export interface LOINCAnswer {
  /** LOINC answer code (LA…) */
  answerCode: string;
  answerString: string;
  sequence: number;
  /** Numeric score for scored instruments (PHQ-9: 0-3); null when the list has none. */
  score: number | null;
}

/**
 * LOINC panel (collection of related tests)
 */
export interface LOINCPanel {
  loincNum: string;
  name: string;
  items: LOINCPanelItem[];
}

/**
 * Item within a LOINC panel
 */
export interface LOINCPanelItem {
  loincNum: string;
  name: string;
  /** Not stated by the form definition the API serves — always null today. */
  required: boolean | null;
  sequence: number;
}

/**
 * Raw answer response from NLM API
 */
interface LOINCAnswersResponse extends Array<{
  AnswerStringID?: string;
  DisplayText?: string;
  SequenceNo?: number;
  Score?: number | null;
}> {}

/**
 * Raw form response from NLM API
 */
interface LOINCFormResponse {
  name?: string;
  items?: Array<{
    questionCode?: string;
    question?: string;
  }>;
}

/** Singleton client instance */
let nlmClientInstance: NLMClient | null = null;

/**
 * Gets or creates the NLM API client singleton
 * @returns NLM API client instance
 */
export function getNLMClient(): NLMClient {
  if (!nlmClientInstance) {
    nlmClientInstance = new NLMClient();
  }
  return nlmClientInstance;
}
