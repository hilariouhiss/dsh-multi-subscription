import assert from 'node:assert/strict'
import test from 'node:test'

import { credentialRef } from '@deepseek-ai/dsh-credentials'

import {
  createDeepseekBalanceReader,
  createDeepseekBalanceRpcHandler,
  DEEPSEEK_API_BALANCE_URL,
  DEEPSEEK_API_CHANNEL,
  DEEPSEEK_API_CREDENTIAL_NAME,
  DEEPSEEK_API_PROVIDER,
  parseDeepseekBalance,
} from '../src/deepseek-balance.js'

const OFFICIAL_PAYLOAD = {
  is_available: true,
  balance_infos: [
    {
      currency: 'CNY',
      total_balance: '110.00',
      granted_balance: '10.00',
      topped_up_balance: '100.00',
      account_id: 'secret-account-id',
    },
    {
      currency: 'USD',
      total_balance: '5.50',
      granted_balance: '0.50',
      topped_up_balance: '5.00',
    },
    {
      currency: 'EUR',
      total_balance: '7.00',
      granted_balance: '2.00',
      topped_up_balance: '5.00',
    },
  ],
  debug: 'secret-upstream-field',
}

test('DeepSeek API constants name the provider, channel, credential and official endpoint', () => {
  assert.equal(DEEPSEEK_API_PROVIDER, 'deepseek-official')
  assert.equal(DEEPSEEK_API_CHANNEL, '/deepseek-api-balance')
  assert.equal(DEEPSEEK_API_CREDENTIAL_NAME, 'DEEPSEEK_API_KEY')
  assert.equal(DEEPSEEK_API_BALANCE_URL, 'https://api.deepseek.com/user/balance')
})

test('creating the reader never touches credentials before a balance refresh', () => {
  const credentials = new Proxy({}, {
    get() { throw new Error('credential access during plugin registration') },
  })
  const reader = createDeepseekBalanceReader({ credentials })
  assert.equal(typeof reader.read, 'function')
})

test('official balance rows become only recharge and bonus wallet projections', () => {
  const parsed = parseDeepseekBalance(OFFICIAL_PAYLOAD)
  assert.deepEqual(parsed, {
    status: 'ready',
    value: [
      { currency: 'CNY', balance: '100.00' },
      { currency: 'USD', balance: '5.00' },
    ],
    bonusWallets: [
      { currency: 'CNY', balance: '10.00' },
      { currency: 'USD', balance: '0.50' },
    ],
  })
  assert.doesNotMatch(JSON.stringify(parsed), /secret-account-id|secret-upstream-field|110\.00|5\.50/u)
})

test('unreadable or unsupported balance rows never become a fake zero', () => {
  for (const payload of [
    undefined,
    null,
    {},
    { balance_infos: null },
    { balance_infos: [] },
    { balance_infos: [{ currency: 'CNY', topped_up_balance: '', granted_balance: 'n/a' }] },
    { balance_infos: [{ currency: 'CNY', topped_up_balance: Infinity, granted_balance: NaN }] },
    { balance_infos: [{ currency: 'EUR', topped_up_balance: '5', granted_balance: '1' }] },
  ]) {
    assert.equal(parseDeepseekBalance(payload), null)
  }
  assert.deepEqual(parseDeepseekBalance({
    balance_infos: [{ currency: 'CNY', topped_up_balance: '', granted_balance: '2.5' }],
  }), {
    status: 'ready',
    value: [],
    bonusWallets: [{ currency: 'CNY', balance: '2.5' }],
  })
})

function credentialService(value) {
  const refs = []
  return {
    refs,
    credentials: {
      async resolve(ref) {
        refs.push(ref)
        return value === undefined ? undefined : { value, source: 'test' }
      },
    },
  }
}

test('balance reader resolves the current API key and uses a bounded Bearer request', async () => {
  const service = credentialService('sk-deepseek-test-key')
  const observed = []
  const reader = createDeepseekBalanceReader({
    credentials: service.credentials,
    fetchImpl: async (url, init) => {
      observed.push({ url, init })
      return { ok: true, status: 200, async json() { return OFFICIAL_PAYLOAD } }
    },
  })
  const balance = await reader.read()
  assert.equal(balance.value[0].balance, '100.00')
  assert.deepEqual(service.refs, [credentialRef('DEEPSEEK_API_KEY')])
  assert.equal(observed.length, 1)
  assert.equal(observed[0].url, 'https://api.deepseek.com/user/balance')
  assert.deepEqual(observed[0].init.headers, {
    Authorization: 'Bearer sk-deepseek-test-key',
    Accept: 'application/json',
  })
  assert.equal(observed[0].init.redirect, 'error')
  assert.ok(observed[0].init.signal instanceof AbortSignal)
  assert.doesNotMatch(JSON.stringify(balance), /sk-deepseek-test-key|secret-account-id/u)
})

test('missing credentials and failed reads stay hidden without upstream text', async () => {
  let calls = 0
  const fetchImpl = async () => {
    calls += 1
    return { ok: true, status: 200, async json() { return OFFICIAL_PAYLOAD } }
  }
  const missing = createDeepseekBalanceReader({ credentials: credentialService(undefined).credentials, fetchImpl })
  assert.equal(await missing.read(), null)
  assert.equal(calls, 0)

  const responses = [
    async () => ({ ok: false, status: 401, async json() { return { message: 'secret-upstream' } } }),
    async () => ({ ok: false, status: 500 }),
    async () => { throw new Error('socket secret-upstream') },
    async () => ({ ok: true, status: 200, async json() { throw new SyntaxError('bad json secret-upstream') } }),
  ]
  for (const response of responses) {
    const reader = createDeepseekBalanceReader({
      credentials: credentialService('sk-deepseek-test-key').credentials,
      fetchImpl: response,
    })
    assert.equal(await reader.read(), null)
  }

  const timed = createDeepseekBalanceReader({
    credentials: credentialService('sk-deepseek-test-key').credentials,
    timeoutMs: 5,
    fetchImpl: async (_url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
    }),
  })
  // AbortSignal.timeout is unref'd: without a live handle the event loop can
  // drain before the abort fires (Linux CI), so keep the process awake.
  const keepAlive = setTimeout(() => {}, 60_000)
  assert.equal(await timed.read(), null)
  clearTimeout(keepAlive)
})

test('caller cancellation retains its abort identity', async () => {
  const reader = createDeepseekBalanceReader({
    credentials: credentialService('sk-deepseek-test-key').credentials,
    fetchImpl: async () => ({ ok: true, status: 200, async json() { return OFFICIAL_PAYLOAD } }),
  })
  const controller = new AbortController()
  const reason = new DOMException('caller left', 'AbortError')
  controller.abort(reason)
  await assert.rejects(() => reader.read({ signal: controller.signal }), error => error === reason)
})

test('balance RPC exposes only the balance endpoint and fixed errors', async () => {
  const signal = new AbortController().signal
  const value = { status: 'ready', value: [], bonusWallets: [] }
  const handler = createDeepseekBalanceRpcHandler({
    async read() { return value },
  })
  assert.deepEqual(await handler('balance', {}, signal), { ok: true, value })
  assert.deepEqual(await handler('unknown', {}, signal), {
    ok: false,
    error: { code: 'bad-request', message: 'unknown DeepSeek API balance endpoint: unknown', details: { issues: [] } },
  })

  const failed = createDeepseekBalanceRpcHandler({
    async read() { throw new Error('secret-upstream-body') },
  })
  const answer = await failed('balance', {}, signal)
  assert.deepEqual(answer, {
    ok: false,
    error: { code: 'bad-request', message: 'DeepSeek API balance request failed', details: { issues: [] } },
  })
  assert.doesNotMatch(JSON.stringify(answer), /secret-upstream-body/u)

  const controller = new AbortController()
  const reason = new DOMException('cancelled', 'AbortError')
  controller.abort(reason)
  await assert.rejects(() => handler('balance', {}, controller.signal), error => error === reason)
})
