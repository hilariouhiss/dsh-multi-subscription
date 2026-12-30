import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { Context } from '@deepseek-ai/cordis'
import { LocalAttachmentStore } from '@deepseek-ai/dsh-attachment-local'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { LlmRuntime } from '@deepseek-ai/dsh-llm'

import {
  apply,
  DEEPSEEK_API_CHANNEL,
  DEEPSEEK_API_CREDENTIAL_NAME,
  DISPLAY_NAME,
  MINIMAX_CHANNEL,
  MINIMAX_DISPLAY_NAME,
  MINIMAX_PROVIDER,
  PROVIDER,
  ZCODE_CHANNEL,
  ZCODE_DISPLAY_NAME,
  ZCODE_PROVIDER,
} from '../src/index.js'
import { apiKeyOf, kimiModelUrl, systemPromptsOf, thinkingFieldsOf, toolsOf } from './support/kimi-protocol.mjs'

// Thinking fields a request body sent, by name; empty when it sent none.
const sentThinking = body => Object.entries(thinkingFieldsOf(body)).filter(([, value]) => value !== undefined)

// Keep the search-composition editor away from the developer's real profile:
// profile detection scans $DSH_HOME/profiles, so point it at an empty sandbox.
const testHome = mkdtempSync(join(tmpdir(), 'dsh-kimi-test-'))
process.env.DSH_HOME = testHome
test.after(() => rmSync(testHome, { recursive: true, force: true }))

function fakeContext(attachments = {}) {
  const registered = []
  const handled = []
  const searchProviders = []
  const credentialsByRef = new Map()
  let credential
  let latest
  const ctx = {
    credentials: {
      async resolve(ref) {
        const value = ref === undefined
          ? latest
          : credentialsByRef.has(ref) ? credentialsByRef.get(ref) : credential
        return value === undefined ? undefined : { value }
      },
      async set(ref, value) {
        if (ref === undefined) credential = value
        else credentialsByRef.set(ref, value)
        latest = value
      },
      async unset(ref) {
        if (ref === undefined) credential = undefined
        else credentialsByRef.delete(ref)
        latest = undefined
      },
    },
    llm: {
      registerAdapter(providers, adapter) {
        registered.push({ providers, adapter })
        return () => {}
      },
    },
    connection: {
      rpc: {
        handle(channel, handler, options) {
          handled.push({ channel, handler, options })
          return () => {}
        },
      },
    },
    web: {
      registerSearchProvider(provider) {
        searchProviders.push(provider)
        return () => {}
      },
      searchProviders: new Map(),
    },
    settings: {
      writable: true,
      register() {
        let value = { searchProvider: 'default' }
        return {
          get: () => value,
          update: async patch => { value = { ...value, ...patch } },
          watch: () => () => {},
        }
      },
    },
    loader: { entries: () => [] },
    attachments,
    get(name) { return name === 'attachments' ? attachments : undefined },
    effect(register) { return register() },
    // The account channel waits for the web server; this host already has one.
    inject(_services, callback) { return callback(ctx) },
  }
  return { ctx, registered, handled, searchProviders }
}

test('plugin registers an isolated Kimi subscription group and loopback auth RPC', async () => {
  const host = fakeContext()
  apply(host.ctx)
  assert.deepEqual(host.registered.map(item => item.providers), [[PROVIDER], [ZCODE_PROVIDER], [MINIMAX_PROVIDER]])
  const adapter = host.registered[0].adapter
  assert.deepEqual(adapter.providerInfo(PROVIDER), { id: PROVIDER, name: DISPLAY_NAME })
  const retryPolicy = adapter.providerRetryPolicy(PROVIDER)
  assert.equal(retryPolicy.mode, 'normal')
  assert.equal(retryPolicy.maxRetries, 5)
  assert.ok(retryPolicy.retryableCodes.includes('AUTH'))

  assert.equal(host.handled.length, 4)
  assert.deepEqual(host.handled.map(item => item.channel), ['/kimi-subscription', ZCODE_CHANNEL, MINIMAX_CHANNEL, DEEPSEEK_API_CHANNEL])
  for (const item of host.handled) assert.deepEqual(item.options, { authority: 'loopback' })
  const status = await host.handled[0].handler('status', {}, new AbortController().signal)
  assert.deepEqual(status, {
    ok: true,
    value: { authenticated: false, provider: PROVIDER },
  })
  const zcodeStatus = await host.handled[1].handler('status', {}, new AbortController().signal)
  assert.deepEqual(zcodeStatus, {
    ok: true,
    value: { authenticated: false, provider: ZCODE_PROVIDER },
  })
  const minimaxStatus = await host.handled[2].handler('status', {}, new AbortController().signal)
  assert.deepEqual(minimaxStatus, {
    ok: true,
    value: { authenticated: false, provider: MINIMAX_PROVIDER },
  })

  assert.deepEqual(host.searchProviders.map(provider => provider.id), [
    'kimi-subscription',
    'kimi-subscription-auto',
  ])
  const preference = await host.handled[0].handler('preferences/status', {}, new AbortController().signal)
  assert.deepEqual(preference, { ok: true, value: { searchProvider: 'default', writable: true, codexDetected: false } })
  const updated = await host.handled[0].handler('preferences/update', { searchProvider: 'auto' }, new AbortController().signal)
  assert.deepEqual(updated, { ok: true, value: { searchProvider: 'auto', writable: true, codexDetected: false } })
  const invalid = await host.handled[0].handler('preferences/update', { searchProvider: 'bogus' }, new AbortController().signal)
  assert.equal(invalid.ok, false)
})

// rpc.handle registers the route on Connection's own context, which the
// official row gives no webServer. The plugin hands Connection its own web
// context instead, so the route resolves the server the plugin waited for.
test('the account channels are registered with the plugin’s own web context as their owner', () => {
  const host = fakeContext()
  const registrations = []
  host.ctx.connection.register = (owner, channel, handler, options) => {
    registrations.push({ owner, channel, handler, options })
    return () => {}
  }
  apply(host.ctx)
  assert.equal(host.handled.length, 0)
  assert.deepEqual(registrations.map(item => item.channel), ['/kimi-subscription', ZCODE_CHANNEL, MINIMAX_CHANNEL, DEEPSEEK_API_CHANNEL])
  for (const registration of registrations) {
    assert.equal(registration.owner, host.ctx)
    assert.equal(typeof registration.handler, 'function')
    assert.deepEqual(registration.options, { authority: 'loopback' })
  }
})

test('plugin activates on DSH 0.1.7 settings, which has no register method', async () => {
  const host = fakeContext()
  let stored = 'default'
  const configured = []
  host.ctx.settings = {
    writable: true,
    configure(presentation, owner) { configured.push({ presentation, owner }) },
    async update(ns, patch) {
      assert.equal(ns, 'kimi-subscription')
      stored = patch.searchProvider
    },
  }
  host.ctx.fiber = { entry: { options: { id: 'kimi-subscription' } } }
  apply(host.ctx, { searchProvider: { get: () => stored } })
  const status = await host.handled[0].handler('status', {}, new AbortController().signal)
  assert.deepEqual(status, { ok: true, value: { authenticated: false, provider: PROVIDER } })
  assert.deepEqual(configured, [{ presentation: { auto: false }, owner: host.ctx.fiber }])
  const preference = await host.handled[0].handler('preferences/status', {}, new AbortController().signal)
  assert.equal(preference.value.searchProvider, 'default')
  const updated = await host.handled[0].handler('preferences/update', { searchProvider: 'kimi' }, new AbortController().signal)
  assert.equal(updated.value.searchProvider, 'kimi')
  assert.equal(stored, 'kimi')
})

const TEST_API_KEY = JSON.stringify({ type: 'api_key', key: 'FAKE_SUBSCRIPTION_KEY_FOR_TESTS' })

// DSH 0.2.1 asks resolveApiKey before listing and shows nothing for
// MISSING_CREDENTIAL; 0.2.0 lists the catalog without asking. Neither fails.
test('an unconnected subscription never fails the model listing', async () => {
  const host = fakeContext()
  apply(host.ctx)
  const models = await host.registered[0].adapter.listModels(PROVIDER)
  assert.ok(models.every(model => model.provider === PROVIDER))
})

test('a connected subscription lists only Kimi models', async () => {
  const host = fakeContext()
  await host.ctx.credentials.set(undefined, TEST_API_KEY)
  apply(host.ctx)
  const models = await host.registered[0].adapter.listModels(PROVIDER)
  assert.ok(models.length > 0)
  assert.ok(models.every(model => model.provider === PROVIDER))
})

// Listing succeeds even when model resolution is incompatible with the host.
// Exercise the same resolution step used by DSH's browser model catalog, plus
// call preparation, without opening a stream or reading any credentials. Since
// DSH 0.2.1 the listing itself checks for a credential, so list while connected.
test('every advertised Kimi model resolves and prepares on the real host adapter', async () => {
  const host = fakeContext()
  await host.ctx.credentials.set(undefined, TEST_API_KEY)
  apply(host.ctx)
  const adapter = host.registered[0].adapter
  const models = await adapter.listModels(PROVIDER)
  assert.ok(models.length > 0)
  host.ctx.credentials.resolve = async () => assert.fail('model metadata must not read credentials')
  for (const model of models) {
    const resolved = await adapter.resolveModel(PROVIDER, model.id)
    assert.equal(resolved.provider, PROVIDER)
    assert.equal(resolved.id, model.id)
    assert.equal(resolved.name, model.name)
    assert.ok(resolved.context.contextWindow > 0)
    const prepared = await adapter.prepareCall(PROVIDER, model.id)
    assert.deepEqual(prepared.model, resolved)
    assert.equal(typeof prepared.stream, 'function')
  }
})

// The adapter hands pi-ai the system prompt and tools beside the messages. If
// the plugin's pi-ai and the adapter's disagree on that context shape, pi-ai
// drops both without an error, and Kimi then answers every turn without tools.
// A desktop install shadowed by a stale local copy ran exactly that pairing.
test('a Kimi request through the host adapter carries the system prompt and tools', async () => {
  const host = fakeContext()
  await host.ctx.credentials.set(undefined, TEST_API_KEY)
  apply(host.ctx)
  const adapter = host.registered[0].adapter
  const tool = {
    name: 'bash',
    description: 'Run a shell command.',
    parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
  }
  const requests = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(init.body) })
    return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'offline test' } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }
  try {
    const stream = adapter.stream({
      provider: PROVIDER,
      model: 'k3.1-pro',
      system: 'Answer as the offline test agent.',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Is the repository up to date?' }] }],
      tools: [tool],
    })
    // The canned 400 ends the stream; only the request that left matters here.
    await (async () => { for await (const _ of stream); })().catch(() => {})
  } finally {
    globalThis.fetch = realFetch
  }
  assert.equal(requests.length, 1)
  const { url, body } = requests[0]
  assert.ok(url.startsWith(kimiModelUrl()), url)
  assert.equal(body.model, 'k3.1-pro')
  assert.deepEqual(systemPromptsOf(body), ['Answer as the offline test agent.'])
  assert.deepEqual(toolsOf(body), [[tool.name, tool.description, tool.parameters]])
})

// Kimi rejects requests that turn thinking off on these models. With no
// effort chosen, Kimi applies the model default (high).
test('the host adapter offers K3.2 Flash and K3.1 Pro with low, high, and max effort only', async () => {
  const host = fakeContext()
  await host.ctx.credentials.set(undefined, TEST_API_KEY)
  apply(host.ctx)
  const adapter = host.registered[0].adapter
  const models = await adapter.listModels(PROVIDER)
  const expected = [
    ['k3.2-flash', 'Kimi K3.2 Flash'],
    ['k3.1-pro', 'Kimi K3.1 Pro'],
    ['k3.1-pro-highspeed', 'Kimi K3.1 Pro Highspeed'],
  ]
  assert.deepEqual(models.slice(0, expected.length).map(model => [model.id, model.name]), expected)
  for (const [id] of expected) {
    const resolved = await adapter.resolveModel(PROVIDER, id)
    assert.equal(resolved.context.contextWindow, 1048576)
    assert.deepEqual(resolved.reasoning.efforts.map(effort => effort.id), ['low', 'high', 'max'])
    assert.equal(resolved.reasoning.defaultEffort, undefined)
  }
})

// DSH resolves every listed model through LlmRuntime before the model picker
// shows the group, and one model it rejects hides every Kimi model. Run the
// catalog through that validator instead of restating its rules here.
test('DSH validates the metadata of every Kimi subscription model', async t => {
  const root = new Context()
  t.after(() => root.fiber.dispose())
  await root.plugin(LlmRuntime)
  const llm = root.get('llm')
  const host = fakeContext()
  await host.ctx.credentials.set(undefined, TEST_API_KEY)
  apply(host.ctx)
  llm.registerAdapter([PROVIDER], host.registered[0].adapter)
  const resolved = []
  for (const { id } of await llm.listModels(PROVIDER)) resolved.push(await llm.resolveModelInfo(PROVIDER, id))
  assert.deepEqual(resolved.map(model => [model.id, model.reasoning?.efforts.map(effort => effort.id)]), [
    ['k3.2-flash', ['low', 'high', 'max']],
    ['k3.1-pro', ['low', 'high', 'max']],
    ['k3.1-pro-highspeed', ['low', 'high', 'max']],
    ['k3', ['low', 'high', 'max']],
    ['k3-256k', ['low', 'high', 'max']],
    ['kimi-for-coding', ['low', 'high', 'max']],
    ['kimi-for-coding-highspeed', undefined],
  ])
})

// K2.7 Code Highspeed always thinks and takes no effort level, and Kimi serves
// a request that disables thinking with K2.8 Preview instead. The picker then
// shows no Effort row for it, and the request leaves thinking to Kimi.
test('the host adapter offers K2.7 Code Highspeed with the default effort only', async () => {
  const host = fakeContext()
  await host.ctx.credentials.set(undefined, TEST_API_KEY)
  apply(host.ctx)
  const adapter = host.registered[0].adapter
  const resolved = await adapter.resolveModel(PROVIDER, 'kimi-for-coding-highspeed')
  assert.equal(resolved.name, 'Kimi K2.7 Code Highspeed')
  assert.equal(resolved.context.contextWindow, 262144)
  assert.equal(resolved.reasoning, undefined)

  const requests = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(init.body) })
    return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'offline test' } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }
  const messages = [{ role: 'user', content: [{ type: 'text', text: 'Is the repository up to date?' }] }]
  try {
    const stream = adapter.stream({ provider: PROVIDER, model: 'kimi-for-coding-highspeed', messages })
    await (async () => { for await (const _ of stream); })().catch(() => {})
    // A conversation that picked a level for this model before is refused
    // before any request leaves, so it cannot be served by another model.
    await assert.rejects(
      async () => { for await (const _ of adapter.stream({ provider: PROVIDER, model: 'kimi-for-coding-highspeed', messages, reasoningEffort: 'high' })); },
      error => error.code === 'UNSUPPORTED_REASONING_EFFORT',
    )
  } finally {
    globalThis.fetch = realFetch
  }
  assert.equal(requests.length, 1)
  const { url, body } = requests[0]
  assert.ok(url.startsWith(kimiModelUrl()), url)
  assert.equal(body.model, 'kimi-for-coding-highspeed')
  assert.deepEqual(sentThinking(body), [])
})

// Kimi answers an overloaded engine with HTTP 429. The host must read that as
// a rate limit it retries, not as an exhausted quota, which it reports at once.
test('Kimi\'s overloaded engine reaches the host as a retryable rate limit', async () => {
  const host = fakeContext()
  await host.ctx.credentials.set(undefined, TEST_API_KEY)
  apply(host.ctx)
  const adapter = host.registered[0].adapter
  let requests = 0
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => {
    requests++
    return new Response(JSON.stringify({ error: { type: 'rate_limit_error', message: 'The engine is currently overloaded, please try again later' } }), {
      status: 429,
      headers: { 'content-type': 'application/json' },
    })
  }
  const chunks = []
  try {
    const messages = [{ role: 'user', content: [{ type: 'text', text: 'Is the repository up to date?' }] }]
    for await (const chunk of adapter.stream({ provider: PROVIDER, model: 'kimi-for-coding', messages })) chunks.push(chunk)
  } finally {
    globalThis.fetch = realFetch
  }
  // One request per attempt: the retries belong to the host, under this policy.
  assert.equal(requests, 1)
  const finish = chunks.at(-1)
  assert.equal(finish.type, 'finish')
  assert.equal(finish.reason.kind, 'error')
  assert.equal(finish.reason.failure.code, 'RATE_LIMIT')
  assert.match(finish.reason.failure.message, /engine is currently overloaded/u)
  const policy = adapter.providerRetryPolicy(PROVIDER)
  assert.ok(policy.retryableCodes.includes('RATE_LIMIT'))
  assert.equal(policy.maxRetries, 5)
})

/** One request header, whatever shape the caller passed the headers in. */
function headerOf(init, name) {
  const headers = init?.headers
  if (headers === undefined) return undefined
  if (headers instanceof Headers) return headers.get(name) ?? undefined
  const entries = Array.isArray(headers) ? headers : Object.entries(headers)
  return entries.find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1]
}

/** Answer every Kimi endpoint offline and record where each request went. */
function recordKimiRequests() {
  const requests = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input)
    requests.push({ url, init, authorization: headerOf(init, 'authorization') })
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (url.endsWith('/api/oauth/token')) return reply({ access_token: 'fresh-access', refresh_token: 'fresh-refresh', expires_in: 900 })
    if (url.endsWith('/v1/usages')) return reply({ usage: { used: '1', limit: '10' } })
    if (url.endsWith('/v1/search')) return reply({ search_results: [{ url: 'https://example.com/a', title: 'A' }] })
    return reply({ type: 'error', error: { type: 'invalid_request_error', message: 'offline test' } }, 400)
  }
  return { requests, restore: () => { globalThis.fetch = realFetch } }
}

const drain = async stream => { for await (const _ of stream); }
const question = [{ role: 'user', content: [{ type: 'text', text: 'Is the repository up to date?' }] }]

test('the adapter supplies the host image limits for a screenshot', () => {
  const host = fakeContext()
  apply(host.ctx)
  const { adapter } = host.registered[0]
  const screenshot = { width: 726, height: 1286, mediaType: 'image/png', bytes: 1024 * 1024 }
  const target = adapter.imageRequestTarget(PROVIDER, 'k3.1-pro', screenshot)
  // 0.2.3 and later reserve 1/20 of the 20 MiB request budget including base64 overhead.
  const limits = ['dsh-0.2.3', 'dsh-0.3.0', 'dsh-0.3.0-rc.5', 'dsh-0.4.0'].includes(process.env.DSH_KIMI_TEST_HOST)
    ? { maxImageBytes: 768 * 1024, imageTargetBytes: 768 * 1024 }
    : { maxBytes: 1024 * 1024 }
  assert.deepEqual(target, { width: 726, height: 1286, ...limits })
  if (process.env.DSH_KIMI_TEST_HOST === 'dsh-0.4.0') {
    // The 0.4 adapter also honors the Kimi catalog's 2000-pixel edge limit,
    // even when a tall screenshot fits the total pixel budget.
    const tall = { ...screenshot, width: 800, height: 4000 }
    assert.deepEqual(adapter.imageRequestTarget(PROVIDER, 'k3.2-flash', tall), { width: 400, height: 2000, ...limits })
  }
})

async function imageHost(t) {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const attachments = new LocalAttachmentStore(ctx, { dshHome: testHome })
  const data = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  const attachment = await attachments.saveImage({ data, mediaType: 'image/png' })
  const host = fakeContext(attachments)
  await host.ctx.credentials.set(undefined, TEST_API_KEY)
  apply(host.ctx)
  const recorder = recordKimiRequests()
  t.after(recorder.restore)
  return { adapter: host.registered[0].adapter, attachments, attachment, requests: recorder.requests }
}

test('K3.2 Flash accepts an image and rejects Off before sending a request', async t => {
  const { adapter, attachment, requests } = await imageHost(t)
  const call = {
    provider: PROVIDER,
    model: 'k3.2-flash',
    messages: [{ role: 'user', content: [{ type: 'image', attachment }] }],
  }
  await assert.rejects(drain(adapter.stream({ ...call, reasoningEffort: 'off' })), { code: 'UNSUPPORTED_REASONING_EFFORT' })
  assert.equal(requests.length, 0)
  await drain(adapter.stream(call))
  assert.equal(requests.length, 1)
  const { url, init } = requests[0]
  assert.ok(url.startsWith(kimiModelUrl()))
  const body = JSON.parse(init.body)
  assert.equal(body.model, 'k3.2-flash')
  assert.deepEqual(sentThinking(body), [])
  assert.match(init.body, /image\/(png|jpeg|webp)/u)
})

// #8: a tool's image is projected again on every turn that retains it.
test('a read_image result reaches Kimi again on the next text turn', async t => {
  const { adapter, attachments, attachment, requests } = await imageHost(t)
  const model = 'k3.1-pro'
  const history = [
    ...question,
    { role: 'assistant', source: { kind: 'model', provider: PROVIDER, model },
      content: [{ type: 'tool-call', id: 'call1', name: 'read_image', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'call1', content: [{ type: 'image', attachment }] },
  ]
  const followUp = { role: 'user', content: [{ type: 'text', text: 'What did you see?' }] }
  for (const messages of [history, [...history, followUp]]) {
    await drain(adapter.stream({ provider: PROVIDER, model, messages }))
  }
  assert.equal(requests.length, 2)
  // The local attachment store may transcode the PNG before sending it.
  const target = adapter.imageRequestTarget(PROVIDER, model, attachment)
  const projected = await attachments.readImageRequest(attachment, target)
  const encoded = Buffer.from(projected.data).toString('base64')
  for (const { url, init } of requests) {
    assert.ok(url.startsWith(kimiModelUrl()))
    assert.ok(init.body.includes(encoded), 'request must contain the projected tool image')
  }
  assert.ok(requests[1].init.body.includes('What did you see?'))
})

test('hosts with image count limits ask to offload ten images above fifty', async t => {
  const { adapter, attachment, requests } = await imageHost(t)
  const send = count => drain(adapter.stream({
    provider: PROVIDER,
    model: 'k3.1-pro',
    messages: [{ role: 'user', content: Array.from({ length: count }, () => ({ type: 'image', attachment })) }],
  }))
  await send(50)
  assert.equal(requests.length, 1)
  if (process.env.DSH_KIMI_TEST_HOST === 'dsh-0.2.1') {
    // This adapter enforces only the total byte limit.
    await send(51)
    assert.equal(requests.length, 2)
    return
  }
  await assert.rejects(send(51), error => error.code === 'IMAGE_OFFLOAD_REQUIRED' && error.failure.offloadImages === 10)
  assert.equal(requests.length, 1)
})

// Kimi Code's international site has its own API host. A key connected there
// must reach it for every request, not only the model call.
test('an international API key sends model, usage, and search requests to kimi.ai', async () => {
  const host = fakeContext()
  apply(host.ctx)
  const handler = host.handled[0].handler
  const signal = new AbortController().signal
  const saved = await handler('api-key/set', { apiKey: 'FAKE_SUBSCRIPTION_KEY_FOR_TESTS', region: 'global' }, signal)
  assert.deepEqual(saved.value, { authenticated: true, provider: PROVIDER, method: 'api-key', region: 'global' })
  const recorder = recordKimiRequests()
  try {
    await drain(host.registered[0].adapter.stream({ provider: PROVIDER, model: 'kimi-for-coding', messages: question })).catch(() => {})
    const usage = await handler('usage', { force: true }, signal)
    assert.equal(usage.ok, true)
    assert.equal(usage.value.summary.used, 1)
    const search = await host.searchProviders.find(provider => provider.id === 'kimi-subscription').search({ query: 'kimi' })
    assert.equal(search.sources.length, 1)
  } finally {
    recorder.restore()
  }
  assert.deepEqual(recorder.requests.map(request => new URL(request.url).origin + new URL(request.url).pathname), [
    kimiModelUrl('https://api.kimi.ai'),
    'https://api.kimi.ai/coding/v1/usages',
    'https://api.kimi.ai/coding/v1/search',
  ])
  // The model call carries the stored key although the adapter no longer
  // passes it as a request override.
  assert.equal(apiKeyOf(recorder.requests[0].init), 'FAKE_SUBSCRIPTION_KEY_FOR_TESTS')
  assert.equal(recorder.requests[1].authorization, 'Bearer FAKE_SUBSCRIPTION_KEY_FOR_TESTS')
})

test('an international sign-in refreshes on auth.kimi.ai and calls kimi.ai', async () => {
  const host = fakeContext()
  await host.ctx.credentials.set(undefined, JSON.stringify({
    type: 'oauth',
    access: 'expired-access',
    refresh: 'stale-refresh',
    expires: Date.now() - 1000,
    region: 'global',
  }))
  apply(host.ctx)
  const status = await host.handled[0].handler('status', {}, new AbortController().signal)
  assert.equal(status.value.region, 'global')
  const recorder = recordKimiRequests()
  try {
    await drain(host.registered[0].adapter.stream({ provider: PROVIDER, model: 'kimi-for-coding', messages: question })).catch(() => {})
  } finally {
    recorder.restore()
  }
  assert.deepEqual(recorder.requests.map(request => request.url.replace(/\?.*$/u, '')), [
    'https://auth.kimi.ai/api/oauth/token',
    kimiModelUrl('https://api.kimi.ai'),
  ])
  assert.equal(recorder.requests[1].authorization, 'Bearer fresh-access')
  // The refreshed token stays with the region that issued it.
  const stored = JSON.parse((await host.ctx.credentials.resolve()).value)
  assert.equal(stored.access, 'fresh-access')
  assert.equal(stored.region, 'global')
})

test('a key connected before regions existed still calls the mainland-China site', async () => {
  const host = fakeContext()
  await host.ctx.credentials.set(undefined, TEST_API_KEY)
  apply(host.ctx)
  const status = await host.handled[0].handler('status', {}, new AbortController().signal)
  assert.equal(status.value.region, 'mainland-cn')
  const recorder = recordKimiRequests()
  try {
    await drain(host.registered[0].adapter.stream({ provider: PROVIDER, model: 'kimi-for-coding', messages: question })).catch(() => {})
    await host.handled[0].handler('usage', { force: true }, new AbortController().signal)
  } finally {
    recorder.restore()
  }
  assert.deepEqual(recorder.requests.map(request => request.url.replace(/\?.*$/u, '')), [
    kimiModelUrl('https://api.kimi.com'),
    'https://api.kimi.com/coding/v1/usages',
  ])
})

const ZCODE_TEST_KEY = 'FAKE_ZCODE_SUBSCRIPTION_KEY_FOR_TESTS'
const MINIMAX_TEST_KEY = 'sk-cp-FAKE_SUBSCRIPTION_KEY_FOR_TESTS'

const adapterFor = (host, provider) => host.registered.find(item => item.providers.includes(provider)).adapter
const handlerFor = (host, channel) => host.handled.find(item => item.channel === channel).handler

// Answer the requests a subscription test expects and record every request
// that left, including the headers the model SDK actually sent.
function recordSubscriptionRequests(answers) {
  const requests = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input)
    requests.push({
      url,
      headers: new Headers(init?.headers ?? {}),
      body: typeof init?.body === 'string' ? init.body : undefined,
    })
    const match = answers.find(entry => entry.match(url))
    if (match !== undefined) {
      return new Response(JSON.stringify(match.body), {
        status: match.status ?? 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'offline test' } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }
  return { requests, restore: () => { globalThis.fetch = realFetch } }
}

test('ZCode and MiniMax adapters expose separate subscription groups and retry policies', () => {
  const host = fakeContext()
  apply(host.ctx)
  for (const [provider, displayName] of [[ZCODE_PROVIDER, ZCODE_DISPLAY_NAME], [MINIMAX_PROVIDER, MINIMAX_DISPLAY_NAME]]) {
    const adapter = adapterFor(host, provider)
    assert.deepEqual(adapter.providerInfo(provider), { id: provider, name: displayName })
    const policy = adapter.providerRetryPolicy(provider)
    assert.equal(policy.mode, 'normal')
    assert.equal(policy.maxRetries, 5)
    assert.ok(policy.retryableCodes.includes('RATE_LIMIT'))
    assert.ok(Object.isFrozen(policy))
  }
})

test('unconnected ZCode and MiniMax subscriptions never fail the model listing', async () => {
  const host = fakeContext()
  apply(host.ctx)
  for (const provider of [ZCODE_PROVIDER, MINIMAX_PROVIDER]) {
    assert.deepEqual(await adapterFor(host, provider).listModels(provider), [])
  }
})

test('a global ZCode key sends model and quota requests to z.ai with context headers', async () => {
  const host = fakeContext()
  apply(host.ctx)
  const handler = handlerFor(host, ZCODE_CHANNEL)
  const signal = new AbortController().signal
  const saved = await handler('api-key/set', {
    apiKey: `  ${ZCODE_TEST_KEY}  `,
    region: 'global',
    organization: '  org-1  ',
    project: '  project-1  ',
    planType: 1,
  }, signal)
  assert.deepEqual(saved, {
    ok: true,
    value: {
      authenticated: true,
      provider: ZCODE_PROVIDER,
      method: 'api_key',
      region: 'global',
      organization: 'org-1',
      project: 'project-1',
      planType: 1,
    },
  })
  assert.doesNotMatch(JSON.stringify(saved), new RegExp(ZCODE_TEST_KEY, 'u'))
  const usagePayload = {
    code: 200,
    success: true,
    data: {
      level: 'pro',
      limits: [
        { type: 'CREDIT_LIMIT', unit: 3, number: 5, usage: 12000, currentValue: 8789, remaining: 3210, percentage: 73, nextResetTime: 1792150266904 },
        { type: 'CREDIT_LIMIT', unit: 6, number: 1, usage: 60000, currentValue: 5000, remaining: 55000, percentage: 8, nextResetTime: 1792755066904 },
      ],
    },
  }
  const recorder = recordSubscriptionRequests([{ match: url => url.includes('/monitor/usage/quota/limit'), body: usagePayload }])
  try {
    const adapter = adapterFor(host, ZCODE_PROVIDER)
    await drain(adapter.stream({ provider: ZCODE_PROVIDER, model: 'glm-5.4', messages: question })).catch(() => {})
    assert.equal(recorder.requests.length, 1)
    const modelRequest = recorder.requests[0]
    assert.ok(modelRequest.url.startsWith('https://api.z.ai/api/coding/paas/v4/'), modelRequest.url)
    assert.equal(modelRequest.headers.get('authorization'), `Bearer ${ZCODE_TEST_KEY}`)
    assert.equal(JSON.parse(modelRequest.body).model, 'glm-5.4')
    const usage = await handler('usage', { force: true }, signal)
    assert.equal(usage.ok, true)
    assert.deepEqual(usage.value.limits.map(row => row.window), [
      { duration: 5, unit: 'hour' },
      { duration: 7, unit: 'day' },
    ])
    assert.equal(usage.value.limits[0].remainingPercent, 27)
    assert.ok(usage.value.fetchedAt > 0)
    assert.doesNotMatch(JSON.stringify(usage), new RegExp(ZCODE_TEST_KEY, 'u'))
  } finally {
    recorder.restore()
  }
  assert.equal(recorder.requests.length, 2)
  const usageRequest = recorder.requests[1]
  assert.equal(usageRequest.url, 'https://api.z.ai/api/monitor/usage/quota/limit?type=1')
  assert.equal(usageRequest.headers.get('authorization'), ZCODE_TEST_KEY)
  assert.equal(usageRequest.headers.get('bigmodel-organization'), 'org-1')
  assert.equal(usageRequest.headers.get('bigmodel-project'), 'project-1')
  assert.equal(usageRequest.headers.get('accept'), 'application/json')
})

test('a global MiniMax key sends model and quota requests to minimax.io with Bearer auth', async () => {
  const host = fakeContext()
  apply(host.ctx)
  const handler = handlerFor(host, MINIMAX_CHANNEL)
  const signal = new AbortController().signal
  const saved = await handler('api-key/set', {
    apiKey: ` ${MINIMAX_TEST_KEY} `,
    region: 'global',
    organization: 'ignored-organization',
    project: 'ignored-project',
    planType: 1,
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
  assert.doesNotMatch(JSON.stringify(saved), new RegExp(MINIMAX_TEST_KEY, 'u'))
  const usagePayload = {
    model_remains: [{
      model_name: 'general',
      current_interval_used_percent: '8%',
      current_interval_total_percent: '100%',
      current_interval_status: 1,
      end_time: 1796731215319,
      current_weekly_used_percent: '19%',
      current_weekly_total_percent: '100%',
      current_weekly_status: 1,
      weekly_end_time: 1797274352477,
    }],
    base_resp: { status_code: 0, status_msg: 'success' },
  }
  const recorder = recordSubscriptionRequests([{ match: url => url.includes('/backend/account/token_plan/remains_percent'), body: usagePayload }])
  try {
    const adapter = adapterFor(host, MINIMAX_PROVIDER)
    await drain(adapter.stream({ provider: MINIMAX_PROVIDER, model: 'MiniMax-M4', messages: question })).catch(() => {})
    assert.equal(recorder.requests.length, 1)
    const modelRequest = recorder.requests[0]
    assert.ok(modelRequest.url.startsWith('https://api.minimax.io/anthropic/'), modelRequest.url)
    assert.equal(modelRequest.headers.get('authorization'), `Bearer ${MINIMAX_TEST_KEY}`)
    assert.equal(modelRequest.headers.get('x-api-key'), null)
    assert.equal(JSON.parse(modelRequest.body).model, 'MiniMax-M4')
    const usage = await handler('usage', { force: true }, signal)
    assert.equal(usage.ok, true)
    assert.deepEqual(usage.value.limits.map(row => [row.window, row.remainingPercent]), [
      [{ duration: 5, unit: 'hour' }, 92],
      [{ duration: 7, unit: 'day' }, 81],
    ])
    assert.ok(usage.value.fetchedAt > 0)
    assert.doesNotMatch(JSON.stringify(usage), new RegExp(MINIMAX_TEST_KEY, 'u'))
  } finally {
    recorder.restore()
  }
  assert.equal(recorder.requests.length, 2)
  const usageRequest = recorder.requests[1]
  assert.equal(usageRequest.url, 'https://api.minimax.io/backend/account/token_plan/remains_percent')
  assert.equal(usageRequest.headers.get('authorization'), `Bearer ${MINIMAX_TEST_KEY}`)
})

test('the DeepSeek API balance channel resolves the configured key without exposing it', async () => {
  const host = fakeContext()
  apply(host.ctx)
  await host.ctx.credentials.set(credentialRef(DEEPSEEK_API_CREDENTIAL_NAME), 'sk-deepseek-integration-test')
  const recorder = recordSubscriptionRequests([{
    match: url => url.endsWith('/user/balance'),
    body: {
      is_available: true,
      balance_infos: [{
        currency: 'CNY',
        total_balance: '12.00',
        granted_balance: '2.00',
        topped_up_balance: '10.00',
        account_id: 'secret-account-id',
      }],
    },
  }])
  try {
    const answer = await handlerFor(host, DEEPSEEK_API_CHANNEL)('balance', {}, new AbortController().signal)
    assert.deepEqual(answer, {
      ok: true,
      value: {
        status: 'ready',
        value: [{ currency: 'CNY', balance: '10.00' }],
        bonusWallets: [{ currency: 'CNY', balance: '2.00' }],
      },
    })
    assert.doesNotMatch(JSON.stringify(answer), /sk-deepseek-integration-test|secret-account-id/u)
  } finally {
    recorder.restore()
  }
  assert.equal(recorder.requests.length, 1)
  assert.equal(recorder.requests[0].url, 'https://api.deepseek.com/user/balance')
  assert.equal(recorder.requests[0].headers.get('authorization'), 'Bearer sk-deepseek-integration-test')
  assert.equal(recorder.requests[0].headers.get('x-api-key'), null)
})

test('DSH validates the metadata of every ZCode and MiniMax subscription model', async t => {
  const root = new Context()
  t.after(() => root.fiber.dispose())
  await root.plugin(LlmRuntime)
  const llm = root.get('llm')
  const host = fakeContext()
  apply(host.ctx)
  const signal = new AbortController().signal
  await handlerFor(host, ZCODE_CHANNEL)('api-key/set', { apiKey: ZCODE_TEST_KEY }, signal)
  await handlerFor(host, MINIMAX_CHANNEL)('api-key/set', { apiKey: MINIMAX_TEST_KEY }, signal)
  const expected = [
    [ZCODE_PROVIDER, ['glm-5.4', 'glm-5.3', 'glm-5.3-flash', 'glm-5', 'glm-4.6']],
    [MINIMAX_PROVIDER, ['MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3']],
  ]
  for (const [provider, required] of expected) {
    const adapter = adapterFor(host, provider)
    llm.registerAdapter([provider], adapter)
    const listed = await llm.listModels(provider)
    const ids = listed.map(model => model.id)
    for (const id of required) assert.ok(ids.includes(id), `${provider} lists ${id}`)
    for (const { id } of listed) {
      const resolved = await llm.resolveModelInfo(provider, id)
      assert.equal(resolved.provider, provider)
      assert.ok(resolved.context.contextWindow > 0)
    }
  }
  assert.equal((await llm.resolveModelInfo(ZCODE_PROVIDER, 'glm-5.4')).context.contextWindow, 1000000)
  assert.equal((await llm.resolveModelInfo(ZCODE_PROVIDER, 'glm-5')).context.contextWindow, 200000)
  assert.equal((await llm.resolveModelInfo(MINIMAX_PROVIDER, 'MiniMax-M4')).context.contextWindow, 1000000)
})
