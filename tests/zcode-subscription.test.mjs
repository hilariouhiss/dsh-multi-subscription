import assert from 'node:assert/strict'
import test from 'node:test'

import { quotaWindowKey } from '../src/quota-window.js'
import {
  createZcodeAuthService,
  createZcodeRpcHandler,
  createZcodeSubscriptionProvider,
  createZcodeUsageReader,
  DEFAULT_ZCODE_REGION,
  DshZcodeCredentialStore,
  normalizeZcodeCredential,
  parseZcodeUsage,
  withZcodePlanModels,
  ZCODE_CREDENTIAL_NAME,
  ZCODE_DISPLAY_NAME,
  ZCODE_PROVIDER,
  ZCODE_REGIONS,
  ZCODE_REGION_GLOBAL,
  ZCODE_REGION_MAINLAND_CN,
  ZCODE_USAGE_URL,
  zcodeRegionBaseUrl,
  zcodeRegionOf,
  zcodeRegionSite,
  zcodeRegionSiteOfAuth,
} from '../src/zcode-subscription.js'

const iso = ms => new Date(ms).toISOString()

const LEGACY_PAYLOAD = {
  code: 200,
  msg: '操作成功',
  success: true,
  data: {
    level: 'lite',
    limits: [
      { type: 'TOKENS_LIMIT', unit: 3, number: 5, percentage: 1, nextResetTime: 1778753640304 },
      {
        type: 'TIME_LIMIT',
        unit: 5,
        number: 1,
        usage: 100,
        currentValue: 0,
        remaining: 100,
        percentage: 0,
        nextResetTime: 1781345721976,
        usageDetails: [{ modelCode: 'search-prime', usage: 0 }],
      },
    ],
  },
}

const CREDIT_PAYLOAD = {
  code: 200,
  msg: '操作成功',
  success: true,
  data: {
    level: 'pro',
    limits: [
      { type: 'CREDIT_LIMIT', unit: 3, number: 5, usage: 12000, currentValue: 8789, remaining: 3210, percentage: 73, nextResetTime: 1792150266904 },
      { type: 'CREDIT_LIMIT', unit: 6, number: 1, usage: 60000, currentValue: 5000, remaining: 55000, percentage: 8, nextResetTime: 1792755066904 },
    ],
  },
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

test('legacy ZCode quota payload is recognized by type, unit, and number', () => {
  const parsed = parseZcodeUsage(LEGACY_PAYLOAD)
  assert.equal(parsed.summary, null)
  assert.equal(parsed.extraUsage, null)
  assert.deepEqual(parsed.limits, [
    { window: { duration: 5, unit: 'hour' }, used: 1, limit: 100, remaining: 99, remainingPercent: 99, usedPercent: 1, resetAt: iso(1778753640304) },
    { window: { duration: 1, unit: 'month' }, used: 0, limit: 100, remaining: 100, remainingPercent: 100, usedPercent: 0, resetAt: iso(1781345721976) },
  ])
  assert.deepEqual(parsed.limits.map(row => quotaWindowKey(row.window)), ['fiveHour', 'monthly'])
})

test('credit quota rows keep counters, convert used percent, and ignore array order', () => {
  const rows = parseZcodeUsage(CREDIT_PAYLOAD).limits
  assert.deepEqual(rows.map(row => quotaWindowKey(row.window)), ['fiveHour', 'sevenDay'])
  assert.deepEqual(rows[0], {
    window: { duration: 5, unit: 'hour' },
    used: 8789,
    limit: 12000,
    remaining: 3210,
    remainingPercent: 27,
    usedPercent: 73,
    resetAt: iso(1792150266904),
  })
  assert.deepEqual(rows[1], {
    window: { duration: 7, unit: 'day' },
    used: 5000,
    limit: 60000,
    remaining: 55000,
    remainingPercent: 92,
    usedPercent: 8,
    resetAt: iso(1792755066904),
  })
  const reversed = parseZcodeUsage({
    ...CREDIT_PAYLOAD,
    data: { ...CREDIT_PAYLOAD.data, limits: [...CREDIT_PAYLOAD.data.limits].reverse() },
  })
  assert.deepEqual(reversed.limits, rows)
})

test('unknown windows, weekly rows, and missing reset times are handled by their identifiers', () => {
  const parsed = parseZcodeUsage({
    code: 200,
    success: true,
    data: {
      limits: [
        { type: 'TOKENS_LIMIT', unit: 6, number: 1, percentage: 53 },
        { type: 'TOKENS_LIMIT', unit: 3, number: 4, percentage: 90 },
        { type: 'UNKNOWN_LIMIT', unit: 3, number: 5, percentage: 90 },
        { type: 'TIME_LIMIT', unit: 3, number: 5, percentage: 40 },
      ],
    },
  })
  assert.deepEqual(parsed.limits, [{
    window: { duration: 7, unit: 'day' },
    used: 53,
    limit: 100,
    remaining: 47,
    remainingPercent: 47,
    usedPercent: 53,
  }])
  assert.equal('resetAt' in parsed.limits[0], false)
})

test('TIME_LIMIT fills monthly only when no prompt pool row does', () => {
  const timeOnly = parseZcodeUsage({
    code: 200,
    success: true,
    data: {
      limits: [{ type: 'TIME_LIMIT', unit: 5, number: 1, usage: 100, currentValue: 25, remaining: 75, percentage: 25, nextResetTime: 1781345721976 }],
    },
  })
  assert.deepEqual(timeOnly.limits, [{
    window: { duration: 1, unit: 'month' },
    used: 25,
    limit: 100,
    remaining: 75,
    remainingPercent: 75,
    usedPercent: 25,
    resetAt: iso(1781345721976),
  }])

  const both = parseZcodeUsage({
    code: 200,
    success: true,
    data: {
      limits: [
        { type: 'TIME_LIMIT', unit: 5, number: 1, usage: 100, currentValue: 25, remaining: 75, percentage: 25 },
        { type: 'CREDIT_LIMIT', unit: 5, number: 1, usage: 500, currentValue: 100, remaining: 400, percentage: 20 },
      ],
    },
  })
  assert.equal(both.limits.length, 1)
  assert.equal(both.limits[0].used, 100)
  assert.equal(both.limits[0].remainingPercent, 80)

  for (const limits of [
    [{ type: 'TOKENS_LIMIT', unit: 3, number: 5, percentage: 10 }, { type: 'CREDIT_LIMIT', unit: 3, number: 5, percentage: 20 }],
    [{ type: 'CREDIT_LIMIT', unit: 3, number: 5, percentage: 20 }, { type: 'TOKENS_LIMIT', unit: 3, number: 5, percentage: 10 }],
  ]) {
    const parsed = parseZcodeUsage({ code: 200, success: true, data: { limits } })
    assert.equal(parsed.limits.length, 1)
    assert.equal(parsed.limits[0].usedPercent, 20)
  }
})

test('ZCode payload errors map to fixed messages without upstream text', () => {
  assert.throws(
    () => parseZcodeUsage({ code: 500, msg: '当前用户不存在coding plan', success: false }),
    error => error.message === 'ZCode subscription does not include a Coding Plan',
  )
  assert.throws(
    () => parseZcodeUsage({ code: 403, msg: 'secret-key-123', success: false }),
    error => error.message === 'ZCode subscription API key is invalid or expired' && !error.message.includes('secret-key-123'),
  )
  assert.throws(
    () => parseZcodeUsage({ code: 999, msg: 'body secret-key-123', success: false }),
    error => error.message === 'Could not read ZCode subscription usage' && !error.message.includes('secret-key-123'),
  )
  assert.deepEqual(parseZcodeUsage({}), { summary: null, limits: [], extraUsage: null })
  assert.deepEqual(parseZcodeUsage(null), { summary: null, limits: [], extraUsage: null })
})

test('ZCode regions validate and map model and quota hosts', () => {
  assert.equal(zcodeRegionOf(undefined), DEFAULT_ZCODE_REGION)
  assert.equal(zcodeRegionOf('global'), ZCODE_REGION_GLOBAL)
  assert.equal(zcodeRegionOf('mainland-cn'), ZCODE_REGION_MAINLAND_CN)
  assert.throws(() => zcodeRegionOf('mars'), /region is invalid/u)
  assert.deepEqual(zcodeRegionSite('global'), {
    region: 'global',
    apiOrigin: 'https://api.z.ai',
    modelBaseUrl: 'https://api.z.ai/api/coding/paas/v4',
    usageUrl: 'https://api.z.ai/api/monitor/usage/quota/limit',
  })
  assert.equal(zcodeRegionBaseUrl('global', 'https://open.bigmodel.cn/api/coding/paas/v4'), 'https://api.z.ai/api/coding/paas/v4')
  assert.equal(zcodeRegionBaseUrl(undefined, 'https://open.bigmodel.cn/api/coding/paas/v4'), 'https://open.bigmodel.cn/api/coding/paas/v4')
  assert.throws(() => zcodeRegionBaseUrl('global', 'https://evil.example/v4'), /unexpected ZCode base URL/u)
  assert.equal(zcodeRegionSiteOfAuth({ baseUrl: 'https://api.z.ai/api/coding/paas/v4' }).region, 'global')
  assert.equal(zcodeRegionSiteOfAuth(undefined).region, 'mainland-cn')
  assert.throws(() => zcodeRegionSiteOfAuth({ baseUrl: 'https://evil.example' }), /not recognized/u)
  assert.deepEqual(ZCODE_REGIONS, ['mainland-cn', 'global'])
  assert.equal(ZCODE_USAGE_URL, 'https://open.bigmodel.cn/api/monitor/usage/quota/limit')
})

test('ZCode provider keeps its identity, plan catalog, and API-key-only auth', async () => {
  const provider = createZcodeSubscriptionProvider()
  assert.equal(provider.id, ZCODE_PROVIDER)
  assert.equal(provider.name, ZCODE_DISPLAY_NAME)
  assert.equal(provider.baseUrl, 'https://open.bigmodel.cn/api/coding/paas/v4')
  assert.deepEqual(Object.keys(provider.auth), ['apiKey'])
  assert.equal(provider.auth.oauth, undefined)
  const models = provider.getModels()
  assert.equal(new Set(models.map(model => model.id)).size, models.length)
  assert.deepEqual(models.slice(0, 5).map(model => [model.id, model.contextWindow, model.maxTokens]), [
    ['glm-5.4', 1000000, 131072],
    ['glm-5.3', 1000000, 131072],
    ['glm-5.3-flash', 1000000, 131072],
    ['glm-5', 200000, 131072],
    ['glm-4.6', 200000, 131072],
  ])
  assert.ok(models.every(model => model.provider === ZCODE_PROVIDER && model.api === 'openai-completions'))
  assert.ok(models.find(model => model.id === 'glm-5.4').input.includes('image'))

  const resolve = credential => provider.auth.apiKey.resolve({
    ctx: { env: async () => undefined, fileExists: async () => false },
    credential,
    signal: new AbortController().signal,
  })
  const credential = { type: 'api_key', key: 'FAKE_KEY', region: 'global', organization: 'org', project: 'proj', planType: 1 }
  const global = await resolve(credential)
  assert.deepEqual(global.auth, { apiKey: 'FAKE_KEY', baseUrl: 'https://api.z.ai/api/coding/paas/v4' })
  assert.deepEqual(global.credential, credential)
  const legacy = await resolve({ type: 'api_key', key: 'FAKE_KEY' })
  assert.deepEqual(legacy.auth, { apiKey: 'FAKE_KEY', baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4' })
  assert.equal(await resolve(undefined), undefined)
  assert.equal(provider.auth.apiKey.name, 'Z.AI Coding CN API key')
  assert.equal(typeof provider.auth.apiKey.login, 'function')
})

test('missing ZCode plan models are synthesized from a compatible catalog entry', () => {
  const template = {
    id: 'glm-5.3',
    name: 'Upstream GLM-5.3',
    api: 'openai-completions',
    provider: 'zai-coding-cn',
    baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
    contextWindow: 1000000,
    maxTokens: 131072,
    input: ['text'],
    cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
    compat: { thinkingFormat: 'zai' },
    thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: 'max' },
    type: 'chat',
  }
  const vision = { ...template, id: 'glm-4.6v', name: 'GLM-4.6V', contextWindow: 128000, maxTokens: 32768 }
  const patched = withZcodePlanModels([vision, template])
  assert.deepEqual(patched.map(model => model.id), ['glm-5.4', 'glm-5.3', 'glm-5.3-flash', 'glm-5', 'glm-4.6', 'glm-4.6v'])
  const glm54 = patched.find(model => model.id === 'glm-5.4')
  assert.deepEqual(glm54.input, ['text', 'image'])
  assert.equal(glm54.contextWindow, 1000000)
  assert.equal(glm54.maxTokens, 131072)
  assert.equal(glm54.api, 'openai-completions')
  assert.equal(glm54.baseUrl, template.baseUrl)
  assert.deepEqual(glm54.cost, template.cost)
  assert.deepEqual(glm54.compat, template.compat)
  const legacy = patched.find(model => model.id === 'glm-4.6')
  assert.equal(legacy.contextWindow, 200000)
  assert.equal(legacy.maxTokens, 131072)
  assert.deepEqual(legacy.input, ['text'])
  assert.equal(patched.find(model => model.id === 'glm-5.3').api, 'openai-completions')
  assert.deepEqual(withZcodePlanModels([]), [])
})

test('ZCode credentials trim optional metadata, drop empty values, and validate the key', async () => {
  const backend = memoryCredentials()
  const store = new DshZcodeCredentialStore(backend, 'ZCODE_CREDENTIAL')
  const auth = createZcodeAuthService(fakeModels(store), store)
  assert.deepEqual(await auth.status(), { authenticated: false, provider: ZCODE_PROVIDER })
  for (const apiKey of ['', '   ', 'key with space', 'key\nnewline', 'clé', undefined]) {
    await assert.rejects(() => auth.setApiKey(apiKey), /API key is invalid/u)
  }
  assert.equal(backend.readRaw(), undefined)
  await assert.rejects(() => auth.setApiKey('key', { region: 'mars' }), /region is invalid/u)
  await assert.rejects(() => auth.setApiKey('key', { organization: 1 }), /organization is invalid/u)
  await assert.rejects(() => auth.setApiKey('key', { project: 1 }), /project is invalid/u)
  for (const planType of [0, 3, '2', true]) {
    await assert.rejects(() => auth.setApiKey('key', { planType }), /plan type is invalid/u)
  }
  assert.equal(backend.readRaw(), undefined)

  const status = await auth.setApiKey('  zcode-key  ', { region: 'global', organization: '  org  ', project: '  proj  ', planType: 1 })
  assert.deepEqual(status, {
    authenticated: true,
    provider: ZCODE_PROVIDER,
    method: 'api_key',
    region: 'global',
    organization: 'org',
    project: 'proj',
    planType: 1,
  })
  assert.deepEqual(JSON.parse(backend.readRaw()), {
    type: 'api_key',
    key: 'zcode-key',
    region: 'global',
    organization: 'org',
    project: 'proj',
    planType: 1,
  })
  assert.doesNotMatch(JSON.stringify(status), /zcode-key/u)
  assert.deepEqual(await store.list(), [{ providerId: ZCODE_PROVIDER, type: 'api_key' }])

  const minimal = await auth.setApiKey('second-key', { organization: '   ', project: '' })
  assert.deepEqual(minimal, { authenticated: true, provider: ZCODE_PROVIDER, method: 'api_key', region: 'mainland-cn' })
  assert.deepEqual(JSON.parse(backend.readRaw()), { type: 'api_key', key: 'second-key', region: 'mainland-cn' })

  assert.deepEqual(await auth.logout(), { authenticated: false, provider: ZCODE_PROVIDER })
  assert.equal(backend.readRaw(), undefined)
  assert.equal(ZCODE_CREDENTIAL_NAME, 'ZCODE_SUBSCRIPTION_CREDENTIAL')
})

test('ZCode stored credentials are validated on read', async () => {
  for (const [raw, pattern] of [
    ['not json zcode-secret-key', /malformed credential JSON/u],
    [JSON.stringify({ type: 'oauth', key: 'ok-key' }), /unsupported credential type/u],
    [JSON.stringify({ type: 'api_key', key: 'bad key' }), /malformed API key/u],
    [JSON.stringify({ type: 'api_key', key: 'ok-key', region: 'mars' }), /unknown ZCode region/u],
    [JSON.stringify({ type: 'api_key', key: 'ok-key', planType: 3 }), /invalid plan type/u],
    [JSON.stringify({ type: 'api_key', key: 'ok-key', organization: 4 }), /malformed organization/u],
  ]) {
    const store = new DshZcodeCredentialStore(memoryCredentials(raw), 'ZCODE_CREDENTIAL')
    await assert.rejects(
      () => store.read(ZCODE_PROVIDER),
      error => pattern.test(error.message) && !error.message.includes('zcode-secret-key'),
    )
  }
  const store = new DshZcodeCredentialStore(memoryCredentials(), 'ZCODE_CREDENTIAL')
  await assert.rejects(() => store.read('kimi-subscription'), /does not own provider/u)
  assert.deepEqual(await store.list(), [])
  assert.equal(normalizeZcodeCredential(undefined), undefined)
})

test('ZCode usage requests use the raw key, region hosts, and context headers', async () => {
  const observed = []
  const fetchImpl = async (url, init) => {
    observed.push({ url, headers: init.headers, redirect: init.redirect, signal: init.signal })
    return { ok: true, status: 200, async json() { return LEGACY_PAYLOAD } }
  }
  const readerFor = resolution => createZcodeUsageReader({ getAuth: async () => resolution, fetchImpl, now: () => 1234 })
  const mainland = await readerFor({
    auth: { apiKey: 'raw-zcode-key', baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4' },
    credential: { type: 'api_key', key: 'raw-zcode-key', region: 'mainland-cn', organization: 'org-1', project: 'project-1', planType: 1 },
  }).read()
  assert.equal(mainland.fetchedAt, 1234)
  assert.equal(observed[0].url, 'https://open.bigmodel.cn/api/monitor/usage/quota/limit?type=1')
  assert.deepEqual(observed[0].headers, {
    authorization: 'raw-zcode-key',
    accept: 'application/json',
    'bigmodel-organization': 'org-1',
    'bigmodel-project': 'project-1',
  })
  assert.equal(observed[0].redirect, 'error')
  assert.ok(observed[0].signal instanceof AbortSignal)

  await readerFor({
    auth: { apiKey: 'raw-zcode-key', baseUrl: 'https://api.z.ai/api/coding/paas/v4' },
    credential: { type: 'api_key', key: 'raw-zcode-key', region: 'global', organization: 'org-2', project: 'project-2' },
  }).read()
  assert.equal(observed[1].url, 'https://api.z.ai/api/monitor/usage/quota/limit?type=2')
  assert.deepEqual(observed[1].headers, {
    authorization: 'raw-zcode-key',
    accept: 'application/json',
    'bigmodel-organization': 'org-2',
    'bigmodel-project': 'project-2',
  })

  await readerFor({
    auth: { apiKey: 'raw-zcode-key', baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4' },
    credential: { type: 'api_key', key: 'raw-zcode-key' },
  }).read()
  assert.equal(observed[2].url, 'https://open.bigmodel.cn/api/monitor/usage/quota/limit')
  assert.deepEqual(observed[2].headers, { authorization: 'raw-zcode-key', accept: 'application/json' })

  await readerFor({
    auth: { apiKey: 'raw-zcode-key', baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4' },
    credential: { type: 'api_key', key: 'raw-zcode-key', organization: 'org-only' },
  }).read()
  assert.equal(observed[3].url, 'https://open.bigmodel.cn/api/monitor/usage/quota/limit')
  assert.deepEqual(observed[3].headers, { authorization: 'raw-zcode-key', accept: 'application/json' })

  const before = observed.length
  await assert.rejects(
    () => readerFor({ auth: { apiKey: 'raw-zcode-key', baseUrl: 'https://evil.example/v4' } }).read(),
    /region is not recognized/u,
  )
  assert.equal(observed.length, before)
  const notConnected = createZcodeUsageReader({ getAuth: async () => undefined, fetchImpl })
  await assert.rejects(() => notConnected.read(), { message: 'ZCode subscription is not connected' })
})

test('ZCode usage reader caches, shares, times out, and keeps caller cancellation local', async () => {
  let calls = 0
  let clock = 1000
  const reader = createZcodeUsageReader({
    getAuth: async () => ({ auth: { apiKey: 'raw-zcode-key' } }),
    now: () => clock,
    fetchImpl: async () => {
      calls += 1
      return { ok: true, status: 200, async json() { return LEGACY_PAYLOAD } }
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
  const shared = createZcodeUsageReader({
    getAuth: async () => ({ auth: { apiKey: 'raw-zcode-key' } }),
    fetchImpl: async () => {
      sharedCalls += 1
      markSharedStarted()
      await gate
      return { ok: true, status: 200, async json() { return LEGACY_PAYLOAD } }
    },
  })
  const a = shared.read()
  const b = shared.read()
  await sharedStarted
  assert.equal(sharedCalls, 1)
  release()
  const [one, two] = await Promise.all([a, b])
  assert.equal(sharedCalls, 1)
  assert.equal(one.limits[0].remainingPercent, 99)
  assert.deepEqual(two, one)

  let timeoutCalls = 0
  const timed = createZcodeUsageReader({
    getAuth: async () => ({ auth: { apiKey: 'raw-zcode-key' } }),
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
  const cancellable = createZcodeUsageReader({
    getAuth: async () => ({ auth: { apiKey: 'raw-zcode-key' } }),
    fetchImpl: async (_url, init) => {
      requests += 1
      sharedSignal = init.signal
      markStarted()
      await released
      init.signal.throwIfAborted()
      return { ok: true, status: 200, async json() { return LEGACY_PAYLOAD } }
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

test('ZCode usage failures are fixed messages without keys or response bodies', async () => {
  const secret = 'sk-zcode-secret-never-echo'
  const readerWith = fetchImpl => createZcodeUsageReader({
    getAuth: async () => ({ auth: { apiKey: secret } }),
    fetchImpl,
  })
  const unauthorized = readerWith(async () => ({ ok: false, status: 401, async json() { return { msg: `bad key ${secret}` } } }))
  await assert.rejects(
    () => unauthorized.read(),
    error => error.message === 'ZCode subscription API key is invalid or expired' && !error.message.includes(secret),
  )
  const forbidden = readerWith(async () => ({ ok: false, status: 403 }))
  await assert.rejects(
    () => forbidden.read(),
    error => error.message === 'ZCode subscription API key is invalid or expired',
  )
  const failed = readerWith(async () => ({ ok: false, status: 500, async json() { return { msg: `upstream body ${secret}` } } }))
  await assert.rejects(
    () => failed.read(),
    error => error.message === 'Could not read ZCode subscription usage' && !error.message.includes(secret),
  )
  const html = readerWith(async () => ({ ok: true, status: 200, async json() { throw new SyntaxError(`Unexpected token < in ${secret}`) } }))
  await assert.rejects(
    () => html.read(),
    error => error.message === 'Could not read ZCode subscription usage' && !error.message.includes(secret),
  )
  const network = readerWith(async () => { throw new Error(`socket hangup ${secret}`) })
  await assert.rejects(
    () => network.read(),
    error => error.message === 'Could not read ZCode subscription usage' && !error.message.includes(secret),
  )
  const noPlan = readerWith(async () => ({
    ok: true,
    status: 200,
    async json() { return { code: 500, msg: `当前用户不存在coding plan ${secret}`, success: false } },
  }))
  await assert.rejects(
    () => noPlan.read(),
    error => error.message === 'ZCode subscription does not include a Coding Plan' && !error.message.includes(secret),
  )
})

test('ZCode RPC envelope maps endpoints without exposing keys or upstream bodies', async () => {
  const backend = memoryCredentials()
  const store = new DshZcodeCredentialStore(backend, 'ZCODE_CREDENTIAL')
  const auth = createZcodeAuthService(fakeModels(store), store)
  const usageReader = {
    invalidated: 0,
    async read({ force = false } = {}) {
      return { summary: null, limits: [], extraUsage: null, fetchedAt: 1, force }
    },
    invalidate() { this.invalidated += 1 },
  }
  const handler = createZcodeRpcHandler(auth, { usageReader })
  const signal = new AbortController().signal
  assert.deepEqual(await handler('status', {}, signal), {
    ok: true,
    value: { authenticated: false, provider: ZCODE_PROVIDER },
  })
  const secret = 'sk-zcode-rpc-secret'
  const rejected = await handler('api-key/set', { apiKey: `bad key ${secret}` }, signal)
  assert.deepEqual(rejected, {
    ok: false,
    error: { code: 'bad-request', message: 'ZCode subscription API key is invalid', details: { issues: [] } },
  })
  assert.doesNotMatch(JSON.stringify(rejected), new RegExp(secret, 'u'))
  assert.equal(usageReader.invalidated, 0)
  const saved = await handler('api-key/set', {
    apiKey: secret,
    region: 'global',
    organization: 'org',
    project: 'proj',
    planType: 2,
  }, signal)
  assert.deepEqual(saved, {
    ok: true,
    value: {
      authenticated: true,
      provider: ZCODE_PROVIDER,
      method: 'api_key',
      region: 'global',
      organization: 'org',
      project: 'proj',
      planType: 2,
    },
  })
  assert.equal(usageReader.invalidated, 1)
  assert.doesNotMatch(JSON.stringify(saved), new RegExp(secret, 'u'))
  const usage = await handler('usage', { force: true }, signal)
  assert.equal(usage.ok, true)
  assert.equal(usage.value.force, true)
  assert.equal(usage.value.fetchedAt, 1)
  const unknown = await handler('bogus', {}, signal)
  assert.deepEqual(unknown, {
    ok: false,
    error: { code: 'bad-request', message: 'unknown ZCode auth endpoint: bogus', details: { issues: [] } },
  })
  assert.deepEqual(await handler('logout', {}, signal), {
    ok: true,
    value: { authenticated: false, provider: ZCODE_PROVIDER },
  })
  assert.equal(usageReader.invalidated, 2)
  assert.equal(backend.readRaw(), undefined)

  const unsafeHandler = createZcodeRpcHandler(auth, {
    usageReader: {
      async read() { throw new Error(`upstream body ${secret}`) },
      invalidate() {},
    },
  })
  const unsafe = await unsafeHandler('usage', {}, signal)
  assert.deepEqual(unsafe, {
    ok: false,
    error: { code: 'bad-request', message: 'ZCode request failed', details: { issues: [] } },
  })
  assert.doesNotMatch(JSON.stringify(unsafe), new RegExp(secret, 'u'))
  const noReader = createZcodeRpcHandler(auth)
  assert.deepEqual(await noReader('usage', {}, signal), {
    ok: false,
    error: { code: 'bad-request', message: 'ZCode usage is unavailable', details: { issues: [] } },
  })

  const controller = new AbortController()
  const abortReason = new DOMException('cancelled', 'AbortError')
  controller.abort(abortReason)
  await assert.rejects(() => handler('status', {}, controller.signal), error => error === abortReason)
})
