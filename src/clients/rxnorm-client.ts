/**
 * RxNorm API Client
 *
 * Provides access to RxNorm (Normalized names for clinical drugs)
 * through the NIH RxNav REST API.
 *
 * @see https://rxnav.nlm.nih.gov/RxNormAPIs.html
 * @author Sidney Bissoli
 * @license MIT
 */

import { HttpClient, HttpError } from '../utils/http.js';
import { cache, CACHE_PREFIX, DEFAULT_TTL } from '../utils/cache.js';
import { rateLimiters } from '../utils/rate-limiter.js';
import { ApiError } from '../types/index.js';
import { extractErrorMessage } from '../utils/extract-error-message.js';

/**
 * RxNorm API Configuration
 */
const RXNORM_CONFIG = {
  /** Base URL for RxNorm REST API */
  baseUrl: 'https://rxnav.nlm.nih.gov/REST',
} as const;

/**
 * RxNorm API Client
 *
 * Handles:
 * - Rate limiting (20 requests/second)
 * - Retry with exponential backoff
 * - Response caching
 */
/**
 * Os dois term types que compõem "princípio ativo" no RxNav: IN (ingrediente)
 * e MIN (ingrediente múltiplo).
 *
 * O separador que o RxNav espera é o sinal de mais LITERAL (`tty=IN+MIN`).
 * Como a query é montada por URLSearchParams (form-urlencoding), o caractere
 * que sai como '+' é o ESPAÇO — um '+' aqui sairia "%2B" e o RxNav responde
 * 400. Ver o comentário em getIngredients e o teste que guarda a URL crua.
 */
export const TTY_INGREDIENTES = 'IN MIN';

/**
 * Whether an RxNorm concept has more than one active ingredient: a MIN, or a
 * product named with RxNorm's " / " ingredient separator ("glipizide 5 MG /
 * metformin hydrochloride 500 MG Oral Tablet"; single-ingredient names never
 * carry it).
 */
export function isMultiIngredient(concept: { tty: string; name: string }): boolean {
  return concept.tty === 'MIN' || concept.name.includes(' / ');
}

export class RxNormClient {
  private httpClient: HttpClient;

  constructor() {
    this.httpClient = new HttpClient({
      source: CACHE_PREFIX.RXNORM,
      baseURL: RXNORM_CONFIG.baseUrl,
      headers: {
        'Accept': 'application/json',
      },
    });
  }

  /**
   * Makes a request to the RxNorm API
   *
   * @param path - API path (without base URL)
   * @param params - Query parameters
   * @returns API response data
   * @throws ApiError on request failure
   */
  async request<T>(
    path: string,
    params: Record<string, string | number | boolean> = {}
  ): Promise<T> {
    // Apply rate limiting
    await rateLimiters.rxnorm.acquire();

    try {
      const response = await this.httpClient.get<T>(path, { params });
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
          `RxNorm API error: ${message}`,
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
  // RxNorm Methods
  // ===========================================================================

  /**
   * Searches for drugs by name
   *
   * @param name - Drug name to search
   * @returns Array of drug concepts
   */
  async searchDrugs(name: string): Promise<RxNormDrugSearchResult> {
    const cacheKey = `rxnorm:search:${name}`;

    return cache.getOrSet(
      CACHE_PREFIX.RXNORM,
      cacheKey,
      async () => {
        const response = await this.request<RxNormDrugsResponse>('/drugs.json', {
          name,
        });

        if (!response.drugGroup?.conceptGroup) {
          return { drugs: [] };
        }

        const drugs: RxNormDrug[] = [];
        for (const group of response.drugGroup.conceptGroup) {
          if (group.conceptProperties) {
            for (const prop of group.conceptProperties) {
              drugs.push({
                rxcui: prop.rxcui,
                name: prop.name,
                synonym: prop.synonym || '',
                tty: prop.tty,
                language: prop.language || 'ENG',
              });
            }
          }
        }

        return { drugs };
      },
      DEFAULT_TTL.SEARCH
    );
  }

  /**
   * Gets approximate matches for a drug name
   *
   * @param term - Search term
   * @param maxResults - Maximum results (default: 25)
   * @returns Array of approximate matches
   */
  async getApproximateMatch(term: string, maxResults: number = 25): Promise<RxNormApproximateMatch[]> {
    const cacheKey = `rxnorm:approx:${term}:${maxResults}`;

    return cache.getOrSet(
      CACHE_PREFIX.RXNORM,
      cacheKey,
      async () => {
        const response = await this.request<RxNormApproxResponse>('/approximateTerm.json', {
          term,
          maxEntries: maxResults,
          // Active concepts only. Without it RxNav ranks retired RxCUIs first:
          // "metformin 500 mg" got 316256 (SCDC, obsolete since 2009) as its
          // top candidate, a code nobody should store and whose ATC no
          // longer resolves (measured 2026-11-28; option=1 drops it).
          option: 1,
        });

        if (!response.approximateGroup?.candidate) {
          return [];
        }

        return response.approximateGroup.candidate.map(c => ({
          rxcui: c.rxcui,
          rxaui: c.rxaui || '',
          name: c.name || '',
          source: c.source || '',
          score: parseInt(c.score) || 0,
          rank: parseInt(c.rank) || 0,
        }));
      },
      DEFAULT_TTL.SEARCH
    );
  }

  /**
   * Gets concept details by RxCUI
   *
   * @param rxcui - RxNorm Concept Unique Identifier
   * @returns Concept details or null if not found
   */
  async getConcept(rxcui: string): Promise<RxNormConcept | null> {
    const cacheKey = `rxnorm:concept:${rxcui}`;

    return cache.getOrSet(
      CACHE_PREFIX.RXNORM,
      cacheKey,
      async () => {
        try {
          // First get properties (required). An RxCUI that does not exist
          // is NOT a 404 here: RxNav answers 200 with an empty object `{}`
          // (measured 2026-09-28 for 999999999), so the absence test is the
          // missing `properties` key — the 404 branch below is kept for the
          // day upstream changes its mind.
          const propsResponse = await this.request<RxNormPropertiesResponse>(`/rxcui/${rxcui}/properties.json`);

          const props = propsResponse.properties;
          if (!props) {
            return null;
          }

          // Then the status (optional — never fail the concept over it).
          // `/rxcui/{id}/status.json` is dead upstream: 404 for VALID
          // concepts (161, 6809 — measured 2026-09-28), which meant every
          // concept lookup paid one failing trip and `retrieval.requests`
          // counted it. `/historystatus.json` is the live replacement
          // (getRxcuiHistoryStatus): the status sits in `metaData.status`
          // and the remap targets in `derivedConcepts.remappedConcept[]`.
          let status: { status: string; remappedTo: string[] } | undefined;
          try {
            const historyResponse = await this.request<RxNormHistoryStatusResponse>(
              `/rxcui/${rxcui}/historystatus.json`
            );
            const history = historyResponse.rxcuiStatusHistory;
            if (history?.metaData?.status) {
              status = {
                status: history.metaData.status,
                remappedTo: (history.derivedConcepts?.remappedConcept ?? [])
                  .map((c) => c.remappedRxCui)
                  .filter((id): id is string => Boolean(id)),
              };
            }
          } catch {
            // Status endpoint failed, continue without it
          }

          return {
            rxcui: props.rxcui,
            name: props.name,
            synonym: props.synonym || '',
            tty: props.tty,
            language: props.language || 'ENG',
            suppress: props.suppress || 'N',
            umlscui: props.umlscui || '',
            status: status?.status || 'Active',
            remappedTo: status?.remappedTo || [],
          };
        } catch (error) {
          if (error instanceof ApiError && error.code === 'NOT_FOUND') {
            return null;
          }
          throw error;
        }
      },
      DEFAULT_TTL.LOOKUP
    );
  }

  /**
   * Gets all related concepts for an RxCUI
   *
   * @param rxcui - RxNorm Concept Unique Identifier
   * @returns Related concepts grouped by relationship type
   */
  async getRelatedConcepts(rxcui: string): Promise<RxNormRelatedGroup[]> {
    const cacheKey = `rxnorm:related:${rxcui}`;

    return cache.getOrSet(
      CACHE_PREFIX.RXNORM,
      cacheKey,
      async () => {
        const response = await this.request<RxNormAllRelatedResponse>(`/rxcui/${rxcui}/allrelated.json`);

        if (!response.allRelatedGroup?.conceptGroup) {
          return [];
        }

        return response.allRelatedGroup.conceptGroup
          .filter(g => g.conceptProperties && g.conceptProperties.length > 0)
          .map(g => ({
            tty: g.tty,
            concepts: g.conceptProperties!.map(p => ({
              rxcui: p.rxcui,
              name: p.name,
              synonym: p.synonym || '',
              tty: p.tty,
              language: p.language || 'ENG',
            })),
          }));
      },
      DEFAULT_TTL.LOOKUP
    );
  }

  /**
   * Gets active ingredients for a drug
   *
   * @param rxcui - RxNorm Concept Unique Identifier
   * @returns Array of ingredient concepts
   */
  async getIngredients(rxcui: string): Promise<RxNormIngredient[]> {
    const cacheKey = `rxnorm:ingredients:${rxcui}`;

    return cache.getOrSet(
      CACHE_PREFIX.RXNORM,
      cacheKey,
      async () => {
        const response = await this.request<RxNormRelatedResponse>(`/rxcui/${rxcui}/related.json`, {
          // ATENÇÃO: o separador de TTYs do RxNav é o sinal de mais LITERAL na
          // URL (`tty=IN+MIN`), e quem monta a query aqui é URLSearchParams,
          // que aplica form-urlencoding: um '+' no VALOR vira "%2B" e o RxNav
          // responde 400 "Path or Query Parameter error" — era o defeito que
          // fazia rxnorm_ingredients falhar 100% das vezes (14 de 14 chamadas
          // em 28 dias, medido em 2026-09-10). Espaço é o caractere que o
          // form-urlencoding serializa COMO '+', então "IN MIN" chega ao
          // RxNav como `tty=IN+MIN`. Não "conserte" este espaço para um '+'.
          // Guardado por src/clients/rxnorm-client.test.ts.
          tty: TTY_INGREDIENTES,
        });

        if (!response.relatedGroup?.conceptGroup) {
          return [];
        }

        const ingredients: RxNormIngredient[] = [];
        for (const group of response.relatedGroup.conceptGroup) {
          if (group.conceptProperties) {
            for (const prop of group.conceptProperties) {
              ingredients.push({
                rxcui: prop.rxcui,
                name: prop.name,
                tty: prop.tty,
                isMultiple: prop.tty === 'MIN',
              });
            }
          }
        }

        // RxNorm relates an ingredient, a salt or a single-drug component to
        // every multi-ingredient concept CONTAINING it: metformin (6809) came
        // back with 17 combinations ("glipizide / metformin", …) listed as
        // its ingredients (measured 2026-11-29). A MIN is the concept's own
        // only when the concept has more than one ingredient.
        const singleIngredient = ingredients.filter((i) => i.tty === 'IN').length <= 1;
        return singleIngredient ? ingredients.filter((i) => i.tty !== 'MIN') : ingredients;
      },
      DEFAULT_TTL.LOOKUP
    );
  }

  /**
   * Gets drug classes for an RxCUI
   *
   * @param rxcui - RxNorm Concept Unique Identifier
   * @returns Array of drug classes
   */
  async getDrugClasses(rxcui: string): Promise<RxNormDrugClass[]> {
    const cacheKey = `rxnorm:classes:${rxcui}`;

    return cache.getOrSet(
      CACHE_PREFIX.RXNORM,
      cacheKey,
      async () => {
        const response = await this.request<RxClassResponse>(`/rxclass/class/byRxcui.json`, {
          rxcui,
        });

        if (!response.rxclassDrugInfoList?.rxclassDrugInfo) {
          return [];
        }

        // byRxcui answers with one row per (related concept × class): for an
        // ingredient it repeats each class once per product containing it —
        // 429 rows, 20 distinct, for metformin (measured 2026-11-28). Keep one
        // entry per class and relationship. SNOMED CT rows are dropped: the
        // RxNav terms put SNOMED CT content in RxClass under the SNOMED CT
        // Affiliate licence, which this server does not hold.
        //
        // The related concepts include the COMBINATION products that contain
        // the drug, and their classes belong to the partner ingredient: for
        // metformin, "A10BB Sulfonylureas" came only from glipizide/metformin
        // and "A10BD Combinations…" only from combinations (measured
        // 2026-11-28). Rows from a multi-ingredient concept are dropped unless
        // the concept asked about is itself a combination.
        const self = await this.getProperties(rxcui);
        const keepCombinations = self !== null && isMultiIngredient(self);
        const seen = new Set<string>();
        const classes: RxNormDrugClass[] = [];
        for (const info of response.rxclassDrugInfoList.rxclassDrugInfo) {
          if (info.relaSource === 'SNOMEDCT') continue;
          if (!keepCombinations && info.minConcept && isMultiIngredient(info.minConcept)) continue;
          const source = info.rela || info.relaSource || '';
          const item = info.rxclassMinConceptItem;
          const key = `${item.classId}|${item.classType}|${source}`;
          if (seen.has(key)) continue;
          seen.add(key);
          classes.push({
            classId: item.classId,
            className: item.className,
            classType: item.classType,
            source,
          });
        }
        return classes;
      },
      DEFAULT_TTL.LOOKUP
    );
  }

  /**
   * Gets NDC codes for an RxCUI
   *
   * @param rxcui - RxNorm Concept Unique Identifier
   * @returns Array of NDC codes with package info
   */
  async getNDCs(rxcui: string): Promise<RxNormNDC[]> {
    const cacheKey = `rxnorm:ndcs:${rxcui}`;

    return cache.getOrSet(
      CACHE_PREFIX.RXNORM,
      cacheKey,
      async () => {
        const response = await this.request<RxNormNDCResponse>(`/rxcui/${rxcui}/allndcs.json`, {
          history: 0,
        });

        // allndcs answers { ndcConcept: { ndcTime: [{ ndc: [...], startDate,
        // endDate }] } }; history=0 keeps the NDCs active now. Until 4.1.1 the
        // parser read the ndcGroup shape of a DIFFERENT endpoint (ndcs.json),
        // pinned by a fixture of the empty case, so every RxCUI came back
        // with no NDCs (measured 2026-11-28: 515 for RxCUI 861007).
        const times = response.ndcConcept?.ndcTime ?? [];
        const ndcs = new Set<string>();
        for (const t of times) {
          for (const ndc of t.ndc ?? []) ndcs.add(ndc);
        }
        return [...ndcs].map(ndc => ({ ndc, rxcui }));
      },
      DEFAULT_TTL.LOOKUP
    );
  }

  // ===========================================================================
  // ATC (Anatomical Therapeutic Chemical) Methods
  //
  // ATC is the WHO Collaborating Centre's classification of drugs by organ
  // system + therapeutic + pharmacological + chemical properties. WHOCC
  // distributes the official base under a paid subscription, but NLM's
  // RxClass exposes the same code/name pairs free via REST. These methods
  // wrap the relevant RxClass endpoints (same host as RxNorm proper, so
  // they reuse the rxnorm rate limiter, retry, and cache).
  //
  // Code shape: "A10BA02" → A (anatomical) / A10 (therapeutic) / A10B
  // (pharmacological) / A10BA (chemical) / A10BA02 (substance). RxClass
  // returns ATC1-4 codes and the full 7-char substance code; both are
  // surfaced.
  // ===========================================================================

  /**
   * Looks up ATC classifications for a drug by name. Returns one entry
   * per ATC code the drug belongs to (a single drug typically maps to one
   * substance code; combination products map to multiple).
   *
   * @param drugName - Free-text drug name (brand or generic)
   * @returns Array of ATC matches, or empty if drug is unknown
   */
  async getATCByDrugName(drugName: string): Promise<RxNormATCMatch[]> {
    const cacheKey = `atc:bydrug:${drugName.toLowerCase()}`;

    return cache.getOrSet(
      CACHE_PREFIX.RXNORM,
      cacheKey,
      async () => {
        const response = await this.request<RxClassResponse>(
          '/rxclass/class/byDrugName.json',
          { drugName, relaSource: 'ATC' },
        );

        const list = response.rxclassDrugInfoList?.rxclassDrugInfo ?? [];
        return list.map((info) => ({
          rxcui: info.minConcept?.rxcui ?? '',
          drug_name: info.minConcept?.name ?? '',
          tty: info.minConcept?.tty ?? '',
          atc_code: info.rxclassMinConceptItem.classId,
          atc_name: info.rxclassMinConceptItem.className,
          atc_level_type: info.rxclassMinConceptItem.classType,
        }));
      },
      DEFAULT_TTL.LOOKUP,
    );
  }

  /**
   * Name and term type of an RxCUI, or null when RxNav answers `{}` (unknown
   * or retired RxCUI — measured for 999999999 and the obsolete 316256).
   */
  async getProperties(rxcui: string): Promise<{ rxcui: string; name: string; tty: string } | null> {
    return cache.getOrSet(
      CACHE_PREFIX.RXNORM,
      `rxnorm:properties:${rxcui}`,
      async () => {
        const response = await this.request<RxNormPropertiesResponse>(`/rxcui/${rxcui}/properties.json`);
        const p = response.properties;
        return p ? { rxcui: p.rxcui, name: p.name, tty: p.tty } : null;
      },
      DEFAULT_TTL.LOOKUP,
    );
  }

  /**
   * ATC classes of a concept, read from its active ingredient(s): the
   * ingredient itself (IN, MIN); for anything else (salt, component,
   * product, brand), its ingredient, or its multi-ingredient concept when it
   * has more than one ingredient. Only the rows RxClass files under that ingredient are kept —
   * byRxcui on metformin also returns the 13 combinations that contain it.
   *
   * Replaces the name lookup for term harmonization: `byDrugName` answers
   * `{}` for "metformin 500 mg" and only combination classes for "metformin
   * hydrochloride" (measured 2026-11-28).
   *
   * @returns the classes (possibly empty), or null when the RxCUI does not
   *   resolve (unknown or retired)
   */
  async getATCForConcept(rxcui: string): Promise<RxNormATCMatch[] | null> {
    const props = await this.getProperties(rxcui);
    if (!props) return null;

    let basis: string[];
    if (props.tty === 'IN' || props.tty === 'MIN') {
      basis = [rxcui];
    } else {
      const related = await this.getIngredients(rxcui);
      const ins = related.filter((i) => i.tty === 'IN').map((i) => i.rxcui);
      const mins = related.filter((i) => i.tty === 'MIN').map((i) => i.rxcui);
      // Only a concept with more than one ingredient IS a combination. A
      // single-drug salt or component (860974 "metformin hydrochloride 500
      // MG") is also related to every MIN that contains it — 4.3.0's first
      // cut read those and gave "metformin 500 mg" the combination class
      // (measured live 2026-11-29).
      basis = ins.length > 1 && mins.length > 0 ? mins : ins;
    }

    const seen = new Set<string>();
    const out: RxNormATCMatch[] = [];
    for (const ingredient of basis) {
      const response = await cache.getOrSet(
        CACHE_PREFIX.RXNORM,
        `atc:byrxcui:${ingredient}`,
        () =>
          this.request<RxClassResponse>('/rxclass/class/byRxcui.json', {
            rxcui: ingredient,
            relaSource: 'ATC',
          }),
        DEFAULT_TTL.LOOKUP,
      );
      for (const info of response.rxclassDrugInfoList?.rxclassDrugInfo ?? []) {
        if (info.minConcept?.rxcui !== ingredient) continue;
        const item = info.rxclassMinConceptItem;
        if (seen.has(item.classId)) continue;
        seen.add(item.classId);
        out.push({
          rxcui: ingredient,
          drug_name: info.minConcept.name,
          tty: info.minConcept.tty,
          atc_code: item.classId,
          atc_name: item.className,
          atc_level_type: item.classType,
        });
      }
    }
    return out;
  }

  /**
   * Looks up an ATC code's name and level type. Works for ATC levels 1-4
   * (1-5 character codes: e.g., `A`, `A10`, `A10B`, `A10BA`). Returns
   * null for level-5 substance codes (7 chars, e.g., `A10BA02`) — the
   * RxClass `byId` endpoint doesn't expose them and they should be looked
   * up via `getATCByDrugName` instead.
   *
   * @param atcCode - ATC code at level 1-4
   * @returns Code details or null if not found / wrong level
   */
  async getATCByCode(atcCode: string): Promise<RxNormATCClass | null> {
    const cacheKey = `atc:bycode:${atcCode.toUpperCase()}`;

    return cache.getOrSet(
      CACHE_PREFIX.RXNORM,
      cacheKey,
      async () => {
        try {
          const response = await this.request<RxClassByIdResponse>(
            '/rxclass/class/byId.json',
            { classId: atcCode },
          );
          const item = response.rxclassMinConceptList?.rxclassMinConcept?.[0];
          if (!item) return null;
          return {
            atc_code: item.classId,
            atc_name: item.className,
            atc_level_type: item.classType,
          };
        } catch (error) {
          if (error instanceof ApiError && error.code === 'NOT_FOUND') {
            return null;
          }
          throw error;
        }
      },
      DEFAULT_TTL.LOOKUP,
    );
  }

  /**
   * Lists drugs (RxNorm ingredients/multi-ingredient concepts) that belong
   * to a given ATC class. RxClass returns `nodeAttr` per drug with the
   * substance-level ATC code (`SourceId`); we surface that as
   * `source_atc_code` so callers can disambiguate when the input is an
   * ATC1-4 class containing multiple substances.
   *
   * @param atcCode - ATC code at any level (level 1-4 returns multiple
   *                  substances; level 5 returns a single substance)
   * @returns Array of drug members
   */
  async getATCMembers(atcCode: string): Promise<RxNormATCMember[]> {
    const cacheKey = `atc:members:${atcCode.toUpperCase()}`;

    return cache.getOrSet(
      CACHE_PREFIX.RXNORM,
      cacheKey,
      async () => {
        try {
          const response = await this.request<RxClassMembersResponse>(
            '/rxclass/classMembers.json',
            { classId: atcCode, relaSource: 'ATC' },
          );
          const list = response.drugMemberGroup?.drugMember ?? [];
          return list.map((m) => {
            const sourceId = m.nodeAttr?.find(
              (a) => a.attrName === 'SourceId',
            )?.attrValue;
            return {
              rxcui: m.minConcept.rxcui,
              name: m.minConcept.name,
              tty: m.minConcept.tty,
              source_atc_code: sourceId ?? '',
            };
          });
        } catch (error) {
          if (error instanceof ApiError && error.code === 'NOT_FOUND') {
            return [];
          }
          throw error;
        }
      },
      DEFAULT_TTL.LOOKUP,
    );
  }

  /**
   * Gets RxCUI by NDC code
   *
   * @param ndc - National Drug Code
   * @returns RxCUI or null if not found
   */
  async getRxcuiByNDC(ndc: string): Promise<string | null> {
    const cacheKey = `rxnorm:ndc2rxcui:${ndc}`;

    return cache.getOrSet(
      CACHE_PREFIX.RXNORM,
      cacheKey,
      async () => {
        const response = await this.request<RxNormIdGroupResponse>(`/ndcstatus.json`, {
          ndc,
        });

        if (!response.ndcStatus?.rxcui) {
          return null;
        }

        return response.ndcStatus.rxcui;
      },
      DEFAULT_TTL.LOOKUP
    );
  }
}

// =============================================================================
// RxNorm Types
// =============================================================================

/**
 * Drug search result
 */
export interface RxNormDrugSearchResult {
  drugs: RxNormDrug[];
}

/**
 * Basic drug concept
 */
export interface RxNormDrug {
  rxcui: string;
  name: string;
  synonym: string;
  tty: string;
  language: string;
}

/**
 * Approximate match result
 */
export interface RxNormApproximateMatch {
  rxcui: string;
  rxaui: string;
  name: string;
  /** Vocabulary the matched atom came from (RXNORM, VANDF, ATC…); '' when absent. */
  source: string;
  score: number;
  rank: number;
}

/**
 * Full concept details
 */
export interface RxNormConcept {
  rxcui: string;
  name: string;
  synonym: string;
  tty: string;
  language: string;
  suppress: string;
  umlscui: string;
  status: string;
  remappedTo: string[];
}

/**
 * Related concept group
 */
export interface RxNormRelatedGroup {
  tty: string;
  concepts: RxNormDrug[];
}

/**
 * Ingredient
 */
export interface RxNormIngredient {
  rxcui: string;
  name: string;
  tty: string;
  isMultiple: boolean;
}

/**
 * Drug class
 */
export interface RxNormDrugClass {
  classId: string;
  className: string;
  classType: string;
  source: string;
}

/**
 * NDC code
 */
export interface RxNormNDC {
  ndc: string;
  rxcui: string;
}

/**
 * ATC classification match for a drug (one row per ATC code the drug
 * belongs to). The drug fields come from RxNorm; the atc_* fields come
 * from RxClass.
 */
export interface RxNormATCMatch {
  rxcui: string;
  drug_name: string;
  tty: string;
  atc_code: string;
  atc_name: string;
  atc_level_type: string;
}

/**
 * ATC class details for lookup by code (no drug context).
 */
export interface RxNormATCClass {
  atc_code: string;
  atc_name: string;
  atc_level_type: string;
}

/**
 * Drug that belongs to an ATC class. `source_atc_code` is the
 * substance-level (5th level, 7-char) ATC code RxClass attaches via
 * nodeAttr; useful for disambiguating when the queried class is at
 * ATC1-4 (e.g., `A10BA` returns metformin and phenformin, each with
 * its own substance-level code).
 */
export interface RxNormATCMember {
  rxcui: string;
  name: string;
  tty: string;
  source_atc_code: string;
}

// =============================================================================
// API Response Types
// =============================================================================

interface RxNormDrugsResponse {
  drugGroup?: {
    conceptGroup?: Array<{
      tty: string;
      conceptProperties?: Array<{
        rxcui: string;
        name: string;
        synonym?: string;
        tty: string;
        language?: string;
      }>;
    }>;
  };
}

interface RxNormApproxResponse {
  approximateGroup?: {
    candidate?: Array<{
      rxcui: string;
      rxaui?: string;
      name?: string;
      source?: string;
      score: string;
      rank: string;
    }>;
  };
}

interface RxNormPropertiesResponse {
  properties?: {
    rxcui: string;
    name: string;
    synonym?: string;
    tty: string;
    language?: string;
    suppress?: string;
    umlscui?: string;
  };
}

/** Shape of `/rxcui/{id}/historystatus.json` (getRxcuiHistoryStatus); only the keys read here. */
interface RxNormHistoryStatusResponse {
  rxcuiStatusHistory?: {
    metaData?: {
      status?: string;
      remappedDate?: string;
    };
    derivedConcepts?: {
      remappedConcept?: Array<{
        remappedRxCui?: string;
        remappedName?: string;
        remappedTTY?: string;
        remappedActive?: string;
      }>;
    };
  };
}

interface RxNormAllRelatedResponse {
  allRelatedGroup?: {
    conceptGroup?: Array<{
      tty: string;
      conceptProperties?: Array<{
        rxcui: string;
        name: string;
        synonym?: string;
        tty: string;
        language?: string;
      }>;
    }>;
  };
}

interface RxNormRelatedResponse {
  relatedGroup?: {
    conceptGroup?: Array<{
      tty: string;
      conceptProperties?: Array<{
        rxcui: string;
        name: string;
        synonym?: string;
        tty: string;
        language?: string;
      }>;
    }>;
  };
}

interface RxClassResponse {
  rxclassDrugInfoList?: {
    rxclassDrugInfo?: Array<{
      // Present when the query is byDrugName / byRxcui (the drug context
      // is part of the response). Absent for other RxClass shapes.
      minConcept?: {
        rxcui: string;
        name: string;
        tty: string;
      };
      rxclassMinConceptItem: {
        classId: string;
        className: string;
        classType: string;
      };
      rela?: string;
      // Vocabulary the class comes from (ATC, ATCPROD, MEDRT, VA, SNOMEDCT…).
      relaSource?: string;
    }>;
  };
}

interface RxClassByIdResponse {
  rxclassMinConceptList?: {
    rxclassMinConcept?: Array<{
      classId: string;
      className: string;
      classType: string;
    }>;
  };
}

interface RxClassMembersResponse {
  drugMemberGroup?: {
    drugMember?: Array<{
      minConcept: {
        rxcui: string;
        name: string;
        tty: string;
      };
      nodeAttr?: Array<{ attrName: string; attrValue: string }>;
    }>;
  };
}

interface RxNormNDCResponse {
  ndcConcept?: {
    ndcTime?: Array<{
      ndc?: string[];
      startDate?: string;
      endDate?: string;
    }>;
  } | null;
}

interface RxNormIdGroupResponse {
  ndcStatus?: {
    rxcui?: string;
  };
}

/** Singleton client instance */
let rxnormClientInstance: RxNormClient | null = null;

/**
 * Gets or creates the RxNorm API client singleton
 * @returns RxNorm API client instance
 */
export function getRxNormClient(): RxNormClient {
  if (!rxnormClientInstance) {
    rxnormClientInstance = new RxNormClient();
  }
  return rxnormClientInstance;
}
