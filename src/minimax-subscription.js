import { minimaxCnProvider } from '@earendil-works/pi-ai/providers/minimax-cn'

import { authorizationHeader } from './usage.js'
import { asObject, badRequest, createApiKeyRpcHandler, DshApiKeyCredentialStore, LEGAL_API_KEY, ok } from './vendor-credential.js'
import { clampPercent, createVendorUsageReader, integerOf, isoFromEpochMs, roundPercent } from './vendor-usage.js'
export { DEFAULT_USAGE_TIMEOUT_MS, DEFAULT_USAGE_TTL_MS } from './vendor-usage.js'

export const MINIMAX_PROVIDER = 'minimax-subscription'
export const MINIMAX_DISPLAY_NAME = 'MiniMax subscription'
export const MINIMAX_CHANNEL = '/minimax-subscription'
export const MINIMAX_CREDENTIAL_NAME = 'MINIMAX_SUBSCRIPTION_CREDENTIAL'

export const MINIMAX_REGION_MAINLAND_CN = 'mainland-cn'
export const MINIMAX_REGION_GLOBAL = 'global'
/** An unstated region is the mainland-China MiniMax site. */
export const DEFAULT_MINIMAX_REGION = MINIMAX_REGION_MAINLAND_CN

const MINIMAX_ANTHROPIC_PATH = '/anthropic'
// pi-ai's catalog still names the legacy China host api.minimaxi.com; the
// documented current hosts are api.minimax.cn and api.minimax.io. All three
// name the same Anthropic-compatible path, so requests move to the current host.
const MINIMAX_CATALOG_BASE_URLS = Object.freeze([
  `https://api.minimaxi.com${MINIMAX_ANTHROPIC_PATH}`,
  `https://api.minimax.cn${MINIMAX_ANTHROPIC_PATH}`,
  `https://api.minimax.io${MINIMAX_ANTHROPIC_PATH}`,
])
const MINIMAX_REGION_SITES = Object.freeze({
  [MINIMAX_REGION_MAINLAND_CN]: Object.freeze({
    region: MINIMAX_REGION_MAINLAND_CN,
    apiOrigin: 'https://api.minimax.cn',
    modelBaseUrl: `https://api.minimax.cn${MINIMAX_ANTHROPIC_PATH}`,
    usageUrl: 'https://api.minimax.cn/backend/account/token_plan/remains_percent',
    accountHost: 'https://account.minimaxi.com',
  }),
  [MINIMAX_REGION_GLOBAL]: Object.freeze({
    region: MINIMAX_REGION_GLOBAL,
    apiOrigin: 'https://api.minimax.io',
    modelBaseUrl: `https://api.minimax.io${MINIMAX_ANTHROPIC_PATH}`,
    usageUrl: 'https://api.minimax.io/backend/account/token_plan/remains_percent',
    accountHost: 'https://account.minimax.io',
  }),
})
const MINIMAX_LEGACY_MAINLAND_BASE_URL = `https://api.minimaxi.com${MINIMAX_ANTHROPIC_PATH}`

/** Every MiniMax API origin a credential may name. */
export const MINIMAX_API_ORIGINS = Object.freeze([
  'https://api.minimax.cn',
  'https://api.minimax.io',
  'https://api.minimaxi.com',
])

/**
 * The known MiniMax API origin a value names, or undefined. An account
 * sign-in issues a resource URL with the token; only a known HTTPS origin is
 * kept, so a token never reaches a host this plugin does not know.
 * @param value - a stored or server-issued origin or URL.
 * @returns the origin, or undefined when the value names no known origin.
 */
export function minimaxApiOrigin(value) {
  if (typeof value !== 'string' || value === '') return undefined
  let url
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return undefined
  return MINIMAX_API_ORIGINS.includes(url.origin) ? url.origin : undefined
}

/** Every supported MiniMax subscription region. */
export const MINIMAX_REGIONS = Object.freeze(Object.keys(MINIMAX_REGION_SITES))
/** The mainland-China quota endpoint; a credential's region picks the one it reads. */
export const MINIMAX_USAGE_URL = MINIMAX_REGION_SITES[DEFAULT_MINIMAX_REGION].usageUrl

/**
 * Validate a MiniMax region ID.
 * @param value - a stored or requested region; undefined is the default.
 * @returns the region ID.
 */
export function minimaxRegionOf(value) {
  if (value === undefined) return DEFAULT_MINIMAX_REGION
  if (typeof value !== 'string' || !Object.hasOwn(MINIMAX_REGION_SITES, value)) {
    throw new Error('MiniMax subscription region is invalid')
  }
  return value
}

/**
 * The fixed hosts of one MiniMax region.
 * @param region - a stored or requested region; undefined is the default.
 * @returns the region's hosts.
 */
export function minimaxRegionSite(region) {
  return MINIMAX_REGION_SITES[minimaxRegionOf(region)]
}

/**
 * The model base URL of one region for the protocol the installed pi-ai speaks.
 * The catalog base URL is checked against the known MiniMax hosts and the
 * Anthropic-compatible path so a credential never goes to an unknown endpoint.
 * @param region - a stored or requested region; undefined is the default.
 * @param catalogBaseUrl - the base URL of pi-ai's MiniMax provider.
 * @returns the base URL requests with this region's credential go to.
 */
export function minimaxRegionBaseUrl(region, catalogBaseUrl) {
  const site = minimaxRegionSite(region)
  if (typeof catalogBaseUrl !== 'string' || !MINIMAX_CATALOG_BASE_URLS.includes(catalogBaseUrl)) {
    throw new Error('The installed pi-ai MiniMax provider names an unexpected MiniMax base URL')
  }
  return site.modelBaseUrl
}

/**
 * The region an auth resolution sends requests to, read from the base URL the
 * provider put in it. A base URL outside the table is refused.
 * @param auth - `resolution.auth` from pi-ai's `getAuth`.
 * @returns the region's fixed hosts.
 */
export function minimaxRegionSiteOfAuth(auth) {
  const baseUrl = auth?.baseUrl
  if (baseUrl === undefined) return MINIMAX_REGION_SITES[DEFAULT_MINIMAX_REGION]
  const site = Object.values(MINIMAX_REGION_SITES).find(entry => entry.modelBaseUrl === baseUrl)
  if (site !== undefined) return site
  if (baseUrl === MINIMAX_LEGACY_MAINLAND_BASE_URL) return MINIMAX_REGION_SITES[DEFAULT_MINIMAX_REGION]
  throw new Error('MiniMax subscription region is not recognized')
}

const MINIMAX_ADAPTIVE_THINKING = Object.freeze({
  off: null,
  minimal: null,
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
})
const MINIMAX_ADAPTIVE_COMPAT = Object.freeze({ forceAdaptiveThinking: true })
const MINIMAX_IMAGE_INPUT = Object.freeze(['text', 'image'])

// MiniMax M Plan models. pi-ai's catalog ships M4 and M3.1-Flash only on newer
// hosts, so keep upstream entries when present and synthesize the missing ones
// from the installed M3 entry with the documented capabilities.
const MINIMAX_PLAN_MODELS = Object.freeze([
  Object.freeze({
    id: 'MiniMax-M4',
    name: 'MiniMax-M4',
    input: MINIMAX_IMAGE_INPUT,
    contextWindow: 1000000,
    maxTokens: 262144,
    thinkingLevelMap: MINIMAX_ADAPTIVE_THINKING,
    compat: MINIMAX_ADAPTIVE_COMPAT,
  }),
  Object.freeze({
    id: 'MiniMax-M3.1-Flash',
    name: 'MiniMax-M3.1-Flash',
    input: MINIMAX_IMAGE_INPUT,
    contextWindow: 1000000,
    maxTokens: 524288,
    thinkingLevelMap: MINIMAX_ADAPTIVE_THINKING,
    compat: MINIMAX_ADAPTIVE_COMPAT,
  }),
  Object.freeze({
    id: 'MiniMax-M3',
    name: 'MiniMax-M3',
    input: MINIMAX_IMAGE_INPUT,
    contextWindow: 1000000,
  }),
])
const MINIMAX_PLAN_MODEL_IDS = new Set(MINIMAX_PLAN_MODELS.map(model => model.id))

/**
 * Keep pi-ai's own entries when available and fill the documented M Plan models
 * in plan order, ahead of any remaining catalog entries.
 * @param catalog - pi-ai's MiniMax models.
 * @returns the expanded catalog, or the original if it has no template entry.
 */
export function withMinimaxPlanModels(catalog) {
  const template = catalog.find(model => model.id === 'MiniMax-M3')
    ?? catalog.find(model => model.id === 'MiniMax-M4')
    ?? catalog[0]
  if (template === undefined) return catalog
  const upstream = new Map(catalog.map(model => [model.id, model]))
  const plan = MINIMAX_PLAN_MODELS.map(model => ({ ...(upstream.get(model.id) ?? template), ...model }))
  return [...plan, ...catalog.filter(model => !MINIMAX_PLAN_MODEL_IDS.has(model.id))]
}

function minimaxHeadersWithAuthorization(headers, authorization) {
  const merged = headers === undefined
    ? {}
    : headers instanceof Headers
      ? Object.fromEntries(headers.entries())
      : Array.isArray(headers)
        ? Object.fromEntries(headers)
        : { ...headers }
  for (const name of Object.keys(merged)) {
    if (name.toLowerCase() === 'authorization' || name.toLowerCase() === 'x-api-key') delete merged[name]
  }
  merged.Authorization = authorization
  return merged
}

// pi-ai's MiniMax catalog speaks Anthropic Messages and sends the key as
// x-api-key. M Plan subscription keys are sent as Authorization: Bearer, so
// move the resolved key into that header before the request leaves.
function withMinimaxBearerAuth(options) {
  if (options === undefined || options === null || typeof options.apiKey !== 'string' || options.apiKey.length === 0) {
    return options
  }
  const { apiKey, headers, ...rest } = options
  return { ...rest, headers: minimaxHeadersWithAuthorization(headers, `Bearer ${apiKey}`) }
}

function withMinimaxRegionBaseUrl(apiKey, catalogBaseUrl) {
  return Object.freeze({
    ...apiKey,
    async resolve(input) {
      const resolution = await apiKey.resolve(input)
      if (resolution === undefined) return undefined
      const baseUrl = minimaxRegionBaseUrl(input?.credential?.region, catalogBaseUrl)
      return { ...resolution, auth: { ...resolution.auth, baseUrl } }
    },
  })
}

/**
 * Reuse pi-ai's MiniMax Anthropic Messages protocol and catalog while giving
 * the DSH subscription route an identity distinct from the generic
 * `minimax-cn` provider. API-key auth comes from pi-ai and account sign-in from
 * this plugin's own OAuth; ambient environment keys are blocked by the plugin's
 * auth context. Each credential's region chooses the current documented host,
 * requests authenticate with `Authorization: Bearer`, and the catalog is
 * patched with the documented M Plan models.
 * @param options - `oauth`, the plugin's MiniMax account sign-in methods.
 * @returns the MiniMax subscription provider.
 */
export function createMinimaxSubscriptionProvider({ oauth } = {}) {
  const base = minimaxCnProvider()
  if (base.auth?.apiKey === undefined) {
    throw new Error('The installed pi-ai MiniMax provider does not expose the required subscription authentication method')
  }
  const catalogBaseUrl = base.baseUrl
  const baseUrl = minimaxRegionBaseUrl(DEFAULT_MINIMAX_REGION, catalogBaseUrl)
  const models = Object.freeze(withMinimaxPlanModels(base.getModels()).map(model => Object.freeze({
    ...model,
    provider: MINIMAX_PROVIDER,
    baseUrl,
  })))
  return Object.freeze({
    id: MINIMAX_PROVIDER,
    name: MINIMAX_DISPLAY_NAME,
    baseUrl,
    headers: base.headers,
    auth: Object.freeze({
      apiKey: withMinimaxRegionBaseUrl(base.auth.apiKey, catalogBaseUrl),
      ...(oauth === undefined ? {} : { oauth }),
    }),
    getModels: () => models,
    stream: (model, context, options) => base.stream(model, context, withMinimaxBearerAuth(options)),
    streamSimple: (model, context, options) => base.streamSimple(model, context, withMinimaxBearerAuth(options)),
  })
}

/**
 * Validate and normalize a stored MiniMax credential: an API key, or the tokens
 * of an account sign-in. Only the credential and optional region are owned by
 * this vendor; the ZCode header metadata is ignored. An unknown resource origin
 * is dropped, so requests fall back to the region's host.
 * @param value - the parsed JSON value from the DSH credentials service.
 * @returns the normalized credential.
 */
export function normalizeMinimaxCredential(value) {
  if (value === undefined) return undefined
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('MiniMax credential store received a malformed credential')
  }
  if (value.region !== undefined && (typeof value.region !== 'string' || !MINIMAX_REGIONS.includes(value.region))) {
    throw new Error('MiniMax credential store received an unknown MiniMax region')
  }
  if (value.type === 'oauth') {
    if (typeof value.access !== 'string' || value.access.length === 0 || !LEGAL_API_KEY.test(value.access)
      || typeof value.refresh !== 'string' || value.refresh.length === 0 || !LEGAL_API_KEY.test(value.refresh)
      || typeof value.expires !== 'number' || !Number.isFinite(value.expires)) {
      throw new Error('MiniMax credential store received a malformed OAuth credential')
    }
    const origin = minimaxApiOrigin(value.origin)
    return {
      type: 'oauth',
      access: value.access,
      refresh: value.refresh,
      expires: value.expires,
      ...(value.region === undefined ? {} : { region: value.region }),
      ...(origin === undefined ? {} : { origin }),
    }
  }
  if (value.type !== 'api_key') {
    throw new Error('MiniMax credential store received an unsupported credential type')
  }
  if (typeof value.key !== 'string' || value.key.length === 0 || !LEGAL_API_KEY.test(value.key)) {
    throw new Error('MiniMax credential store received a malformed API key')
  }
  return {
    type: 'api_key',
    key: value.key,
    ...(value.region === undefined ? {} : { region: value.region }),
  }
}

/** DSH credential store adapter for the MiniMax subscription vendor. */
export class DshMinimaxCredentialStore extends DshApiKeyCredentialStore {
  constructor(credentials, ref) {
    super(credentials, ref, {
      provider: MINIMAX_PROVIDER,
      label: 'MiniMax',
      normalize: normalizeMinimaxCredential,
    })
  }
}

function minimaxStatusFrom(current) {
  if (current === undefined) return { authenticated: false, provider: MINIMAX_PROVIDER }
  return {
    authenticated: true,
    provider: MINIMAX_PROVIDER,
    method: current.type === 'oauth' ? 'oauth' : 'api_key',
    region: minimaxRegionOf(current.region),
  }
}

/**
 * Build the MiniMax account service: status, API-key connection, account
 * sign-in, and logout. The key is validated with Kimi's printable-ASCII rule;
 * the region is optional in the stored credential and defaults to mainland-China
 * when absent. The ZCode organization, project, and planType fields are ignored.
 * @param models - the pi-ai Models collection used for login and logout.
 * @param store - the MiniMax credential store.
 * @returns the frozen auth service.
 */
export function createMinimaxAuthService(models, store) {
  const status = async options => minimaxStatusFrom(await store.read(MINIMAX_PROVIDER, options))
  return Object.freeze({
    async status(options) {
      return status(options)
    },
    login(interaction) {
      return models.login(MINIMAX_PROVIDER, 'oauth', interaction)
    },
    async setApiKey(apiKey, options = {}) {
      options?.signal?.throwIfAborted?.()
      const value = typeof apiKey === 'string' ? apiKey.trim() : ''
      if (value.length === 0 || !LEGAL_API_KEY.test(value)) {
        throw new Error('MiniMax subscription API key is invalid')
      }
      const region = options?.region === undefined ? undefined : minimaxRegionOf(options.region)
      await store.modify(MINIMAX_PROVIDER, async () => ({
        type: 'api_key',
        key: value,
        ...(region === undefined ? {} : { region }),
      }), options)
      return status(options)
    },
    async logout(options) {
      await models.logout(MINIMAX_PROVIDER, options)
      return status(options)
    },
  })
}

const MINIMAX_SAFE_MESSAGES = new Set([
  'MiniMax subscription API key is invalid',
  'MiniMax subscription API key is invalid or expired',
  'MiniMax subscription API key is not allowed',
  'MiniMax subscription API key is not a plan key',
  'MiniMax subscription plan is unavailable or rate limited',
  'MiniMax subscription region is invalid',
  'MiniMax subscription region is not recognized',
  'MiniMax subscription is not connected',
  'MiniMax subscription authentication requires the DSH credentials service',
  'MiniMax usage is unavailable',
  'Could not read MiniMax subscription usage',
  'unknown MiniMax login',
])
const MINIMAX_SAFE_PREFIXES = Object.freeze([
  'unknown MiniMax auth endpoint: ',
  'MiniMax credential store ',
  'MiniMax device login ',
])

function isSafeMinimaxError(message) {
  return MINIMAX_SAFE_MESSAGES.has(message) || MINIMAX_SAFE_PREFIXES.some(prefix => message.startsWith(prefix))
}

/**
 * Map the loopback MiniMax channel onto the status, API-key, logout, usage, and
 * account sign-in services. Saving a key or disconnecting cancels a sign-in
 * still waiting, so a later approval cannot overwrite the user's choice.
 * @param auth - the MiniMax auth service.
 * @param options - optional usage reader and login coordinator.
 * @returns the Connection endpoint handler.
 */
export function createMinimaxRpcHandler(auth, { usageReader, login } = {}) {
  const base = createApiKeyRpcHandler({ auth, usageReader, label: 'MiniMax', isSafeError: isSafeMinimaxError })
  if (login === undefined) return base
  return async (endpoint, payload, signal) => {
    if (endpoint !== 'login/start' && endpoint !== 'login/status' && endpoint !== 'login/cancel'
      && endpoint !== 'api-key/set' && endpoint !== 'logout') {
      return base(endpoint, payload, signal)
    }
    try {
      signal?.throwIfAborted()
      const input = asObject(payload)
      if (endpoint === 'login/start') return ok(await login.start({ region: input.region }))
      if (endpoint === 'login/status') return ok(login.read(input.id))
      if (endpoint === 'login/cancel') return ok(await login.cancel(input.id))
      await login.cancelActive()
      return await base(endpoint, payload, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      const message = error instanceof Error && isSafeMinimaxError(error.message) ? error.message : 'MiniMax request failed'
      return badRequest(message)
    }
  }
}

function minimaxPercentOf(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return undefined
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*%?\s*$/u.exec(value)
  return match === null ? undefined : Number(match[1])
}

function minimaxErrorForStatusCode(code) {
  switch (code) {
    case 1016: return new Error('MiniMax subscription API key is invalid or expired')
    case 1003: return new Error('MiniMax subscription API key is not allowed')
    case 2057: return new Error('MiniMax subscription API key is not a plan key')
    case 2062: return new Error('MiniMax subscription plan is unavailable or rate limited')
    default: return new Error('Could not read MiniMax subscription usage')
  }
}

function minimaxThrowOnBaseResp(payload) {
  const baseResp = payload.base_resp !== null && typeof payload.base_resp === 'object' && !Array.isArray(payload.base_resp)
    ? payload.base_resp
    : undefined
  const statusCode = baseResp === undefined ? undefined : integerOf(baseResp.status_code)
  if (statusCode !== undefined && statusCode !== 0) throw minimaxErrorForStatusCode(statusCode)
}

function minimaxWindowRow(general, prefix, window, resetField) {
  const status = integerOf(general[`${prefix}_status`])
  // 3 means the plan has no allowance for this window; 1 is active and 2 is exhausted.
  if (status === 3) return null
  const usedPercentRaw = minimaxPercentOf(general[`${prefix}_used_percent`])
  if (usedPercentRaw === undefined) return null
  const totalPercentRaw = minimaxPercentOf(general[`${prefix}_total_percent`])
  const usedPercent = roundPercent(clampPercent(usedPercentRaw))
  const limit = totalPercentRaw !== undefined && totalPercentRaw > 0 ? roundPercent(clampPercent(totalPercentRaw)) : 100
  const remaining = Math.max(0, limit - usedPercent)
  const remainingPercent = limit > 0 ? roundPercent(Math.max(0, Math.min(100, remaining / limit * 100))) : 0
  const resetAt = isoFromEpochMs(general[resetField])
  return {
    window,
    used: usedPercent,
    limit,
    remaining: roundPercent(remaining),
    remainingPercent,
    usedPercent,
    ...(resetAt === undefined ? {} : { resetAt }),
  }
}

/**
 * Normalize the M Plan remains payload into small client-owned JSON. Only the
 * `general` row is read: `current_interval_*` is the 5-hour window and
 * `current_weekly_*` the 7-day window; status 3 omits a window. There is no
 * monthly window. Non-zero `base_resp.status_code` maps to a fixed error that
 * never includes the upstream message.
 * @param payload - the decoded remains response.
 * @returns the normalized usage shape with ISO reset times.
 */
export function parseMinimaxUsage(payload) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return { summary: null, limits: [], extraUsage: null }
  }
  minimaxThrowOnBaseResp(payload)
  const remains = Array.isArray(payload.model_remains) ? payload.model_remains : []
  const general = remains.find(row => row !== null && typeof row === 'object' && !Array.isArray(row) && row.model_name === 'general')
  if (general === undefined) return { summary: null, limits: [], extraUsage: null }
  const limits = []
  const interval = minimaxWindowRow(general, 'current_interval', { duration: 5, unit: 'hour' }, 'end_time')
  if (interval !== null) limits.push(interval)
  const weekly = minimaxWindowRow(general, 'current_weekly', { duration: 7, unit: 'day' }, 'weekly_end_time')
  if (weekly !== null) limits.push(weekly)
  return { summary: null, limits, extraUsage: null }
}

function minimaxRemainingWindowRow(row, prefix, window, resetField) {
  const status = integerOf(row[`${prefix}_status`])
  // 3 means the plan has no allowance for this window.
  if (status === 3) return null
  let remainingPercent = minimaxPercentOf(row[`${prefix}_remaining_percent`])
  if (remainingPercent === undefined) {
    const total = integerOf(row[`${prefix}_total_count`])
    const used = integerOf(row[`${prefix}_usage_count`])
    if (total === undefined || total <= 0 || used === undefined) return null
    remainingPercent = (total - used) / total * 100
  }
  const remaining = roundPercent(clampPercent(remainingPercent))
  const usedPercent = roundPercent(100 - remaining)
  const resetAt = isoFromEpochMs(row[resetField])
  return {
    window,
    used: usedPercent,
    limit: 100,
    remaining,
    remainingPercent: remaining,
    usedPercent,
    ...(resetAt === undefined ? {} : { resetAt }),
  }
}

/**
 * Normalize the token-plan remains payload an account sign-in reads into small
 * client-owned JSON. Only the `general` row is read: `current_interval_*` is
 * the 5-hour window and `current_weekly_*` the 7-day window; status 3 omits a
 * window. A missing remaining percentage is derived from the usage and total
 * counts. Non-zero `base_resp.status_code` maps to a fixed error that never
 * includes the upstream message.
 * @param payload - the decoded remains response.
 * @returns the normalized usage shape with ISO reset times.
 */
export function parseMinimaxTokenPlanUsage(payload) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return { summary: null, limits: [], extraUsage: null }
  }
  minimaxThrowOnBaseResp(payload)
  const remains = Array.isArray(payload.model_remains) ? payload.model_remains : []
  const general = remains.find(row => row !== null && typeof row === 'object' && !Array.isArray(row) && row.model_name === 'general')
  if (general === undefined) return { summary: null, limits: [], extraUsage: null }
  const limits = []
  const interval = minimaxRemainingWindowRow(general, 'current_interval', { duration: 5, unit: 'hour' }, 'end_time')
  if (interval !== null) limits.push(interval)
  const weekly = minimaxRemainingWindowRow(general, 'current_weekly', { duration: 7, unit: 'day' }, 'weekly_end_time')
  if (weekly !== null) limits.push(weekly)
  return { summary: null, limits, extraUsage: null }
}

function minimaxUsageRequest(resolution) {
  const auth = resolution?.auth
  if (typeof auth?.apiKey === 'string' && auth.apiKey.length > 0) {
    const site = minimaxRegionSiteOfAuth(auth)
    return {
      url: site.usageUrl,
      headers: { Authorization: `Bearer ${auth.apiKey}`, Accept: 'application/json' },
      parse: parseMinimaxUsage,
    }
  }
  // An account sign-in reads the token-plan endpoint of the host its token names.
  const authorization = authorizationHeader(resolution)
  if (authorization === undefined) throw new Error('MiniMax subscription is not connected')
  const origin = minimaxApiOrigin(auth?.baseUrl)
  if (origin === undefined) throw new Error('MiniMax subscription region is not recognized')
  return {
    url: `${origin}/v1/token_plan/remains`,
    headers: { Authorization: authorization, Accept: 'application/json' },
    parse: parseMinimaxTokenPlanUsage,
  }
}

/**
 * Cached, single-flight MiniMax usage reader. The subscription key is sent as
 * `Authorization: Bearer`, as is an account sign-in's access token; credentials
 * and response bodies stay host-only.
 * @param options - auth resolver plus optional fetch, clock, and cache settings.
 * @returns a host-only usage reader with `read` and `invalidate`.
 */
export function createMinimaxUsageReader({ getAuth, fetchImpl, now, ttlMs, timeoutMs } = {}) {
  return createVendorUsageReader({
    getAuth,
    fetchImpl,
    now,
    ttlMs,
    timeoutMs,
    notConnected: 'MiniMax subscription is not connected',
    readError: 'Could not read MiniMax subscription usage',
    request: minimaxUsageRequest,
    parse: parseMinimaxUsage,
    statusError: status => status === 401 || status === 403
      ? new Error('MiniMax subscription API key is invalid or expired')
      : status === 429
        ? new Error('MiniMax subscription plan is unavailable or rate limited')
        : new Error('Could not read MiniMax subscription usage'),
  })
}
