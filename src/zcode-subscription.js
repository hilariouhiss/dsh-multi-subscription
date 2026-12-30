import { zaiCodingCnProvider } from '@earendil-works/pi-ai/providers/zai-coding-cn'

import { createApiKeyRpcHandler, DshApiKeyCredentialStore, LEGAL_API_KEY, trimmedOptionalString } from './vendor-credential.js'
import { clampPercent, createVendorUsageReader, integerOf, isoFromEpochMs, roundPercent } from './vendor-usage.js'
export { DEFAULT_USAGE_TIMEOUT_MS, DEFAULT_USAGE_TTL_MS } from './vendor-usage.js'

export const ZCODE_PROVIDER = 'zcode-subscription'
export const ZCODE_DISPLAY_NAME = 'ZCode subscription'
export const ZCODE_CHANNEL = '/zcode-subscription'
export const ZCODE_CREDENTIAL_NAME = 'ZCODE_SUBSCRIPTION_CREDENTIAL'

export const ZCODE_REGION_MAINLAND_CN = 'mainland-cn'
export const ZCODE_REGION_GLOBAL = 'global'
/** An unstated region is the mainland-China BigModel site. */
export const DEFAULT_ZCODE_REGION = ZCODE_REGION_MAINLAND_CN

const ZCODE_MODEL_API_PATH = '/api/coding/paas/v4'
const ZCODE_MODEL_BASE_URLS = Object.freeze([
  `https://open.bigmodel.cn${ZCODE_MODEL_API_PATH}`,
  `https://api.z.ai${ZCODE_MODEL_API_PATH}`,
])
const ZCODE_REGION_SITES = Object.freeze({
  [ZCODE_REGION_MAINLAND_CN]: Object.freeze({
    region: ZCODE_REGION_MAINLAND_CN,
    apiOrigin: 'https://open.bigmodel.cn',
    modelBaseUrl: `https://open.bigmodel.cn${ZCODE_MODEL_API_PATH}`,
    usageUrl: 'https://open.bigmodel.cn/api/monitor/usage/quota/limit',
  }),
  [ZCODE_REGION_GLOBAL]: Object.freeze({
    region: ZCODE_REGION_GLOBAL,
    apiOrigin: 'https://api.z.ai',
    modelBaseUrl: `https://api.z.ai${ZCODE_MODEL_API_PATH}`,
    usageUrl: 'https://api.z.ai/api/monitor/usage/quota/limit',
  }),
})

/** Every supported ZCode subscription region. */
export const ZCODE_REGIONS = Object.freeze(Object.keys(ZCODE_REGION_SITES))
/** The mainland-China quota endpoint; a credential's region picks the one it reads. */
export const ZCODE_USAGE_URL = ZCODE_REGION_SITES[DEFAULT_ZCODE_REGION].usageUrl

/**
 * Validate a ZCode region ID.
 * @param value - a stored or requested region; undefined is the default.
 * @returns the region ID.
 */
export function zcodeRegionOf(value) {
  if (value === undefined) return DEFAULT_ZCODE_REGION
  if (typeof value !== 'string' || !Object.hasOwn(ZCODE_REGION_SITES, value)) {
    throw new Error('ZCode subscription region is invalid')
  }
  return value
}

/**
 * The fixed hosts of one ZCode region.
 * @param region - a stored or requested region; undefined is the default.
 * @returns the region's hosts.
 */
export function zcodeRegionSite(region) {
  return ZCODE_REGION_SITES[zcodeRegionOf(region)]
}

/**
 * The model base URL of one region for the protocol the installed pi-ai speaks.
 * The catalog base URL is checked against the known ZCode paths so a credential
 * never goes to a path this module does not know.
 * @param region - a stored or requested region; undefined is the default.
 * @param catalogBaseUrl - the base URL of pi-ai's ZCode Coding Plan provider.
 * @returns the base URL requests with this region's credential go to.
 */
export function zcodeRegionBaseUrl(region, catalogBaseUrl) {
  const site = zcodeRegionSite(region)
  if (typeof catalogBaseUrl !== 'string' || !ZCODE_MODEL_BASE_URLS.includes(catalogBaseUrl)) {
    throw new Error('The installed pi-ai ZCode provider names an unexpected ZCode base URL')
  }
  return site.modelBaseUrl
}

/**
 * The region an auth resolution sends requests to, read from the base URL the
 * provider put in it. A base URL outside the table is refused.
 * @param auth - `resolution.auth` from pi-ai's `getAuth`.
 * @returns the region's fixed hosts.
 */
export function zcodeRegionSiteOfAuth(auth) {
  const baseUrl = auth?.baseUrl
  if (baseUrl === undefined) return ZCODE_REGION_SITES[DEFAULT_ZCODE_REGION]
  const site = Object.values(ZCODE_REGION_SITES).find(entry => entry.modelBaseUrl === baseUrl)
  if (site === undefined) throw new Error('ZCode subscription region is not recognized')
  return site
}

// GLM Coding Plan models documented for ZCode. pi-ai's catalog ships some of
// them depending on the installed version; keep its entries when present and
// synthesize the missing ones from a compatible plan entry.
const ZCODE_PLAN_MODELS = Object.freeze([
  Object.freeze({ id: 'glm-5.4', name: 'GLM-5.4', contextWindow: 1000000, maxTokens: 131072, input: Object.freeze(['text', 'image']) }),
  Object.freeze({ id: 'glm-5.3', name: 'GLM-5.3', contextWindow: 1000000, maxTokens: 131072 }),
  Object.freeze({ id: 'glm-5.3-flash', name: 'GLM-5.3-Flash', contextWindow: 1000000, maxTokens: 131072 }),
  Object.freeze({ id: 'glm-5', name: 'GLM-5', contextWindow: 200000, maxTokens: 131072 }),
  Object.freeze({ id: 'glm-4.6', name: 'GLM-4.6', contextWindow: 200000, maxTokens: 131072 }),
])
const ZCODE_PLAN_MODEL_IDS = new Set(ZCODE_PLAN_MODELS.map(model => model.id))

/**
 * Keep pi-ai's own entries when available and fill the documented GLM Coding
 * Plan models in plan order, ahead of any remaining catalog entries.
 * @param catalog - pi-ai's ZCode Coding Plan models.
 * @returns the expanded catalog, or the original if it has no template entry.
 */
export function withZcodePlanModels(catalog) {
  const template = catalog.find(model => model.id === 'glm-5.3')
    ?? catalog.find(model => model.id === 'glm-5.4')
    ?? catalog[0]
  if (template === undefined) return catalog
  const upstream = new Map(catalog.map(model => [model.id, model]))
  const plan = ZCODE_PLAN_MODELS.map(model => ({ ...(upstream.get(model.id) ?? template), ...model }))
  return [...plan, ...catalog.filter(model => !ZCODE_PLAN_MODEL_IDS.has(model.id))]
}

function withZcodeRegionBaseUrl(apiKey, catalogBaseUrl) {
  return Object.freeze({
    ...apiKey,
    async resolve(input) {
      const resolution = await apiKey.resolve(input)
      if (resolution === undefined) return undefined
      const baseUrl = zcodeRegionBaseUrl(input?.credential?.region, catalogBaseUrl)
      return {
        ...resolution,
        auth: { ...resolution.auth, baseUrl },
        // The quota reader needs the stored organization/project/planType;
        // keep them on the host-only resolution beside the resolved key.
        ...(input?.credential === undefined ? {} : { credential: input.credential }),
      }
    },
  })
}

/**
 * Reuse pi-ai's ZCode Coding Plan protocol and catalog while giving the DSH
 * subscription route an identity distinct from the generic `zai-coding-cn`
 * provider. Only API-key auth is exposed; ambient environment keys are blocked
 * by the plugin's auth context. Each stored credential's region chooses the
 * model base URL, and the catalog is patched with the documented plan models.
 * @returns the ZCode subscription provider.
 */
export function createZcodeSubscriptionProvider() {
  const base = zaiCodingCnProvider()
  if (base.auth?.apiKey === undefined) {
    throw new Error('The installed pi-ai ZCode provider does not expose the required subscription authentication method')
  }
  const catalogBaseUrl = base.baseUrl
  const baseUrl = zcodeRegionBaseUrl(DEFAULT_ZCODE_REGION, catalogBaseUrl)
  const models = Object.freeze(withZcodePlanModels(base.getModels()).map(model => Object.freeze({
    ...model,
    provider: ZCODE_PROVIDER,
    baseUrl,
  })))
  return Object.freeze({
    id: ZCODE_PROVIDER,
    name: ZCODE_DISPLAY_NAME,
    baseUrl,
    headers: base.headers,
    auth: Object.freeze({ apiKey: withZcodeRegionBaseUrl(base.auth.apiKey, catalogBaseUrl) }),
    getModels: () => models,
    stream: (model, context, options) => base.stream(model, context, options),
    streamSimple: (model, context, options) => base.streamSimple(model, context, options),
  })
}

function storedOptionalString(value, message) {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new Error(message)
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * Validate and normalize a stored ZCode credential.
 * @param value - the parsed JSON value from the DSH credentials service.
 * @returns the normalized API-key credential.
 */
export function normalizeZcodeCredential(value) {
  if (value === undefined) return undefined
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('ZCode credential store received a malformed credential')
  }
  if (value.type !== 'api_key') {
    throw new Error('ZCode credential store received an unsupported credential type')
  }
  if (typeof value.key !== 'string' || value.key.length === 0 || !LEGAL_API_KEY.test(value.key)) {
    throw new Error('ZCode credential store received a malformed API key')
  }
  if (value.region !== undefined && (typeof value.region !== 'string' || !ZCODE_REGIONS.includes(value.region))) {
    throw new Error('ZCode credential store received an unknown ZCode region')
  }
  const organization = storedOptionalString(value.organization, 'ZCode credential store received a malformed organization')
  const project = storedOptionalString(value.project, 'ZCode credential store received a malformed project')
  let planType
  if (value.planType !== undefined) {
    if (value.planType !== 1 && value.planType !== 2) {
      throw new Error('ZCode credential store received an invalid plan type')
    }
    planType = value.planType
  }
  return {
    type: 'api_key',
    key: value.key,
    ...(value.region === undefined ? {} : { region: value.region }),
    ...(organization === undefined ? {} : { organization }),
    ...(project === undefined ? {} : { project }),
    ...(planType === undefined ? {} : { planType }),
  }
}

/** DSH credential store adapter for the ZCode subscription vendor. */
export class DshZcodeCredentialStore extends DshApiKeyCredentialStore {
  constructor(credentials, ref) {
    super(credentials, ref, {
      provider: ZCODE_PROVIDER,
      label: 'ZCode',
      normalize: normalizeZcodeCredential,
    })
  }
}

function optionalPlanType(value) {
  if (value === undefined || value === null) return undefined
  if (value !== 1 && value !== 2) throw new Error('ZCode subscription plan type is invalid')
  return value
}

function zcodeStatusFrom(current) {
  if (current === undefined) return { authenticated: false, provider: ZCODE_PROVIDER }
  return {
    authenticated: true,
    provider: ZCODE_PROVIDER,
    method: 'api_key',
    region: zcodeRegionOf(current.region),
    ...(current.organization === undefined ? {} : { organization: current.organization }),
    ...(current.project === undefined ? {} : { project: current.project }),
    ...(current.planType === undefined ? {} : { planType: current.planType }),
  }
}

/**
 * Build the ZCode account service: status, API-key connection, and logout.
 * The key is validated with Kimi's printable-ASCII rule; organization and
 * project are trimmed and empty values are dropped; planType must be 1 or 2.
 * @param models - the pi-ai Models collection used for logout.
 * @param store - the ZCode credential store.
 * @returns the frozen auth service.
 */
export function createZcodeAuthService(models, store) {
  const status = async options => zcodeStatusFrom(await store.read(ZCODE_PROVIDER, options))
  return Object.freeze({
    async status(options) {
      return status(options)
    },
    async setApiKey(apiKey, options = {}) {
      options?.signal?.throwIfAborted?.()
      const value = typeof apiKey === 'string' ? apiKey.trim() : ''
      if (value.length === 0 || !LEGAL_API_KEY.test(value)) {
        throw new Error('ZCode subscription API key is invalid')
      }
      const region = zcodeRegionOf(options?.region)
      const organization = trimmedOptionalString(options?.organization, 'ZCode subscription organization is invalid')
      const project = trimmedOptionalString(options?.project, 'ZCode subscription project is invalid')
      const planType = optionalPlanType(options?.planType)
      await store.modify(ZCODE_PROVIDER, async () => ({
        type: 'api_key',
        key: value,
        region,
        ...(organization === undefined ? {} : { organization }),
        ...(project === undefined ? {} : { project }),
        ...(planType === undefined ? {} : { planType }),
      }), options)
      return status(options)
    },
    async logout(options) {
      await models.logout(ZCODE_PROVIDER, options)
      return status(options)
    },
  })
}

const ZCODE_SAFE_MESSAGES = new Set([
  'ZCode subscription API key is invalid',
  'ZCode subscription API key is invalid or expired',
  'ZCode subscription region is invalid',
  'ZCode subscription region is not recognized',
  'ZCode subscription organization is invalid',
  'ZCode subscription project is invalid',
  'ZCode subscription plan type is invalid',
  'ZCode subscription is not connected',
  'ZCode subscription does not include a Coding Plan',
  'ZCode subscription authentication requires the DSH credentials service',
  'ZCode usage is unavailable',
  'Could not read ZCode subscription usage',
])
const ZCODE_SAFE_PREFIXES = Object.freeze(['unknown ZCode auth endpoint: ', 'ZCode credential store '])

function isSafeZcodeError(message) {
  return ZCODE_SAFE_MESSAGES.has(message) || ZCODE_SAFE_PREFIXES.some(prefix => message.startsWith(prefix))
}

/**
 * Map the loopback ZCode channel onto the status, API-key, logout, and usage
 * services.
 * @param auth - the ZCode auth service.
 * @param options - optional usage reader.
 * @returns the Connection endpoint handler.
 */
export function createZcodeRpcHandler(auth, { usageReader } = {}) {
  return createApiKeyRpcHandler({ auth, usageReader, label: 'ZCode', isSafeError: isSafeZcodeError })
}

const ZCODE_WINDOW_DEFINITIONS = Object.freeze([
  Object.freeze({ key: 'fiveHour', window: Object.freeze({ duration: 5, unit: 'hour' }), unit: 3, number: 5 }),
  Object.freeze({ key: 'sevenDay', window: Object.freeze({ duration: 7, unit: 'day' }), unit: 6, number: 1 }),
  Object.freeze({ key: 'monthly', window: Object.freeze({ duration: 1, unit: 'month' }), unit: 5, number: 1 }),
])

function zcodeWindowDefinitionOf(item) {
  const unit = integerOf(item.unit)
  const number = integerOf(item.number)
  return ZCODE_WINDOW_DEFINITIONS.find(entry => entry.unit === unit && entry.number === number)
}

function percentageOf(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function zcodeRowFrom(item, definition) {
  const usedCount = integerOf(item.currentValue)
  const limitCount = integerOf(item.usage)
  const remainingCount = integerOf(item.remaining)
  let usedPercent = percentageOf(item.percentage)
  if (usedPercent === undefined && usedCount !== undefined && limitCount !== undefined && limitCount > 0) {
    usedPercent = usedCount / limitCount * 100
  }
  if (usedPercent === undefined && remainingCount !== undefined && limitCount !== undefined && limitCount > 0) {
    usedPercent = (limitCount - remainingCount) / limitCount * 100
  }
  if (usedPercent === undefined) return null
  const normalizedUsedPercent = roundPercent(clampPercent(usedPercent))
  const remainingPercent = roundPercent(100 - normalizedUsedPercent)
  const hasCounters = usedCount !== undefined && limitCount !== undefined && limitCount > 0
  const used = hasCounters ? Math.max(0, usedCount) : normalizedUsedPercent
  const limit = hasCounters ? Math.max(0, limitCount) : 100
  const remaining = hasCounters
    ? remainingCount !== undefined ? Math.max(0, remainingCount) : Math.max(0, limit - used)
    : remainingPercent
  const resetAt = isoFromEpochMs(item.nextResetTime)
  return {
    window: definition.window,
    used,
    limit,
    remaining,
    remainingPercent,
    usedPercent: normalizedUsedPercent,
    ...(resetAt === undefined ? {} : { resetAt }),
  }
}

/**
 * Normalize the BigModel quota payload into small client-owned JSON.
 * Windows are recognized only by `type` + `unit` + `number`, never by index:
 * prompt pools are `TOKENS_LIMIT`/`CREDIT_LIMIT`, `TIME_LIMIT` is the tool pool
 * and fills the monthly window only when no prompt row does. `percentage` is
 * the used percent and is converted to the row's remaining percentage.
 * @param payload - the decoded quota response.
 * @returns the normalized usage shape with ISO reset times.
 */
export function parseZcodeUsage(payload) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return { summary: null, limits: [], extraUsage: null }
  }
  const code = integerOf(payload.code)
  if (payload.success === false || (code !== undefined && code !== 200)) {
    if (code === 500) throw new Error('ZCode subscription does not include a Coding Plan')
    if (code === 401 || code === 403) throw new Error('ZCode subscription API key is invalid or expired')
    throw new Error('Could not read ZCode subscription usage')
  }
  const data = payload.data !== null && typeof payload.data === 'object' && !Array.isArray(payload.data)
    ? payload.data
    : undefined
  const items = data !== undefined && Array.isArray(data.limits) ? data.limits : []
  const promptRows = new Map()
  const promptPriorities = new Map()
  let toolMonthly
  for (const item of items) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    const definition = zcodeWindowDefinitionOf(item)
    if (definition === undefined) continue
    const type = typeof item.type === 'string' ? item.type.toUpperCase() : ''
    if (type === 'TIME_LIMIT') {
      if (definition.key === 'monthly' && toolMonthly === undefined) toolMonthly = item
      continue
    }
    if (type !== 'TOKENS_LIMIT' && type !== 'CREDIT_LIMIT') continue
    // A newer credit-format row wins over a legacy token row for the same window.
    const priority = type === 'CREDIT_LIMIT' ? 0 : 1
    const existing = promptPriorities.get(definition.key)
    if (existing !== undefined && existing <= priority) continue
    promptPriorities.set(definition.key, priority)
    promptRows.set(definition.key, item)
  }
  const limits = []
  for (const definition of ZCODE_WINDOW_DEFINITIONS) {
    const promptItem = promptRows.get(definition.key)
    let row = promptItem === undefined ? null : zcodeRowFrom(promptItem, definition)
    if (row === null && definition.key === 'monthly' && toolMonthly !== undefined) {
      row = zcodeRowFrom(toolMonthly, definition)
    }
    if (row !== null) limits.push(row)
  }
  return { summary: null, limits, extraUsage: null }
}

function zcodeUsageRequest(resolution) {
  const apiKey = resolution?.auth?.apiKey
  if (typeof apiKey !== 'string' || apiKey.length === 0) throw new Error('ZCode subscription is not connected')
  const site = zcodeRegionSiteOfAuth(resolution?.auth)
  const credential = resolution?.credential !== null && typeof resolution?.credential === 'object'
    ? resolution.credential
    : {}
  const organization = typeof credential.organization === 'string' && credential.organization.length > 0
    ? credential.organization
    : undefined
  const project = typeof credential.project === 'string' && credential.project.length > 0
    ? credential.project
    : undefined
  const headers = { authorization: apiKey, accept: 'application/json' }
  let url = site.usageUrl
  if (organization !== undefined && project !== undefined) {
    headers['bigmodel-organization'] = organization
    headers['bigmodel-project'] = project
    const planType = credential.planType === 1 || credential.planType === 2 ? credential.planType : 2
    url = `${site.usageUrl}?type=${planType}`
  }
  return { url, headers }
}

/**
 * Cached, single-flight ZCode usage reader. The stored key is sent exactly as
 * `authorization` without a Bearer prefix; organization and project become the
 * BigModel context headers plus the plan `type` query. Credentials and
 * response bodies stay host-only.
 * @param options - auth resolver plus optional fetch, clock, and cache settings.
 * @returns a host-only usage reader with `read` and `invalidate`.
 */
export function createZcodeUsageReader({ getAuth, fetchImpl, now, ttlMs, timeoutMs } = {}) {
  return createVendorUsageReader({
    getAuth,
    fetchImpl,
    now,
    ttlMs,
    timeoutMs,
    notConnected: 'ZCode subscription is not connected',
    readError: 'Could not read ZCode subscription usage',
    request: zcodeUsageRequest,
    parse: parseZcodeUsage,
    statusError: status => status === 401 || status === 403
      ? new Error('ZCode subscription API key is invalid or expired')
      : new Error('Could not read ZCode subscription usage'),
  })
}
