import { HttpClient, HttpError } from '../utils/http.js';
import { cache, CACHE_PREFIX, DEFAULT_TTL } from '../utils/cache.js';
import { rateLimiters } from '../utils/rate-limiter.js';
import { ApiError, CachedToken, OAuthTokenResponse } from '../types/index.js';
import { extractErrorMessage } from '../utils/extract-error-message.js';
import { createClientLogger } from '../utils/logger.js';
import { getEnv } from '../utils/env.js';

const log = createClientLogger('who');

/**
 * WHO ICD-11 API Configuration
 *
 * `releaseId` is read from WHO_ICD11_RELEASE_ID at module load so operators
 * can pin to a specific release (e.g., '2024-01', '2025-01') without
 * waiting for a package update. WHO publishes a new release roughly
 * yearly; the default tracks the release this version of the package was
 * tested against.
 */
/**
 * The ICD-11 release the server queries when WHO_ICD11_RELEASE_ID is unset —
 * the ONE place this default lives. `provenance.ts` (data_vintage) and
 * `tools/versioning.ts` (terminology_versions) read it from here: until
 * 2026-09-03 each carried its own copy and `terminology_versions` told users
 * "2024-01" while every query went to 2026-01.
 */
export const WHO_ICD11_DEFAULT_RELEASE = '2026-01';

const WHO_CONFIG = {
  /** Base URL for ICD-11 API */
  apiBaseUrl: 'https://id.who.int/icd',
  /** OAuth2 token endpoint */
  tokenUrl: 'https://icdaccessmanagement.who.int/connect/token',
  /** OAuth2 scope */
  scope: 'icdapi_access',
  releaseId: process.env.WHO_ICD11_RELEASE_ID ?? WHO_ICD11_DEFAULT_RELEASE,
  /** Linearization for MMS (Mortality and Morbidity Statistics) */
  linearization: 'mms',
} as const;

/**
 * The WHO linearizations this client reads. `mms` is ICD-11 for Mortality and
 * Morbidity Statistics; `icf` is the International Classification of
 * Functioning, Disability and Health, served by the same ICD-API, the same
 * OAuth credential and the same release (measured in production 2026-11-23,
 * PROGRESS.md 24.2: /release/11/2026-01/icf/codeinfo/d450 → "Walking").
 */
export type WhoLinearization = 'mms' | 'icf';

/** The ICD-11 release every request of this process queries (pin or env override). */
export function getICD11ReleaseId(): string {
  return WHO_CONFIG.releaseId;
}

/**
 * Cache key for OAuth token
 */
const TOKEN_CACHE_KEY = 'who_oauth_token';

/**
 * An ICD-10 code: one letter and two digits, optionally a subdivision.
 *
 * No ICD-11 MMS code has this shape — they run four characters or more
 * (`BA00`, `5A11`, `1A00-1A0Z`) — so a match is a safe signal that the caller
 * brought a code from the wrong classification, and this server owns the
 * converter for exactly that.
 */
const FORMATO_CID10 = /^[A-TV-Z]\d{2}(\.\d{1,2})?$/i;

/**
 * The message a caller gets when ICD-11 has no such code.
 *
 * Exported because it is the contract the tools are judged by: it must name
 * the code, name the release, and name the tool that finds the right value.
 */
/**
 * A block (range) code, the way the MMS prints it: `1A00-1A0Z`, `5A10-5A2Y`,
 * `BA00.0-BA0Z.Z`. The WHO API has no `/codeinfo/` for these — only leaf
 * codes resolve there — yet they are what `icd11_hierarchy` itself hands back
 * as parents (with `code` empty and `codeRange` set). An agent that walks up
 * and then asks for the children of the block it was just given got
 * "not found": a dead end built into the tool's own output. Measured on
 * 2026-09-13 as the recurring `nao_encontrado` with `code,direction` filled
 * from a residential network, after the ICD-10-shaped inputs had already
 * been explained away.
 */
export const FORMATO_INTERVALO = /^([0-9A-Z]{4}(?:\.[0-9A-Z]+)?)-([0-9A-Z]{4}(?:\.[0-9A-Z]+)?)$/i;

export function codigoIcd11NaoEncontrado(codeOrUri: string): string {
  if (codeOrUri.startsWith('http')) {
    return (
      `ICD-11 entity "${codeOrUri}" was not found in release ${WHO_CONFIG.releaseId}. ` +
      'Only URIs returned by icd11_search resolve here; entity URIs from other ICD releases do not.'
    );
  }
  const comum =
    `ICD-11 code "${codeOrUri}" was not found in release ${WHO_CONFIG.releaseId}. ` +
    'ICD-11 codes look like "BA00", "5A11" or "1A00-1A0Z".';
  if (FORMATO_CID10.test(codeOrUri)) {
    return (
      `${comum} "${codeOrUri}" has the shape of an ICD-10 code — use map_icd10_to_icd11 to ` +
      'convert it, or cid10_search to check it first.'
    );
  }
  return `${comum} Use icd11_search to find the code by name, or icd11_chapters to browse.`;
}

/**
 * WHO ICD-11 API Client with OAuth2 authentication
 *
 * Handles:
 * - OAuth2 client credentials flow
 * - Automatic token refresh before expiry
 * - Rate limiting (5 requests/second)
 * - Retry with exponential backoff
 * - Response caching
 */
export class WHOClient {
  private clientId: string;
  private clientSecret: string;
  private httpClient: HttpClient;
  private icfHttpClient: HttpClient;
  private tokenClient: HttpClient;

  /**
   * Creates a new WHO API client
   * @throws Error if credentials are not configured
   */
  constructor() {
    this.clientId = getEnv('WHO_CLIENT_ID') ?? '';
    this.clientSecret = getEnv('WHO_CLIENT_SECRET') ?? '';

    if (!this.clientId || !this.clientSecret) {
      throw new ApiError(
        'WHO API credentials not configured. Set WHO_CLIENT_ID and WHO_CLIENT_SECRET environment variables.',
        'AUTH_CONFIG_ERROR'
      );
    }

    this.httpClient = new HttpClient({
      source: CACHE_PREFIX.ICD11,
      baseURL: WHO_CONFIG.apiBaseUrl,
      headers: {
        'Accept': 'application/json',
        'API-Version': 'v2',
      },
    });
    // ICF rides the same host and token but is its own source: its trips land
    // in the `icf` collector, so an answer mixing ICD-11 and ICF gives each
    // block the diagnostics of ITS linearization.
    this.icfHttpClient = new HttpClient({
      source: CACHE_PREFIX.ICF,
      baseURL: WHO_CONFIG.apiBaseUrl,
      headers: {
        'Accept': 'application/json',
        'API-Version': 'v2',
      },
    });
    // The OAuth token is infrastructure, not data: its trips are counted
    // under their own source so no ICD-11 provenance block inherits them
    // (the same reason `cacheMetaFor` never receives the `token` prefix).
    this.tokenClient = new HttpClient({
      source: CACHE_PREFIX.TOKEN,
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    });
  }

  /**
   * Obtains an OAuth2 access token using client credentials flow
   * Caches the token for reuse (50 min TTL, tokens expire in 60 min)
   *
   * @returns Access token string
   * @throws ApiError if token request fails
   */
  private async getAccessToken(): Promise<string> {
    // Check cache first
    const cachedToken = cache.get<CachedToken>(CACHE_PREFIX.TOKEN, TOKEN_CACHE_KEY);
    if (cachedToken && cachedToken.expiresAt > Date.now()) {
      log.debug('Using cached OAuth token');
      return cachedToken.accessToken;
    }

    // Request new token. Retry (5xx/429/network) and the 15 s ceiling are
    // the shared fetch's policy for the `token` source (src/utils/upstream.ts).
    const tokenResponse = (
      await this.tokenClient.post<OAuthTokenResponse>(
        WHO_CONFIG.tokenUrl,
        new URLSearchParams({
          client_id: this.clientId,
          client_secret: this.clientSecret,
          grant_type: 'client_credentials',
          scope: WHO_CONFIG.scope,
        }).toString(),
      )
    ).data;

    // Honor the API's real expires_in with a 60s safety margin so we
    // refresh before the token actually expires. Floor at 60s in case the
    // server ever returns an absurdly short lifetime; fall back to
    // DEFAULT_TTL.TOKEN if expires_in is missing from the response.
    const expiresIn = tokenResponse.expires_in ?? DEFAULT_TTL.TOKEN;
    const ttlSeconds = Math.max(60, expiresIn - 60);
    const cachedTokenData: CachedToken = {
      accessToken: tokenResponse.access_token,
      expiresAt: Date.now() + ttlSeconds * 1000,
    };
    cache.set(CACHE_PREFIX.TOKEN, TOKEN_CACHE_KEY, cachedTokenData, ttlSeconds);

    log.info('New OAuth token obtained and cached');
    return tokenResponse.access_token;
  }

  /**
   * Makes an authenticated request to the WHO ICD-11 API
   *
   * @param path - API path (without base URL)
   * @param params - Query parameters
   * @param language - Language code (default: 'en')
   * @returns API response data
   * @throws ApiError on request failure
   */
  async request<T>(
    path: string,
    params: Record<string, string | number | boolean> = {},
    language: string = 'en',
    linearization: WhoLinearization = 'mms'
  ): Promise<T> {
    // Apply rate limiting
    await rateLimiters.who.acquire();

    const token = await this.getAccessToken();

    // Build full URL for debugging
    const fullUrl = `${WHO_CONFIG.apiBaseUrl}${path}`;

    log.debug({ url: fullUrl, params, language }, 'HTTP request');

    try {
      const startTime = Date.now();
      const client = linearization === 'icf' ? this.icfHttpClient : this.httpClient;
      const response = await client.get<T>(path, {
        params,
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept-Language': language,
        },
      });
      const duration = Date.now() - startTime;
      log.debug({ duration }, 'HTTP response OK');
      return response.data;
    } catch (error) {
      if (error instanceof HttpError) {
        const status = error.status;
        const responseData = error.data;
        const message = extractErrorMessage(error);

        log.error({ status, data: responseData }, 'HTTP error response');

        // Handle specific error codes
        if (status === 401) {
          // Token expired, clear cache and retry
          cache.delete(CACHE_PREFIX.TOKEN, TOKEN_CACHE_KEY);
          throw new ApiError('Authentication failed - token expired', 'AUTH_EXPIRED', status, undefined, { cause: error });
        }
        if (status === 404) {
          throw new ApiError(`Resource not found: ${path}`, 'NOT_FOUND', status, undefined, { cause: error });
        }
        if (status === 429) {
          throw new ApiError('Rate limit exceeded', 'RATE_LIMIT', status, undefined, { cause: error });
        }

        throw new ApiError(
          `WHO API error: ${message}`,
          'API_ERROR',
          status,
          error.data,
          { cause: error }
        );
      }
      throw error;
    }
  }

  /**
   * Searches for ICD-11 entities by text query
   *
   * @param query - Search text
   * @param language - Language code
   * @param maxResults - Maximum results to return (1-100)
   * @returns Search results with matching entities
   */
  async search(
    query: string,
    language: string = 'en',
    maxResults: number = 25,
    subtrees: string[] = [],
  ): Promise<ICD11SearchResponse> {
    return this.searchLinearization('mms', query, language, maxResults, subtrees);
  }

  /**
   * Searches the ICF linearization (same release and credential as ICD-11).
   * `medicalCodingMode` stays off: it exists to steer MMS coding (residual
   * categories, postcoordination) and has no documented meaning for ICF.
   */
  async searchICF(
    query: string,
    language: string = 'en',
    maxResults: number = 25,
    subtrees: string[] = [],
  ): Promise<ICD11SearchResponse> {
    return this.searchLinearization('icf', query, language, maxResults, subtrees);
  }

  private async searchLinearization(
    linearization: WhoLinearization,
    query: string,
    language: string,
    maxResults: number,
    // PROGRESS.md 24.4b: entity URIs whose subtrees bound the search — the
    // WHO's own `subtreesFilter` (swagger v2: "the search will be performed
    // on the entities provided and their descendants").
    subtrees: string[] = [],
  ): Promise<ICD11SearchResponse> {
    // Each linearization has its own cache prefix, so provenance reads the
    // fetch instant of THIS linearization (cacheMetaFor is keyed by prefix).
    const cachePrefix = linearization === 'icf' ? CACHE_PREFIX.ICF : CACHE_PREFIX.ICD11;
    const cacheKey = `search:${query}:${language}:${maxResults}:${subtrees.join(',')}`;
    const cached = cache.get<ICD11SearchResponse>(cachePrefix, cacheKey);

    if (cached) {
      log.debug({ cacheKey }, 'Cache hit');
      return cached;
    }

    log.debug({ cacheKey }, 'Cache miss');
    return cache.getOrSet(
      cachePrefix,
      cacheKey,
      () => this.request<ICD11SearchResponse>(
        `/release/11/${WHO_CONFIG.releaseId}/${linearization}/search`,
        {
          q: query,
          subtreeFilterUsesFoundationDescendants: false,
          includeKeywordResult: true,
          useFlexisearch: true,
          flatResults: true,
          highlightingEnabled: false,
          medicalCodingMode: linearization === 'mms',
          ...(subtrees.length > 0 ? { subtreesFilter: subtrees.join(',') } : {}),
        },
        language,
        linearization
      ),
      DEFAULT_TTL.SEARCH
    );
  }

  /**
   * Retrieves details for a specific ICD-11 entity by code or URI
   *
   * @param codeOrUri - ICD-11 code (e.g., "BA00") or full URI
   * @param language - Language code
   * @returns Entity details
   */
  async lookup(codeOrUri: string, language: string = 'en'): Promise<ICD11EntityResponse> {
    // A block/range code has no /codeinfo entry; resolve it through the
    // hierarchy instead (see FORMATO_INTERVALO). Wrapped like the code path
    // so a miss explains itself in terms of the range the caller typed.
    const intervalo = FORMATO_INTERVALO.exec(codeOrUri.trim());
    if (intervalo) {
      return this.comCodigoInexistenteExplicado(codeOrUri, () =>
        this.lookupBloco(codeOrUri.trim(), intervalo[1], language),
      );
    }

    const cacheKey = `lookup:${codeOrUri}:${language}`;

    // Determine if it's a code or URI
    let path: string;
    if (codeOrUri.startsWith('http')) {
      // The client baseURL already includes `/icd`; URIs from WHO start
      // with that prefix too, so strip it before building the request or
      // it hits a doubled `/icd/icd/...` path that 404s. (Same
      // mistake `getEntity` previously avoided; fixing it here too.)
      const url = new URL(codeOrUri);
      path = url.pathname.replace(/^\/icd/, '');
    } else {
      // Build path from code
      path = `/release/11/${WHO_CONFIG.releaseId}/${WHO_CONFIG.linearization}/codeinfo/${codeOrUri}`;
    }

    return this.comCodigoInexistenteExplicado(codeOrUri, () =>
      cache.getOrSet(
      CACHE_PREFIX.ICD11,
      cacheKey,
      async () => {
        const entity = await this.request<ICD11EntityResponse>(path, {}, language);
        // `/codeinfo/{code}` is a resolver, not an entity: the live API answers
        // `{ @id, stemId, code }` and nothing else (measured in production on
        // 2026-09-03 — every lookup by code rendered "Unknown" with no
        // parents, and the mocked fixtures never showed it). The entity lives
        // at `stemId`; follow it so a code and its URI answer the same thing.
        if (entity.title === undefined && typeof entity.stemId === 'string' && entity.stemId.startsWith('http')) {
          const stemPath = new URL(entity.stemId).pathname.replace(/^\/icd/, '');
          return this.request<ICD11EntityResponse>(stemPath, {}, language);
        }
        return entity;
      },
      DEFAULT_TTL.LOOKUP
      )
    );
  }

  /**
   * Looks up an ICF category by code (`d450`, `b28013`) or by an ICF URI a
   * previous answer returned. `/icf/codeinfo/{code}` resolves to the entity at
   * `stemId`, exactly as the MMS resolver does. A URI must be an ICF
   * linearization URI: anything else is refused before any request.
   */
  async lookupICF(codeOrUri: string, language: string = 'en'): Promise<ICD11EntityResponse> {
    const raw = codeOrUri.trim();
    let path: string;
    if (raw.startsWith('http')) {
      const url = new URL(raw);
      if (url.hostname !== 'id.who.int' || !/^\/icd\/release\/11\/[^/]+\/icf(\/|$)/.test(url.pathname)) {
        throw new ApiError(
          `Not an ICF URI: ${raw}. ICF URIs look like http://id.who.int/icd/release/11/<release>/icf/<id>.`,
          'VALIDATION_ERROR',
        );
      }
      path = url.pathname.replace(/^\/icd/, '');
    } else {
      path = `/release/11/${WHO_CONFIG.releaseId}/icf/codeinfo/${encodeURIComponent(raw.toLowerCase())}`;
    }
    return cache.getOrSet(
      CACHE_PREFIX.ICF,
      `lookup:${path}:${language}`,
      async () => {
        const info = await this.request<ICD11EntityResponse>(path, {}, language, 'icf');
        if (info.title === undefined && typeof info.stemId === 'string' && info.stemId.startsWith('http')) {
          const stemPath = new URL(info.stemId).pathname.replace(/^\/icd/, '');
          return this.request<ICD11EntityResponse>(stemPath, {}, language, 'icf');
        }
        return info;
      },
      DEFAULT_TTL.LOOKUP,
    );
  }

  /**
   * The ICD-11 MMS entity that the WHO itself ties to an ICF category, or null
   * (PROGRESS.md 24.6). Measured 2026-11-24: the supplementary chapter V
   * ("Generic functioning domains") holds the SAME foundation entities as the
   * ICF — d450 Walking and VW13 Walking are both entity 1550548595, d470 and
   * VW16 both 267105207. Only the generic level is coded there; a finer ICF
   * category (d4500 Walking short distances) is instead listed as an INDEX
   * TERM of VW13, with its entity as `foundationReference`.
   *
   * So, in order: (1) the same entity id in the MMS → `same_entity`; (2) else
   * the nearest ICF ancestor (up to 3 levels) that exists in the MMS, accepted
   * ONLY if that entity lists this category among its index terms →
   * `index_term`. Anything else is null: no lexical guess ever lands here.
   */
  async icd11CounterpartOfICF(
    icfEntity: ICD11EntityResponse,
    language: string = 'en',
  ): Promise<{ entity: ICD11EntityResponse; link: 'same_entity' | 'index_term' } | null> {
    const icfId = (uri: string): string | null => /\/icf\/(\d+(?:\/(?:other|unspecified))?)\/?$/.exec(uri)?.[1] ?? null;
    const mmsUri = (id: string) =>
      `http://id.who.int/icd/release/11/${WHO_CONFIG.releaseId}/${WHO_CONFIG.linearization}/${id}`;
    const inMms = async (id: string): Promise<ICD11EntityResponse | null> => {
      try {
        return await this.getEntity(mmsUri(id), language);
      } catch (error) {
        if (error instanceof ApiError && error.code === 'NOT_FOUND') return null;
        throw error;
      }
    };

    const ownId = icfId(icfEntity['@id'] ?? '');
    if (!ownId) return null;
    const same = await inMms(ownId);
    if (same) return { entity: same, link: 'same_entity' };

    // Residual categories (…/other, …/unspecified) are never index terms.
    if (ownId.includes('/')) return null;
    const ownFoundation = `/entity/${ownId}`;
    let current = icfEntity;
    for (let level = 0; level < 3; level++) {
      const parentUri = current.parent?.[0];
      const parentId = parentUri ? icfId(parentUri) : null;
      if (!parentUri || !parentId) return null;
      const ancestor = await inMms(parentId);
      if (ancestor) {
        const listed = (ancestor.indexTerm ?? []).some((t) => (t.foundationReference ?? '').endsWith(ownFoundation));
        return listed ? { entity: ancestor, link: 'index_term' } : null;
      }
      current = await this.lookupICF(parentUri, language);
    }
    return null;
  }

  /**
   * Resolves a block/range code (`1A00-1A0Z`) to its entity.
   *
   * The API has no resolver for blocks, but the block is an ancestor of every
   * code inside it: resolve the FIRST code of the range and climb the parent
   * chain until the entity whose `codeRange` is the range asked for. Depth is
   * capped — the MMS is at most ~8 levels deep — so a range that does not
   * exist (typo, wrong release) ends in the same NOT_FOUND the caller already
   * knows, explained by `codigoIcd11NaoEncontrado`.
   */
  private async lookupBloco(
    intervalo: string,
    primeiroCodigo: string,
    language: string,
  ): Promise<ICD11EntityResponse> {
    const alvo = intervalo.toUpperCase();
    let atual = await this.lookup(primeiroCodigo, language);
    for (let nivel = 0; nivel < 10; nivel++) {
      if ((atual.codeRange ?? '').toUpperCase() === alvo) return atual;
      const pai = atual.parent?.[0];
      if (!pai) break;
      atual = await this.getEntity(pai, language);
    }
    throw new ApiError(codigoIcd11NaoEncontrado(intervalo), 'NOT_FOUND', 404);
  }

  /**
   * Turns "the WHO answered 404" into a message that teaches the way out.
   *
   * Why this exists: `icd11_hierarchy` and `icd11_lookup` were the two most
   * failing tools of the portfolio (55 errors in 72 calls and 30 in 87, over
   * 28 days ending 2026-09-10), and every failure was the same shape — a
   * well-formed call carrying a code that ICD-11 does not have. What the
   * caller got back was `Resource not found:
   * /release/11/2026-01/mms/codeinfo/E11`: an internal path, no hint of what
   * to do next, and the same text whether the code was an ICD-10 code, a
   * disease name, or a typo. An agent cannot recover from that, so it
   * retried the same mistake — which is exactly the daily 100% failure the
   * telemetry recorded.
   *
   * The most common case is worth naming on its own: `E11`-shaped input is an
   * ICD-10 code (letter + two digits), and this server owns the converter for
   * it. ICD-11 MMS codes never have that shape — they are four characters or
   * more, like `BA00`, `5A11`, `1A00-1A0Z`.
   */
  private async comCodigoInexistenteExplicado<T>(
    codeOrUri: string,
    executar: () => Promise<T>,
  ): Promise<T> {
    try {
      return await executar();
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'NOT_FOUND') throw error;
      throw new ApiError(codigoIcd11NaoEncontrado(codeOrUri), 'NOT_FOUND', 404);
    }
  }

  /**
   * Retrieves entity details by foundation URI
   *
   * @param uri - Foundation entity URI
   * @param language - Language code
   * @returns Entity details
   */
 async getEntity(uri: string, language: string = 'en'): Promise<ICD11EntityResponse> {
    const cacheKey = `entity:${uri}:${language}`;

    // Extract path from full URI if needed
    let path: string;
    if (uri.startsWith('http')) {
      const url = new URL(uri);
      // Remove /icd prefix since baseURL already includes it
      path = url.pathname.replace(/^\/icd/, '');
    } else {
      path = uri;
    }

    return cache.getOrSet(
      CACHE_PREFIX.ICD11,
      cacheKey,
      () => this.request<ICD11EntityResponse>(path, {}, language),
      DEFAULT_TTL.LOOKUP
    );
  }

  /**
   * Retrieves parent entities (ancestors) for a code
   *
   * @param code - ICD-11 code
   * @param language - Language code
   * @returns Array of parent entities
   */
  async getParents(code: string, language: string = 'en'): Promise<ICD11EntityResponse[]> {
    const entity = await this.lookup(code, language);

    if (!entity.parent || entity.parent.length === 0) {
      return [];
    }

    const settled = await Promise.allSettled(
      entity.parent.map((parentUri) => this.getEntity(parentUri, language)),
    );

    const parents: ICD11EntityResponse[] = [];
    settled.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        parents.push(result.value);
      } else {
        log.warn({ parentUri: entity.parent![i], error: String(result.reason) }, 'Failed to fetch parent');
      }
    });

    return parents;
  }

  /**
   * Retrieves child entities (descendants) for a code
   *
   * @param code - ICD-11 code
   * @param language - Language code
   * @returns Array of child entities
   */
  async getChildren(code: string, language: string = 'en'): Promise<ICD11EntityResponse[]> {
    const entity = await this.lookup(code, language);

    if (!entity.child || entity.child.length === 0) {
      return [];
    }

    const settled = await Promise.allSettled(
      entity.child.map((childUri) => this.getEntity(childUri, language)),
    );

    const children: ICD11EntityResponse[] = [];
    settled.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        children.push(result.value);
      } else {
        log.warn({ childUri: entity.child![i], error: String(result.reason) }, 'Failed to fetch child');
      }
    });

    return children;
  }

  /**
   * Retrieves all ICD-11 chapters
   *
   * @param language - Language code
   * @returns Array of chapter entities
   */
  async getChapters(language: string = 'en'): Promise<ICD11ChapterResponse> {
    const cacheKey = `chapters:${language}`;

    return cache.getOrSet(
      CACHE_PREFIX.ICD11,
      cacheKey,
      () => this.request<ICD11ChapterResponse>(
        `/release/11/${WHO_CONFIG.releaseId}/${WHO_CONFIG.linearization}`,
        {},
        language
      ),
      DEFAULT_TTL.STATIC
    );
  }

  /**
   * Retrieves postcoordination information for a code
   *
   * @param code - ICD-11 code
   * @param language - Language code
   * @returns Postcoordination axes and scales
   */
  async getPostcoordination(code: string, language: string = 'en'): Promise<ICD11PostcoordinationResponse> {
    // The axes live on the MMS linearization entity (`postcoordinationScale`,
    // ICD-API swagger v2, LinearizationEntity — read 2026-11-28). There is no
    // `/codeinfo/{code}/postcoordination` endpoint: until 4.2.0 this client
    // asked for one, the WHO read "BA00/postcoordination" as a code cluster
    // and every stem answered with no axes. `lookup` resolves the code to the
    // entity (following `stemId`) and is cached there.
    const entity = await this.lookup(code, language);
    return {
      '@context': entity['@context'] ?? '',
      '@id': entity['@id'],
      postcoordinationScale: entity.postcoordinationScale,
    };
  }
}

// ============================================================================
// Response Types (specific to WHO API responses)
// ============================================================================

/**
 * ICD-11 search response from WHO API
 */
export interface ICD11SearchResponse {
  /** Indicates if the search was successful */
  error: boolean;
  /** Error message if any */
  errorMessage?: string;
  /**
   * True when the WHO cut the match list ("If the search matches too many
   * results, then the result is chopped" — swagger v2). The MMS search stops
   * at 50 entities: every recorded 50-entity answer carries true, every
   * shorter one false (recordings of 2026-11/12; production 2026-12-02:
   * "fracture", "infection", "pain" all 50). The API has no offset, so what
   * was cut is unreachable except by narrowing the query or `within`.
   */
  resultChopped?: boolean;
  /** Words used in the search */
  words: string[];
  /** Matching destination entities */
  destinationEntities: ICD11DestinationEntity[];
}

/**
 * Entity in search results
 */
export interface ICD11DestinationEntity {
  /** Entity ID (foundation URI) */
  id: string;
  /** ICD-11 code */
  theCode?: string;
  /** Entity title */
  title: string;
  /** Stem entity URI */
  stemId?: string;
  /** Whether it is a leaf node */
  isLeaf: boolean;
  /** Postcoordination availability */
  postcoordinationAvailability: string;
  /** Has coding note */
  hasCodingNote: boolean;
  /** Matching words/phrases */
  matchingPVs: MatchingPV[];
  /** Relevance score */
  score: number;
  /** Title matching score */
  titleScore?: number;
  /** Important flag */
  important?: boolean;
}

/**
 * Matching property value in search
 */
export interface MatchingPV {
  /** Property name */
  propertyId: string;
  /** Label */
  label: string;
  /** Relevance score */
  score: number;
  /** Whether important */
  important?: boolean;
}

/**
 * ICD-11 entity details response
 */
export interface ICD11EntityResponse {
  /** Context */
  '@context': string;
  /** Entity ID */
  '@id': string;
  /** Parent URIs */
  parent?: string[];
  /** Child URIs */
  child?: string[];
  /** Browser URL */
  browserUrl?: string;
  /** ICD-11 code */
  code?: string;
  /** Linearization entity URI — what `/codeinfo/{code}` resolves a code to */
  stemId?: string;
  /** Code range (for blocks) */
  codeRange?: string;
  /** Class kind */
  classKind?: string;
  /** Block ID */
  blockId?: string;
  /** Title */
  title?: {
    '@language': string;
    '@value': string;
  };
  /** Definition */
  definition?: {
    '@language': string;
    '@value': string;
  };
  /** Long definition */
  longDefinition?: {
    '@language': string;
    '@value': string;
  };
  /** Fully specified name */
  fullySpecifiedName?: {
    '@language': string;
    '@value': string;
  };
  /** Diagnostic criteria */
  diagnosticCriteria?: {
    '@language': string;
    '@value': string;
  };
  /** Coding note */
  codingNote?: {
    '@language': string;
    '@value': string;
  };
  /** Exclusions */
  exclusion?: WhoTerm[];
  /** Inclusions */
  inclusion?: WhoTerm[];
  /** Index terms */
  indexTerm?: WhoTerm[];
  /** Postcoordination scales */
  postcoordinationScale?: WhoPostcoordinationScale[];
  /** Foundation child count */
  foundationChildElsewhere?: Array<{
    '@id': string;
    label?: { '@language': string; '@value': string };
    linearizationReference?: string;
  }>;
}

/**
 * A term inside an entity (inclusion, exclusion, index term) — the WHO
 * `Term` schema (ICD-API swagger v2, read 2026-11-24): a label and, when the
 * term comes from another entity, that entity's references. It has NO
 * '@id'; until 3.2.1 the server read one, so every `uri` vanished and strict
 * clients rejected icd11_lookup/icf_lookup outright.
 */
export interface WhoTerm {
  label?: { '@language': string; '@value': string };
  foundationReference?: string | null;
  linearizationReference?: string | null;
  deprecated?: boolean;
}

/**
 * Terms projected to { uri, label }, where uri is the entity the term COMES
 * FROM: the referenced entity (release URI first) when the source names one,
 * otherwise the entity that carries it — the swagger defines the references
 * as present exactly when "the term itself could be coming from another
 * entity". A term with no label is dropped.
 */
export function termRefs(
  terms: WhoTerm[] | undefined,
  ownerUri: string,
): { uri: string; label: string }[] {
  return (terms ?? [])
    .filter((t) => t.label?.['@value'])
    .map((t) => ({
      uri: t.linearizationReference ?? t.foundationReference ?? ownerUri,
      label: t.label!['@value'],
    }));
}

/**
 * ICD-11 chapters response
 */
export interface ICD11ChapterResponse {
  '@context': string;
  '@id': string;
  title?: {
    '@language': string;
    '@value': string;
  };
  child?: string[];
}

/**
 * ICD-11 postcoordination response
 */
export interface ICD11PostcoordinationResponse {
  '@context': string;
  '@id': string;
  postcoordinationScale?: WhoPostcoordinationScale[];
}

/**
 * `PostcoordinationScaleInfo` of the ICD-API swagger v2 (read 2026-11-28).
 * Both flags are STRINGS: `requiredPostcoordination` is "true"/"false" (so
 * `Boolean("false")` is true), and `allowMultipleValues` is one of
 * AllowAlways / NotAllowed / AllowedExceptFromSameBlock — never "true".
 */
export interface WhoPostcoordinationScale {
  axisName?: string | null;
  requiredPostcoordination?: string | boolean | null;
  allowMultipleValues?: string | null;
  scaleEntity?: string[] | null;
}

/** Singleton client instance */
let whoClientInstance: WHOClient | null = null;

/**
 * Gets or creates the WHO API client singleton
 * @returns WHO API client instance
 */
export function getWHOClient(): WHOClient {
  if (!whoClientInstance) {
    whoClientInstance = new WHOClient();
  }
  return whoClientInstance;
}