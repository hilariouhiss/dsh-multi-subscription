import assert from 'node:assert/strict'
import test from 'node:test'

import { quotaWindowKey } from '../src/quota-window.js'
import {
  createMinimaxAuthService,
  createMinimaxRpcHandler,
  createMinimaxSubscriptionProvider,
  createMinimaxUsageReader,
  DEFAULT_MINIMAX_REGION,
  DshMinimaxCredentialStore,
  MINIMAX_API_ORIGINS,
  MINIMAX_CREDENTIAL_NAME,
  MINIMAX_DISPLAY_NAME,
  MINIMAX_PROVIDER,
  MINIMAX_REGIONS,
  MINIMAX_USAGE_URL,
  minimaxApiOrigin,
  minimaxRegionBaseUrl,
  minimaxRegionOf,
  minimaxRegionSite,
  minimaxRegionSiteOfAuth,
  normalizeMinimaxCredential,
  parseMinimaxTokenPlanUsage,
  parseMinimaxUsage,
  withMinimaxPlanModels,
} from '../src/minimax-subscription.js'

const iso = ms => new Date(ms).toISOString()

// What the token-plan endpoint an account sign-in reads answers with.
const TOKEN_PLAN_PAYLOAD = {
  model_remains: [
    { model_name: 'other', current_interval_status: 1, current_interval_remaining_percent: 1, end_time: 1 },
    {
      model_name: 'general',
      current_interval_status: 1,
      current_interval_usage_count: 20,
      current_interval_total_count: 100,
      current_interval_remaining_percent: 80,
      end_time: 1796731215319,
      current_weekly_status: 1,
      current_weekly_usage_count: 300,
      current_weekly_total_count: 1000,
      weekly_end_time: 1797274352477,
    },
  ],
  base_resp: { status_code: 0, status_msg: 'success' },
}

const REMAINS_PAYLOAD = {
  model_remains: [{
    model_name: 'general',
    current_interval_used_percent: '8%',
    current_interval_total_percent: '100%',
    current_interval_status: 1,
    end_time: 1796731215319,
    remains_time: 1553506,
    current_weekly_used_percent: '19%',
    current_weekly_total_percent: '100%',
    current_weekly_status: 1,
    weekly_end_time: 1797274352477,
    weekly_remains_time: 544690664,
  }],
  base_resp: { status_code: 0, status_msg: 'success' },
}

function memoryCredentials(initial) {
  let value = initial
  return {
    async resolve() { return value === undefined ? undefined : { value } },
    async set(_ref, next) { value = next },
    async unset() { value = undefined },
    readRaw() { return value },
  }
}

const fakeModels = store => ({
  async logout(providerId, options) {
    await store.delete(providerId, options)
  },
})

test('MiniMax remains payload is normalized into 5-hour and 7-day rows', () => {
  const parsed = parseMinimaxUsage(REMAINS_PAYLOAD)
  assert.equal(parsed.summary, null)
  assert.equal(parsed.extraUsage, null)
  assert.deepEqual(parsed.limits, [
    { window: { duration: 5, unit: 'hour' }, used: 8, limit: 100, remaining: 92, remainingPercent: 92, usedPercent: 8, resetAt: iso(1796731215319) },
    { window: { duration: 7, unit: 'day' }, used: 19, limit: 100, remaining: 81, remainingPercent: 81, usedPercent: 19, resetAt: iso(1797274352477) },
  ])
  assert.deepEqual(parsed.limits.map(row => quotaWindowKey(row.window)), ['fiveHour', 'sevenDay'])
})

test('MiniMax reads only the general row and honors window statuses', () => {
  const general = REMAINS_PAYLOAD.model_remains[0]
  const withOthers = parseMinimaxUsage({
    model_remains: [{ model_name: 'other', current_interval_used_percent: '99%', current_interval_total_percent: '100%', current_interval_status: 1 }, general],
    base_resp: { status_code: 0 },
  })
  assert.deepEqual(withOthers.limits.map(row => row.usedPercent), [8, 19])

  const weeklyOmitted = parseMinimaxUsage({
    model_remains: [{ ...general, current_weekly_status: 3 }],
    base_resp: { status_code: 0 },
  })
  assert.deepEqual(weeklyOmitted.limits.map(row => quotaWindowKey(row.window)), ['fiveHour'])

  const intervalOmitted = parseMinimaxUsage({
    model_remains: [{ ...general, current_interval_status: 3 }],
    base_resp: { status_code: 0 },
  })
  assert.deepEqual(intervalOmitted.limits.map(row => quotaWindowKey(row.window)), ['sevenDay'])

  const none = parseMinimaxUsage({
    model_remains: [{ ...general, current_interval_status: 3, current_weekly_status: 3 }],
    base_resp: { status_code: 0 },
  })
  assert.deepEqual(none.limits, [])

  const exhausted = parseMinimaxUsage({
    model_remains: [{
      ...general,
      current_interval_used_percent: '100%',
      current_interval_status: 2,
      current_weekly_used_percent: '8.5%',
      current_weekly_total_percent: '100%',
    }],
    base_resp: { status_code: 0 },
  })
  assert.equal(exhausted.limits[0].remainingPercent, 0)
  assert.equal(exhausted.limits[0].usedPercent, 100)
  assert.equal(exhausted.limits[1].usedPercent, 8.5)
  assert.equal(exhausted.limits[1].remainingPercent, 91.5)

  const noGeneral = parseMinimaxUsage({
    model_remains: [{ model_name: 'other', current_interval_used_percent: '8%' }],
    base_resp: { status_code: 0 },
  })
  assert.deepEqual(noGeneral, { summary: null, limits: [], extraUsage: null })
})

test('MiniMax base_resp errors map to fixed messages without upstream text', () => {
  for (const [code, message] of [
    [1016, 'MiniMax subscription API key is invalid or expired'],
    [1003, 'MiniMax subscription API key is not allowed'],
    [2057, 'MiniMax subscription API key is not a plan key'],
    [2062, 'MiniMax subscription plan is unavailable or rate limited'],
    [9999, 'Could not read MiniMax subscription usage'],
  ]) {
    assert.throws(
      () => parseMinimaxUsage({ base_resp: { status_code: code, status_msg: 'secret-upstream-body' } }),
      error => error.message === message && !error.message.includes('secret-upstream-body'),
    )
  }
  assert.throws(
    () => parseMinimaxUsage({ base_resp: { status_code: '1016', status_msg: 'secret-upstream-body' } }),
    error => error.message === 'MiniMax subscription API key is invalid or expired',
  )
  assert.deepEqual(parseMinimaxUsage({ base_resp: { status_code: 0 } }), { summary: null, limits: [], extraUsage: null })
  assert.deepEqual(parseMinimaxUsage({}), { summary: null, limits: [], extraUsage: null })
  assert.deepEqual(parseMinimaxUsage(null), { summary: null, limits: [], extraUsage: null })
})

test('MiniMax regions validate and map current model and quota hosts', () => {
  assert.equal(minimaxRegionOf(undefined), DEFAULT_MINIMAX_REGION)
  assert.equal(minimaxRegionOf('global'), 'global')
  assert.equal(minimaxRegionOf('mainland-cn'), 'mainland-cn')
  assert.throws(() => minimaxRegionOf('mars'), /region is invalid/u)
  assert.deepEqual(minimaxRegionSite('global'), {
    region: 'global',
    apiOrigin: 'https://api.minimax.io',
    modelBaseUrl: 'https://api.minimax.io/anthropic',
    usageUrl: 'https://api.minimax.io/backend/account/token_plan/remains_percent',
    accountHost: 'https://account.minimax.io',
  })
  assert.equal(minimaxRegionBaseUrl('global', 'https://api.minimaxi.com/anthropic'), 'https://api.minimax.io/anthropic')
  assert.equal(minimaxRegionBaseUrl(undefined, 'https://api.minimaxi.com/anthropic'), 'https://api.minimax.cn/anthropic')
  assert.equal(minimaxRegionBaseUrl('mainland-cn', 'https://api.minimax.cn/anthropic'), 'https://api.minimax.cn/anthropic')
  assert.throws(() => minimaxRegionBaseUrl('global', 'https://evil.example/anthropic'), /unexpected MiniMax base URL/u)
  assert.equal(minimaxRegionSiteOfAuth({ baseUrl: 'https://api.minimax.io/anthropic' }).region, 'global')
  assert.equal(minimaxRegionSiteOfAuth({ baseUrl: 'https://api.minimaxi.com/anthropic' }).region, 'mainland-cn')
  assert.equal(minimaxRegionSiteOfAuth(undefined).region, 'mainland-cn')
  assert.throws(() => minimaxRegionSiteOfAuth({ baseUrl: 'https://evil.example' }), /not recognized/u)
  assert.deepEqual(MINIMAX_REGIONS, ['mainland-cn', 'global'])
  assert.equal(minimaxRegionSite('mainland-cn').accountHost, 'https://account.minimaxi.com')
  assert.deepEqual(MINIMAX_API_ORIGINS, ['https://api.minimax.cn', 'https://api.minimax.io', 'https://api.minimaxi.com'])
  assert.equal(minimaxApiOrigin('https://api.minimaxi.com'), 'https://api.minimaxi.com')
  assert.equal(minimaxApiOrigin('https://api.minimax.io/some/path'), 'https://api.minimax.io')
  for (const value of [undefined, '', 'not a url', 'http://api.minimax.cn', 'https://evil.example', 'https://api.minimax.cn.evil.example', 'https://user:pass@api.minimax.cn']) {
    assert.equal(minimaxApiOrigin(value), undefined, String(value))
  }
  assert.equal(MINIMAX_USAGE_URL, 'https://api.minimax.cn/backend/account/token_plan/remains_percent')
  assert.doesNotMatch(MINIMAX_USAGE_URL, /\/v1\/(?:token_plan|api\/openplatform)/u)
})

test('MiniMax provider keeps its identity, M Plan catalog, and subscription auth', async () => {
  const provider = createMinimaxSubscriptionProvider()
  assert.equal(provider.id, MINIMAX_PROVIDER)
  assert.equal(provider.name, MINIMAX_DISPLAY_NAME)
  assert.equal(provider.baseUrl, 'https://api.minimax.cn/anthropic')
  assert.deepEqual(Object.keys(provider.auth), ['apiKey'])
  assert.equal(provider.auth.oauth, undefined)
  const models = provider.getModels()
  assert.equal(new Set(models.map(model => model.id)).size, models.length)
  assert.deepEqual(models.slice(0, 3).map(model => [model.id, model.contextWindow]), [
    ['MiniMax-M4', 1000000],
    ['MiniMax-M3.1-Flash', 1000000],
    ['MiniMax-M3', 1000000],
  ])
  assert.equal(models.find(model => model.id === 'MiniMax-M4').maxTokens, 262144)
  assert.equal(models.find(model => model.id === 'MiniMax-M3.1-Flash').maxTokens, 524288)
  assert.ok(models.every(model => model.provider === MINIMAX_PROVIDER && model.api === 'anthropic-messages'))
  assert.ok(models.every(model => model.baseUrl === 'https://api.minimax.cn/anthropic'))
  assert.ok(models.find(model => model.id === 'MiniMax-M4').input.includes('image'))

  const resolve = credential => provider.auth.apiKey.resolve({
    ctx: { env: async () => undefined, fileExists: async () => false },
    credential,
    signal: new AbortController().signal,
  })
  const global = await resolve({ type: 'api_key', key: 'sk-cp-global', region: 'global' })
  assert.deepEqual(global.auth, { apiKey: 'sk-cp-global', baseUrl: 'https://api.minimax.io/anthropic' })
  const legacy = await resolve({ type: 'api_key', key: 'sk-cp-key' })
  assert.deepEqual(legacy.auth, { apiKey: 'sk-cp-key', baseUrl: 'https://api.minimax.cn/anthropic' })
  const mainland = await resolve({ type: 'api_key', key: 'sk-cp-key', region: 'mainland-cn' })
  assert.deepEqual(mainland.auth, { apiKey: 'sk-cp-key', baseUrl: 'https://api.minimax.cn/anthropic' })
  assert.equal(await resolve(undefined), undefined)
  assert.equal(provider.auth.apiKey.name, 'MiniMax CN API key')
  assert.equal(typeof provider.auth.apiKey.login, 'function')

  const oauth = { name: 'MiniMax (subscription)' }
  const withOauth = createMinimaxSubscriptionProvider({ oauth })
  assert.deepEqual(Object.keys(withOauth.auth), ['apiKey', 'oauth'])
  assert.equal(withOauth.auth.oauth, oauth)
})

test('missing MiniMax M Plan models are synthesized from the M3 catalog entry', () => {
  const template = {
    id: 'MiniMax-M3',
    name: 'MiniMax-M3',
    api: 'anthropic-messages',
    provider: 'minimax-cn',
    baseUrl: 'https://api.minimaxi.com/anthropic',
    reasoning: true,
    input: ['text', 'image'],
    cost: { input: 0.3, output: 1.2, cacheRead: 0.06, cacheWrite: 0 },
    contextWindow: 1000000,
    maxTokens: 512000,
    type: 'chat',
  }
  const m27 = { ...template, id: 'MiniMax-M2.7', name: 'MiniMax-M2.7', contextWindow: 204800, maxTokens: 131072, input: ['text'] }
  const patched = withMinimaxPlanModels([m27, template])
  assert.deepEqual(patched.map(model => model.id), ['MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3', 'MiniMax-M2.7'])
  const m4 = patched.find(model => model.id === 'MiniMax-M4')
  assert.equal(m4.api, 'anthropic-messages')
  assert.equal(m4.baseUrl, template.baseUrl)
  assert.equal(m4.contextWindow, 1000000)
  assert.equal(m4.maxTokens, 262144)
  assert.deepEqual(m4.input, ['text', 'image'])
  assert.deepEqual(m4.compat, { forceAdaptiveThinking: true })
  assert.equal(m4.thinkingLevelMap.xhigh, 'xhigh')
  assert.equal(m4.thinkingLevelMap.off, null)
  const flash = patched.find(model => model.id === 'MiniMax-M3.1-Flash')
  assert.equal(flash.maxTokens, 524288)
  assert.deepEqual(flash.compat, { forceAdaptiveThinking: true })
  assert.equal(patched.find(model => model.id === 'MiniMax-M2.7').contextWindow, 204800)
  assert.deepEqual(withMinimaxPlanModels([]), [])
})

test('MiniMax model requests authenticate with Authorization Bearer', async () => {
  const provider = createMinimaxSubscriptionProvider()
  const model = provider.getModels().find(entry => entry.id === 'MiniMax-M4')
  const requests = []
  const fetchImpl = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    const text = typeof init?.body === 'string' ? init.body : undefined
    requests.push({ url, headers, body: text === undefined ? undefined : JSON.parse(text) })
    return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'offline test' } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }
  const events = []
  const context = { messages: [{ role: 'user', content: 'hello', timestamp: 0 }] }
  for await (const event of provider.streamSimple(model, context, {
    apiKey: 'sk-cp-direct-key',
    fetch: fetchImpl,
    maxRetries: 0,
  })) {
    events.push(event)
  }
  assert.equal(events.at(-1).type, 'error')
  assert.equal(requests.length, 1)
  assert.ok(requests[0].url.startsWith('https://api.minimax.cn/anthropic/'), requests[0].url)
  assert.equal(requests[0].headers.get('authorization'), 'Bearer sk-cp-direct-key')
  assert.equal(requests[0].headers.get('x-api-key'), null)
  if (requests[0].body !== undefined) assert.equal(requests[0].body.model, 'MiniMax-M4')
})

test('MiniMax credentials validate the key, store optional region, and ignore ZCode metadata', async () => {
  const backend = memoryCredentials()
  const store = new DshMinimaxCredentialStore(backend, 'MINIMAX_CREDENTIAL')
  const auth = createMinimaxAuthService(fakeModels(store), store)
  assert.deepEqual(await auth.status(), { authenticated: false, provider: MINIMAX_PROVIDER })
  for (const apiKey of ['', '   ', 'key with space', 'key\nnewline', 'clé', undefined]) {
    await assert.rejects(() => auth.setApiKey(apiKey), /API key is invalid/u)
  }
  await assert.rejects(() => auth.setApiKey('sk-cp-key', { region: 'mars' }), /region is invalid/u)
  assert.equal(backend.readRaw(), undefined)

  const global = await auth.setApiKey('  sk-cp-global  ', {
    region: 'global',
    organization: 123,
    project: { bad: true },
    planType: 99,
  })
  assert.deepEqual(global, {
    authenticated: true,
    provider: MINIMAX_PROVIDER,
    method: 'api_key',
    region: 'global',
  })
  assert.deepEqual(JSON.parse(backend.readRaw()), { type: 'api_key', key: 'sk-cp-global', region: 'global' })
  assert.doesNotMatch(JSON.stringify(global), /sk-cp-global/u)
  assert.deepEqual(await store.list(), [{ providerId: MINIMAX_PROVIDER, type: 'api_key' }])

  const minimal = await auth.setApiKey('sk-cp-default')
  assert.deepEqual(minimal, {
    authenticated: true,
    provider: MINIMAX_PROVIDER,
    method: 'api_key',
    region: 'mainland-cn',
  })
  assert.deepEqual(JSON.parse(backend.readRaw()), { type: 'api_key', key: 'sk-cp-default' })
  const explicit = await auth.setApiKey('sk-cp-mainland', { region: 'mainland-cn' })
  assert.equal(explicit.region, 'mainland-cn')
  assert.deepEqual(JSON.parse(backend.readRaw()), { type: 'api_key', key: 'sk-cp-mainland', region: 'mainland-cn' })

  assert.deepEqual(await auth.logout(), { authenticated: false, provider: MINIMAX_PROVIDER })
  assert.equal(backend.readRaw(), undefined)
  assert.equal(MINIMAX_CREDENTIAL_NAME, 'MINIMAX_SUBSCRIPTION_CREDENTIAL')
})

test('MiniMax stored credentials are validated on read and drop ZCode metadata', async () => {
  for (const [raw, pattern] of [
    ['not json minimax-secret-key', /malformed credential JSON/u],
    [JSON.stringify({ type: 'session', key: 'ok-key' }), /unsupported credential type/u],
    [JSON.stringify({ type: 'oauth', key: 'ok-key' }), /malformed OAuth credential/u],
    [JSON.stringify({ type: 'oauth', access: 'access-1', expires: 1 }), /malformed OAuth credential/u],
    [JSON.stringify({ type: 'oauth', access: 'access-1', refresh: 'refresh-1', expires: '1' }), /malformed OAuth credential/u],
    [JSON.stringify({ type: 'oauth', access: 'access 1', refresh: 'refresh-1', expires: 1 }), /malformed OAuth credential/u],
    [JSON.stringify({ type: 'api_key', key: 'bad key' }), /malformed API key/u],
    [JSON.stringify({ type: 'api_key', key: 'ok-key', region: 'mars' }), /unknown MiniMax region/u],
  ]) {
    const store = new DshMinimaxCredentialStore(memoryCredentials(raw), 'MINIMAX_CREDENTIAL')
    await assert.rejects(
      () => store.read(MINIMAX_PROVIDER),
      error => pattern.test(error.message) && !error.message.includes('minimax-secret-key'),
    )
  }
  const extras = new DshMinimaxCredentialStore(
    memoryCredentials(JSON.stringify({ type: 'api_key', key: 'ok-key', region: 'global', organization: 'org', project: 'proj', planType: 1 })),
    'MINIMAX_CREDENTIAL',
  )
  assert.deepEqual(await extras.read(MINIMAX_PROVIDER), { type: 'api_key', key: 'ok-key', region: 'global' })
  const store = new DshMinimaxCredentialStore(memoryCredentials(), 'MINIMAX_CREDENTIAL')
  await assert.rejects(() => store.read('kimi-subscription'), /does not own provider/u)
  assert.deepEqual(await store.list(), [])
  assert.equal(normalizeMinimaxCredential(undefined), undefined)

  const signedIn = new DshMinimaxCredentialStore(memoryCredentials(JSON.stringify({
    type: 'oauth',
    access: 'access-1',
    refresh: 'refresh-1',
    expires: 1796731215319,
    region: 'global',
    origin: 'https://api.minimax.io',
    organization: 'org',
  })), 'MINIMAX_CREDENTIAL')
  assert.deepEqual(await signedIn.read(MINIMAX_PROVIDER), {
    type: 'oauth',
    access: 'access-1',
    refresh: 'refresh-1',
    expires: 1796731215319,
    region: 'global',
    origin: 'https://api.minimax.io',
  })
  assert.deepEqual(await signedIn.list(), [{ providerId: MINIMAX_PROVIDER, type: 'oauth' }])
  const unknownOrigin = new DshMinimaxCredentialStore(
    memoryCredentials(JSON.stringify({ type: 'oauth', access: 'access-1', refresh: 'refresh-1', expires: 1, origin: 'https://evil.example' })),
    'MINIMAX_CREDENTIAL',
  )
  assert.deepEqual(await unknownOrigin.read(MINIMAX_PROVIDER), {
    type: 'oauth',
    access: 'access-1',
    refresh: 'refresh-1',
    expires: 1,
  })
})

test('MiniMax usage requests use Bearer auth on current hosts per region', async () => {
  const observed = []
  const fetchImpl = async (url, init) => {
    observed.push({ url, headers: init.headers, redirect: init.redirect, signal: init.signal })
    return { ok: true, status: 200, async json() { return REMAINS_PAYLOAD } }
  }
  const readerFor = resolution => createMinimaxUsageReader({ getAuth: async () => resolution, fetchImpl, now: () => 1234 })
  const mainland = await readerFor({ auth: { apiKey: 'sk-cp-key', baseUrl: 'https://api.minimax.cn/anthropic' } }).read()
  assert.equal(mainland.fetchedAt, 1234)
  assert.equal(observed[0].url, 'https://api.minimax.cn/backend/account/token_plan/remains_percent')
  assert.deepEqual(observed[0].headers, { Authorization: 'Bearer sk-cp-key', Accept: 'application/json' })
  assert.equal(observed[0].redirect, 'error')
  assert.ok(observed[0].signal instanceof AbortSignal)
  assert.doesNotMatch(JSON.stringify(mainland), /sk-cp-key/u)

  await readerFor({ auth: { apiKey: 'sk-cp-key', baseUrl: 'https://api.minimax.io/anthropic' } }).read()
  assert.equal(observed[1].url, 'https://api.minimax.io/backend/account/token_plan/remains_percent')
  assert.deepEqual(observed[1].headers, { Authorization: 'Bearer sk-cp-key', Accept: 'application/json' })

  await readerFor({ auth: { apiKey: 'sk-cp-key', baseUrl: 'https://api.minimaxi.com/anthropic' } }).read()
  assert.equal(observed[2].url, 'https://api.minimax.cn/backend/account/token_plan/remains_percent')

  const before = observed.length
  await assert.rejects(
    () => readerFor({ auth: { apiKey: 'sk-cp-key', baseUrl: 'https://evil.example/anthropic' } }).read(),
    /region is not recognized/u,
  )
  assert.equal(observed.length, before)
  const notConnected = createMinimaxUsageReader({ getAuth: async () => undefined, fetchImpl })
  await assert.rejects(() => notConnected.read(), { message: 'MiniMax subscription is not connected' })
  assert.ok(observed.every(entry => !entry.url.includes('/v1/token_plan/remains') && !entry.url.includes('/v1/api/openplatform/coding_plan/remains')))
})

test('MiniMax usage reader caches, shares, times out, and keeps caller cancellation local', async () => {
  let calls = 0
  let clock = 1000
  const reader = createMinimaxUsageReader({
    getAuth: async () => ({ auth: { apiKey: 'sk-cp-key' } }),
    now: () => clock,
    fetchImpl: async () => {
      calls += 1
      return { ok: true, status: 200, async json() { return REMAINS_PAYLOAD } }
    },
  })
  const first = await reader.read()
  const second = await reader.read()
  assert.equal(calls, 1)
  assert.deepEqual(second, first)
  assert.equal(first.fetchedAt, 1000)
  clock += 61_000
  await reader.read()
  assert.equal(calls, 2)
  await reader.read({ force: true })
  assert.equal(calls, 3)
  reader.invalidate()
  await reader.read()
  assert.equal(calls, 4)

  let sharedCalls = 0
  let release
  const gate = new Promise(resolve => { release = resolve })
  let markSharedStarted
  const sharedStarted = new Promise(resolve => { markSharedStarted = resolve })
  const shared = createMinimaxUsageReader({
    getAuth: async () => ({ auth: { apiKey: 'sk-cp-key' } }),
    fetchImpl: async () => {
      sharedCalls += 1
      markSharedStarted()
      await gate
      return { ok: true, status: 200, async json() { return REMAINS_PAYLOAD } }
    },
  })
  const a = shared.read()
  const b = shared.read()
  await sharedStarted
  assert.equal(sharedCalls, 1)
  release()
  const [one, two] = await Promise.all([a, b])
  assert.equal(sharedCalls, 1)
  assert.equal(one.limits[0].remainingPercent, 92)
  assert.deepEqual(two, one)

  let timeoutCalls = 0
  const timed = createMinimaxUsageReader({
    getAuth: async () => ({ auth: { apiKey: 'sk-cp-key' } }),
    timeoutMs: 5,
    fetchImpl: async (_url, init) => {
      timeoutCalls += 1
      return new Promise((resolve, reject) => {
        const fallback = setTimeout(() => reject(new Error('test fetch did not abort')), 1_000)
        init.signal.addEventListener('abort', () => {
          clearTimeout(fallback)
          reject(init.signal.reason)
        }, { once: true })
      })
    },
  })
  const firstTimeout = timed.read()
  const secondTimeout = timed.read()
  await assert.rejects(firstTimeout, error => error?.name === 'TimeoutError')
  await assert.rejects(secondTimeout, error => error?.name === 'TimeoutError')
  assert.equal(timeoutCalls, 1)
  await assert.rejects(timed.read(), error => error?.name === 'TimeoutError')
  assert.equal(timeoutCalls, 2)

  let requests = 0
  let sharedSignal
  let markStarted
  let releaseRequest
  const started = new Promise(resolve => { markStarted = resolve })
  const released = new Promise(resolve => { releaseRequest = resolve })
  const cancellable = createMinimaxUsageReader({
    getAuth: async () => ({ auth: { apiKey: 'sk-cp-key' } }),
    fetchImpl: async (_url, init) => {
      requests += 1
      sharedSignal = init.signal
      markStarted()
      await released
      init.signal.throwIfAborted()
      return { ok: true, status: 200, async json() { return REMAINS_PAYLOAD } }
    },
  })
  const controller = new AbortController()
  const reason = new DOMException('caller left', 'AbortError')
  const pending = assert.rejects(cancellable.read({ signal: controller.signal }), error => error === reason)
  await started
  controller.abort(reason)
  await pending
  assert.equal(sharedSignal.aborted, false)
  const late = cancellable.read()
  releaseRequest()
  assert.equal((await late).limits.length, 2)
  assert.equal(requests, 1)
})

test('MiniMax usage failures are fixed messages without keys or response bodies', async () => {
  const secret = 'sk-cp-secret-never-echo'
  const readerWith = fetchImpl => createMinimaxUsageReader({
    getAuth: async () => ({ auth: { apiKey: secret } }),
    fetchImpl,
  })
  const unauthorized = readerWith(async () => ({ ok: false, status: 401, async json() { return { msg: `bad key ${secret}` } } }))
  await assert.rejects(
    () => unauthorized.read(),
    error => error.message === 'MiniMax subscription API key is invalid or expired' && !error.message.includes(secret),
  )
  const forbidden = readerWith(async () => ({ ok: false, status: 403 }))
  await assert.rejects(
    () => forbidden.read(),
    error => error.message === 'MiniMax subscription API key is invalid or expired',
  )
  const rateLimited = readerWith(async () => ({ ok: false, status: 429 }))
  await assert.rejects(
    () => rateLimited.read(),
    error => error.message === 'MiniMax subscription plan is unavailable or rate limited',
  )
  const failed = readerWith(async () => ({ ok: false, status: 500, async json() { return { msg: `upstream body ${secret}` } } }))
  await assert.rejects(
    () => failed.read(),
    error => error.message === 'Could not read MiniMax subscription usage' && !error.message.includes(secret),
  )
  const html = readerWith(async () => ({ ok: true, status: 200, async json() { throw new SyntaxError(`Unexpected token < in ${secret}`) } }))
  await assert.rejects(
    () => html.read(),
    error => error.message === 'Could not read MiniMax subscription usage' && !error.message.includes(secret),
  )
  const network = readerWith(async () => { throw new Error(`socket hangup ${secret}`) })
  await assert.rejects(
    () => network.read(),
    error => error.message === 'Could not read MiniMax subscription usage' && !error.message.includes(secret),
  )
  const planError = readerWith(async () => ({
    ok: true,
    status: 200,
    async json() { return { base_resp: { status_code: 1016, status_msg: `bad key ${secret}` } } },
  }))
  await assert.rejects(
    () => planError.read(),
    error => error.message === 'MiniMax subscription API key is invalid or expired' && !error.message.includes(secret),
  )
  const noPlan = readerWith(async () => ({
    ok: true,
    status: 200,
    async json() { return { base_resp: { status_code: 2062, status_msg: `no plan ${secret}` } } },
  }))
  await assert.rejects(
    () => noPlan.read(),
    error => error.message === 'MiniMax subscription plan is unavailable or rate limited' && !error.message.includes(secret),
  )
})

test('MiniMax RPC envelope maps endpoints without exposing keys or upstream bodies', async () => {
  const backend = memoryCredentials()
  const store = new DshMinimaxCredentialStore(backend, 'MINIMAX_CREDENTIAL')
  const auth = createMinimaxAuthService(fakeModels(store), store)
  const usageReader = {
    invalidated: 0,
    async read({ force = false } = {}) {
      return { summary: null, limits: [], extraUsage: null, fetchedAt: 1, force }
    },
    invalidate() { this.invalidated += 1 },
  }
  const handler = createMinimaxRpcHandler(auth, { usageReader })
  const signal = new AbortController().signal
  assert.deepEqual(await handler('status', {}, signal), {
    ok: true,
    value: { authenticated: false, provider: MINIMAX_PROVIDER },
  })
  const secret = 'sk-cp-rpc-secret'
  const rejected = await handler('api-key/set', { apiKey: `bad key ${secret}` }, signal)
  assert.deepEqual(rejected, {
    ok: false,
    error: { code: 'bad-request', message: 'MiniMax subscription API key is invalid', details: { issues: [] } },
  })
  assert.doesNotMatch(JSON.stringify(rejected), new RegExp(secret, 'u'))
  assert.equal(usageReader.invalidated, 0)
  const saved = await handler('api-key/set', {
    apiKey: secret,
    region: 'global',
    organization: 123,
    project: { bad: true },
    planType: 99,
  }, signal)
  assert.deepEqual(saved, {
    ok: true,
    value: {
      authenticated: true,
      provider: MINIMAX_PROVIDER,
      method: 'api_key',
      region: 'global',
    },
  })
  assert.equal(usageReader.invalidated, 1)
  assert.doesNotMatch(JSON.stringify(saved), new RegExp(secret, 'u'))
  const usage = await handler('usage', { force: true }, signal)
  assert.equal(usage.ok, true)
  assert.equal(usage.value.force, true)
  assert.equal(usage.value.fetchedAt, 1)
  assert.deepEqual(await handler('bogus', {}, signal), {
    ok: false,
    error: { code: 'bad-request', message: 'unknown MiniMax auth endpoint: bogus', details: { issues: [] } },
  })
  assert.deepEqual(await handler('logout', {}, signal), {
    ok: true,
    value: { authenticated: false, provider: MINIMAX_PROVIDER },
  })
  assert.equal(usageReader.invalidated, 2)
  assert.equal(backend.readRaw(), undefined)

  const unsafeHandler = createMinimaxRpcHandler(auth, {
    usageReader: {
      async read() { throw new Error(`upstream body ${secret}`) },
      invalidate() {},
    },
  })
  const unsafe = await unsafeHandler('usage', {}, signal)
  assert.deepEqual(unsafe, {
    ok: false,
    error: { code: 'bad-request', message: 'MiniMax request failed', details: { issues: [] } },
  })
  assert.doesNotMatch(JSON.stringify(unsafe), new RegExp(secret, 'u'))
  const noReader = createMinimaxRpcHandler(auth)
  assert.deepEqual(await noReader('usage', {}, signal), {
    ok: false,
    error: { code: 'bad-request', message: 'MiniMax usage is unavailable', details: { issues: [] } },
  })

  const controller = new AbortController()
  const abortReason = new DOMException('cancelled', 'AbortError')
  controller.abort(abortReason)
  await assert.rejects(() => handler('status', {}, controller.signal), error => error === abortReason)
})

test('MiniMax account sign-in status reports the method without tokens', async () => {
  const backend = memoryCredentials(JSON.stringify({
    type: 'oauth',
    access: 'access-1',
    refresh: 'refresh-1',
    expires: 1796731215319,
    region: 'global',
    origin: 'https://api.minimax.io',
  }))
  const store = new DshMinimaxCredentialStore(backend, 'MINIMAX_CREDENTIAL')
  const logins = []
  const auth = createMinimaxAuthService({
    async logout() {},
    async login(providerId, type, interaction) {
      logins.push({ providerId, type, interaction })
      return { type: 'oauth' }
    },
  }, store)
  const status = await auth.status()
  assert.deepEqual(status, { authenticated: true, provider: MINIMAX_PROVIDER, method: 'oauth', region: 'global' })
  assert.doesNotMatch(JSON.stringify(status), /access-1|refresh-1/u)
  await auth.login({ region: 'global' })
  assert.deepEqual(logins.map(entry => [entry.providerId, entry.type, entry.interaction.region]), [[MINIMAX_PROVIDER, 'oauth', 'global']])
})

test('MiniMax model requests accept an account sign-in header without an API key', async () => {
  const provider = createMinimaxSubscriptionProvider({ oauth: {} })
  const model = provider.getModels().find(entry => entry.id === 'MiniMax-M4')
  const requests = []
  const fetchImpl = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    requests.push({ url, headers })
    return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'offline test' } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }
  const events = []
  for await (const event of provider.streamSimple(model, { messages: [{ role: 'user', content: 'hello', timestamp: 0 }] }, {
    headers: { Authorization: 'Bearer access-1' },
    fetch: fetchImpl,
    maxRetries: 0,
  })) {
    events.push(event)
  }
  assert.equal(events.at(-1).type, 'error')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].headers.get('authorization'), 'Bearer access-1')
  assert.equal(requests[0].headers.get('x-api-key'), null)
})

test('MiniMax token-plan payload derives percentages from counts and honors window statuses', () => {
  const parsed = parseMinimaxTokenPlanUsage(TOKEN_PLAN_PAYLOAD)
  assert.deepEqual(parsed.limits, [
    { window: { duration: 5, unit: 'hour' }, used: 20, limit: 100, remaining: 80, remainingPercent: 80, usedPercent: 20, resetAt: iso(1796731215319) },
    { window: { duration: 7, unit: 'day' }, used: 30, limit: 100, remaining: 70, remainingPercent: 70, usedPercent: 30, resetAt: iso(1797274352477) },
  ])
  const derived = parseMinimaxTokenPlanUsage({
    model_remains: [{
      model_name: 'general',
      current_interval_status: 1,
      current_interval_usage_count: 250,
      current_interval_total_count: 1000,
      end_time: 1796731215319,
      current_weekly_status: 3,
    }],
    base_resp: { status_code: 0 },
  })
  assert.deepEqual(derived.limits.map(row => [row.usedPercent, row.remainingPercent, row.limit]), [[25, 75, 100]])
  assert.deepEqual(parseMinimaxTokenPlanUsage({ model_remains: [{ model_name: 'general', current_interval_status: 3, current_weekly_status: 3 }] }).limits, [])
  assert.deepEqual(parseMinimaxTokenPlanUsage({ model_remains: [{ model_name: 'general', current_interval_status: 1 }] }).limits, [])
  assert.deepEqual(parseMinimaxTokenPlanUsage({ model_remains: [{ model_name: 'other', current_interval_remaining_percent: 50 }] }), { summary: null, limits: [], extraUsage: null })
  assert.deepEqual(parseMinimaxTokenPlanUsage(null), { summary: null, limits: [], extraUsage: null })
  assert.throws(
    () => parseMinimaxTokenPlanUsage({ base_resp: { status_code: 1016, status_msg: 'secret-upstream-body' } }),
    error => error.message === 'MiniMax subscription API key is invalid or expired' && !error.message.includes('secret-upstream-body'),
  )
})

test('MiniMax account sign-in usage reads the token-plan endpoint of the token host', async () => {
  const observed = []
  const fetchImpl = async (url, init) => {
    observed.push({ url, headers: init.headers, redirect: init.redirect })
    return { ok: true, status: 200, async json() { return TOKEN_PLAN_PAYLOAD } }
  }
  const readerFor = resolution => createMinimaxUsageReader({ getAuth: async () => resolution, fetchImpl, now: () => 7 })
  const usage = await readerFor({ auth: { headers: { Authorization: 'Bearer access-1' }, baseUrl: 'https://api.minimaxi.com/anthropic' } }).read()
  assert.equal(usage.fetchedAt, 7)
  assert.equal(observed[0].url, 'https://api.minimaxi.com/v1/token_plan/remains')
  assert.deepEqual(observed[0].headers, { Authorization: 'Bearer access-1', Accept: 'application/json' })
  assert.equal(observed[0].redirect, 'error')
  assert.deepEqual(usage.limits.map(row => [row.window, row.usedPercent, row.remainingPercent]), [
    [{ duration: 5, unit: 'hour' }, 20, 80],
    [{ duration: 7, unit: 'day' }, 30, 70],
  ])
  assert.doesNotMatch(JSON.stringify(usage), /access-1/u)

  await readerFor({ auth: { headers: { authorization: 'Bearer access-2' }, baseUrl: 'https://api.minimax.io/anthropic' } }).read()
  assert.equal(observed[1].url, 'https://api.minimax.io/v1/token_plan/remains')

  // A token never reaches a host outside the allowlist.
  await assert.rejects(
    () => readerFor({ auth: { headers: { Authorization: 'Bearer access-1' }, baseUrl: 'https://evil.example/anthropic' } }).read(),
    /region is not recognized/u,
  )
  await assert.rejects(() => readerFor({ auth: { headers: {} } }).read(), /not connected/u)
  assert.equal(observed.length, 2)
})

test('MiniMax RPC adds sign-in endpoints and cancels a waiting sign-in before a key or logout', async () => {
  const backend = memoryCredentials()
  const store = new DshMinimaxCredentialStore(backend, 'MINIMAX_CREDENTIAL')
  const auth = createMinimaxAuthService(fakeModels(store), store)
  const calls = []
  const login = {
    async start(input) {
      calls.push(['start', input])
      return { id: 'login-1', phase: 'starting' }
    },
    read(id) {
      calls.push(['read', id])
      if (id !== 'login-1') throw new Error('unknown MiniMax login')
      return { id, phase: 'waiting_device' }
    },
    async cancel(id) {
      calls.push(['cancel', id])
      return { id, phase: 'cancelled' }
    },
    async cancelActive() {
      calls.push(['cancelActive'])
    },
  }
  const handler = createMinimaxRpcHandler(auth, { login })
  const signal = new AbortController().signal
  assert.deepEqual(await handler('login/start', { region: 'global' }, signal), { ok: true, value: { id: 'login-1', phase: 'starting' } })
  assert.deepEqual(await handler('login/status', { id: 'login-1' }, signal), { ok: true, value: { id: 'login-1', phase: 'waiting_device' } })
  assert.deepEqual(await handler('login/cancel', { id: 'login-1' }, signal), { ok: true, value: { id: 'login-1', phase: 'cancelled' } })
  assert.deepEqual(await handler('login/status', { id: 'nope' }, signal), {
    ok: false,
    error: { code: 'bad-request', message: 'unknown MiniMax login', details: { issues: [] } },
  })
  // Status and usage never disturb a sign-in.
  assert.equal((await handler('status', {}, signal)).ok, true)
  assert.equal((await handler('api-key/set', { apiKey: 'sk-cp-key', region: 'global' }, signal)).ok, true)
  assert.deepEqual(await handler('logout', {}, signal), { ok: true, value: { authenticated: false, provider: MINIMAX_PROVIDER } })
  assert.deepEqual(calls, [
    ['start', { region: 'global' }],
    ['read', 'login-1'],
    ['cancel', 'login-1'],
    ['read', 'nope'],
    ['cancelActive'],
    ['cancelActive'],
  ])

  const unsafe = createMinimaxRpcHandler(auth, {
    login: {
      async start() {
        throw new Error('upstream body access-1')
      },
      read() {},
      async cancel() {},
      async cancelActive() {},
    },
  })
  const answer = await unsafe('login/start', {}, signal)
  assert.deepEqual(answer, {
    ok: false,
    error: { code: 'bad-request', message: 'MiniMax request failed', details: { issues: [] } },
  })
  assert.doesNotMatch(JSON.stringify(answer), /access-1/u)
})
