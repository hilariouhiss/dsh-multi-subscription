import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import { MinimaxLoginCoordinator } from '../src/minimax-login.js'
import {
  assertMinimaxAuthUrl,
  classifyMinimaxOAuthFailure,
  createMinimaxOAuth,
  MINIMAX_OAUTH_CLIENT_ID,
} from '../src/minimax-oauth.js'
import { createModels } from '../src/pi-ai-runtime.js'
import {
  createMinimaxAuthService,
  createMinimaxSubscriptionProvider,
  DshMinimaxCredentialStore,
  MINIMAX_PROVIDER,
} from '../src/minimax-subscription.js'

const NOW = 1_800_000_000_000
const DEVICE_CODE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code'
const form = body => Object.fromEntries(new URLSearchParams(String(body)))
const tick = () => new Promise(resolve => { setImmediate(resolve) })

/** Answer the account server offline and record every request that left. */
function accountServer(answers) {
  const requests = []
  const fetchImpl = async (url, init) => {
    const body = form(init.body)
    requests.push({ url: String(url), body, init })
    const answer = answers.find(entry => entry.match(String(url), body, requests.length))
    if (answer === undefined) throw new Error(`unexpected request ${url}`)
    if (answer.network !== undefined) throw answer.network
    const payload = typeof answer.payload === 'function' ? answer.payload(body, requests.length) : answer.payload
    return new Response(JSON.stringify(payload), {
      status: answer.status ?? 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  return { requests, fetchImpl }
}

const deviceAnswer = (overrides = {}) => ({
  match: url => url.endsWith('/oauth2/device/code'),
  payload: body => ({
    user_code: 'WXYZ-1234',
    verification_uri: 'https://account.minimaxi.com/oauth2/device/verify?user_code=WXYZ-1234',
    expired_in: NOW + 60_000,
    interval: 1,
    state: body.state,
    ...overrides,
  }),
})

const tokenAnswer = (payload, extra = {}) => ({
  match: url => url.endsWith('/oauth2/token'),
  payload,
  ...extra,
})

function oauthFor(answers, options = {}) {
  const server = accountServer(answers)
  return {
    ...server,
    oauth: createMinimaxOAuth({ fetchImpl: server.fetchImpl, now: () => NOW, pause: async () => {}, ...options }),
  }
}

test('device sign-in posts PKCE and polls the account host until a token is issued', async () => {
  const { oauth, requests } = oauthFor([
    deviceAnswer(),
    tokenAnswer({ status: 'pending' }, { match: (url, body, count) => url.endsWith('/oauth2/token') && count === 2 }),
    tokenAnswer({
      status: 'success',
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expired_in: NOW + 3_600_000,
      resource_url: 'https://api.minimaxi.com',
    }, { match: (url, body, count) => url.endsWith('/oauth2/token') && count === 3 }),
  ])
  const events = []
  const credential = await oauth.login({ region: 'mainland-cn', notify: event => events.push(event) })

  assert.equal(requests[0].url, 'https://account.minimaxi.com/oauth2/device/code')
  assert.deepEqual(Object.keys(requests[0].body).sort(), ['client_id', 'code_challenge', 'code_challenge_method', 'scope', 'state'])
  assert.equal(requests[0].body.client_id, MINIMAX_OAUTH_CLIENT_ID)
  assert.equal(requests[0].body.scope, 'openid profile coding_plan')
  assert.equal(requests[0].body.code_challenge_method, 'S256')
  assert.equal(requests[0].init.redirect, 'error')
  assert.equal(requests[0].init.headers['accept-encoding'], 'identity')
  assert.deepEqual(requests.slice(1).map(request => request.url), [
    'https://account.minimaxi.com/oauth2/token',
    'https://account.minimaxi.com/oauth2/token',
  ])
  for (const poll of requests.slice(1)) {
    assert.equal(poll.body.grant_type, DEVICE_CODE_GRANT)
    assert.equal(poll.body.client_id, MINIMAX_OAUTH_CLIENT_ID)
    assert.equal(poll.body.user_code, 'WXYZ-1234')
    assert.equal(createHash('sha256').update(poll.body.code_verifier).digest('base64url'), requests[0].body.code_challenge)
  }
  assert.deepEqual(credential, {
    type: 'oauth',
    access: 'access-1',
    refresh: 'refresh-1',
    expires: NOW + 3_600_000,
    region: 'mainland-cn',
    origin: 'https://api.minimaxi.com',
  })
  assert.deepEqual(events, [{
    type: 'device_code',
    userCode: 'WXYZ-1234',
    verificationUri: 'https://account.minimaxi.com/oauth2/device/verify?user_code=WXYZ-1234',
    intervalSeconds: 1,
    expiresInSeconds: 60,
  }])
})

test('the selected region picks the account host and an unknown region is refused', async () => {
  const { oauth, requests } = oauthFor([
    deviceAnswer({ verification_uri: 'https://account.minimax.io/device' }),
    tokenAnswer({ status: 'success', access_token: 'a', refresh_token: 'r', expired_in: NOW + 60_000 }),
  ])
  const credential = await oauth.login({ region: 'global' })
  assert.equal(requests[0].url, 'https://account.minimax.io/oauth2/device/code')
  assert.deepEqual(credential, { type: 'oauth', access: 'a', refresh: 'r', expires: NOW + 60_000, region: 'global' })
  await assert.rejects(() => oauth.login({ region: 'mars' }), /region is invalid/u)
  await assert.rejects(() => oauth.refresh({ region: 'mars', refresh: 'r' }), /region is invalid/u)
})

test('sign-in failures name a fixed step and never carry upstream text', async () => {
  const reasonOf = async answers => {
    const { oauth, requests } = oauthFor(answers)
    try {
      await oauth.login({ region: 'mainland-cn' })
      return { reason: 'issued', requests }
    } catch (error) {
      assert.doesNotMatch(error.message, /secret-upstream/u)
      return { reason: classifyMinimaxOAuthFailure(error), requests }
    }
  }
  const cases = [
    ['response', [deviceAnswer({ state: 'other-state' })]],
    ['response', [deviceAnswer({ user_code: '' })]],
    ['response', [deviceAnswer({ verification_uri: undefined })]],
    ['expired', [deviceAnswer({ expired_in: NOW - 1 })]],
    ['expired', [deviceAnswer(), tokenAnswer({ status: 'expired' })]],
    ['exchange', [deviceAnswer(), tokenAnswer({ status: 'denied', status_msg: 'secret-upstream' })]],
    ['response', [deviceAnswer(), tokenAnswer({ status: 'success', refresh_token: 'r', expired_in: NOW + 1000 })]],
    ['exchange', [deviceAnswer(), tokenAnswer({ status_msg: 'secret-upstream' }, { status: 400 })]],
    ['unreachable', [{ match: url => url.endsWith('/oauth2/device/code'), status: 503, payload: { status_msg: 'secret-upstream' } }]],
    ['network', [{ match: () => true, network: new Error('socket hang up secret-upstream') }]],
  ]
  for (const [expected, answers] of cases) {
    assert.equal((await reasonOf(answers)).reason, expected)
  }

  // A rate limit or server fault is retried a bounded number of times.
  const retried = await reasonOf([
    deviceAnswer(),
    tokenAnswer({ status_msg: 'secret-upstream' }, { status: 503 }),
  ])
  assert.equal(retried.reason, 'exchange')
  assert.equal(retried.requests.length, 5)

  const { oauth } = oauthFor([deviceAnswer()])
  await assert.rejects(
    () => oauth.login({ region: 'mainland-cn', signal: AbortSignal.abort(new Error('caller left')) }),
    error => classifyMinimaxOAuthFailure(error) === 'aborted',
  )
})

test('refresh rotates tokens, keeps what the server omits, and refuses a rejected refresh', async () => {
  const rotated = oauthFor([tokenAnswer({
    status: 'success',
    access_token: 'access-2',
    refresh_token: 'refresh-2',
    expired_in: NOW + 900_000,
    resource_url: 'https://api.minimax.io',
  })])
  const next = await rotated.oauth.refresh({
    type: 'oauth',
    access: 'access-1',
    refresh: 'refresh-1',
    expires: NOW,
    region: 'mainland-cn',
    origin: 'https://api.minimaxi.com',
  })
  assert.equal(rotated.requests[0].url, 'https://account.minimaxi.com/oauth2/token')
  assert.deepEqual(rotated.requests[0].body, {
    grant_type: 'refresh_token',
    refresh_token: 'refresh-1',
    client_id: MINIMAX_OAUTH_CLIENT_ID,
  })
  assert.deepEqual(next, {
    type: 'oauth',
    access: 'access-2',
    refresh: 'refresh-2',
    expires: NOW + 900_000,
    region: 'mainland-cn',
    origin: 'https://api.minimax.io',
  })

  const kept = oauthFor([tokenAnswer({ status: 'success', access_token: 'access-3', expired_in: NOW + 900_000 })])
  assert.deepEqual(await kept.oauth.refresh({
    type: 'oauth',
    access: 'access-2',
    refresh: 'refresh-2',
    expires: NOW,
    region: 'global',
    origin: 'https://api.minimax.io',
  }), {
    type: 'oauth',
    access: 'access-3',
    refresh: 'refresh-2',
    expires: NOW + 900_000,
    region: 'global',
    origin: 'https://api.minimax.io',
  })

  const flaky = oauthFor([
    tokenAnswer({ status_msg: 'secret-upstream' }, { status: 503, match: (url, body, count) => url.endsWith('/oauth2/token') && count === 1 }),
    tokenAnswer({ status: 'success', access_token: 'access-4', refresh_token: 'refresh-4', expired_in: NOW + 900_000 }, { match: (url, body, count) => url.endsWith('/oauth2/token') && count === 2 }),
  ])
  assert.equal((await flaky.oauth.refresh({ type: 'oauth', access: 'a', refresh: 'r', expires: NOW, region: 'global' })).access, 'access-4')
  assert.equal(flaky.requests.length, 2)

  for (const answer of [tokenAnswer({ status: 'failed', status_msg: 'secret-upstream' }, { status: 401 }), tokenAnswer({ status: 'failed', status_msg: 'secret-upstream' })]) {
    const rejected = oauthFor([answer])
    await assert.rejects(
      () => rejected.oauth.refresh({ type: 'oauth', access: 'a', refresh: 'r', expires: NOW, region: 'global' }),
      error => !/secret-upstream/u.test(error.message) && /refresh/u.test(error.message),
    )
    assert.equal(rejected.requests.length, 1)
  }
})

test('toAuth sends the token to an allowlisted resource origin and otherwise to the region host', async () => {
  const { oauth } = oauthFor([])
  const credential = { type: 'oauth', access: 'access-1', refresh: 'refresh-1', expires: NOW, region: 'mainland-cn' }
  assert.deepEqual(await oauth.toAuth({ ...credential, origin: 'https://api.minimaxi.com' }), {
    headers: { Authorization: 'Bearer access-1' },
    baseUrl: 'https://api.minimaxi.com/anthropic',
  })
  assert.deepEqual(await oauth.toAuth({ ...credential, origin: 'https://api.minimax.io/some/path' }), {
    headers: { Authorization: 'Bearer access-1' },
    baseUrl: 'https://api.minimax.io/anthropic',
  })
  for (const origin of [undefined, 'https://evil.example', 'http://api.minimax.cn', 'https://user:pass@api.minimax.cn']) {
    assert.deepEqual(await oauth.toAuth({ ...credential, origin }), {
      headers: { Authorization: 'Bearer access-1' },
      baseUrl: 'https://api.minimax.cn/anthropic',
    })
  }
  assert.deepEqual(await oauth.toAuth({ ...credential, region: 'global' }), {
    headers: { Authorization: 'Bearer access-1' },
    baseUrl: 'https://api.minimax.io/anthropic',
  })
})

test('browser-visible sign-in links are restricted to official MiniMax HTTPS origins', () => {
  for (const url of [
    'https://account.minimaxi.com/oauth2/device/verify?user_code=A',
    'https://account.minimax.io/device',
    'https://platform.minimaxi.com/verify',
    'https://platform.minimax.io/verify',
    'https://api.minimax.cn/oauth/code',
    'https://api.minimax.io/oauth/code',
    'https://api.minimaxi.com/oauth/code',
  ]) {
    assert.equal(assertMinimaxAuthUrl(url), new URL(url).href)
  }
  for (const url of [
    'http://account.minimaxi.com/verify',
    'https://account.minimaxi.com.evil.example/verify',
    'https://evil.example/verify',
    'https://user:pass@account.minimaxi.com/verify',
    'not a url',
  ]) {
    assert.throws(() => assertMinimaxAuthUrl(url), /MiniMax auth URL/u)
  }
})

function fakeAuth(overrides = {}) {
  const calls = []
  return {
    calls,
    auth: {
      async status() {
        return { authenticated: false, provider: MINIMAX_PROVIDER }
      },
      login(interaction) {
        return new Promise((resolve, reject) => { calls.push({ interaction, resolve, reject }) })
      },
      ...overrides,
    },
  }
}

const notifyDevice = (interaction, verificationUri = 'https://account.minimax.io/device') => interaction.notify({
  type: 'device_code',
  userCode: 'WXYZ-1234',
  verificationUri,
  intervalSeconds: 5,
  expiresInSeconds: 600,
})

test('the coordinator exposes only the device code and cancels the host login', async () => {
  const { auth, calls } = fakeAuth()
  const coordinator = new MinimaxLoginCoordinator(auth, { createId: () => 'login-1' })
  const starting = coordinator.start({ region: 'global' })
  await tick()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].interaction.region, 'global')
  assert.equal(calls[0].interaction.signal.aborted, false)
  notifyDevice(calls[0].interaction)
  const waiting = {
    id: 'login-1',
    provider: MINIMAX_PROVIDER,
    phase: 'waiting_device',
    authenticated: false,
    deviceCode: {
      userCode: 'WXYZ-1234',
      verificationUri: 'https://account.minimax.io/device',
      intervalSeconds: 5,
      expiresInSeconds: 600,
    },
  }
  assert.deepEqual(await starting, waiting)
  assert.deepEqual(coordinator.read('login-1'), waiting)
  // A second start returns the sign-in already in progress.
  assert.deepEqual(await coordinator.start({}), waiting)
  assert.equal(calls.length, 1)

  assert.deepEqual(await coordinator.cancel('login-1'), {
    id: 'login-1',
    provider: MINIMAX_PROVIDER,
    phase: 'cancelled',
    authenticated: false,
  })
  assert.equal(calls[0].interaction.signal.aborted, true)
  assert.throws(() => coordinator.read('login-2'), /unknown MiniMax login/u)
  await assert.rejects(() => coordinator.cancel('login-2'), /unknown MiniMax login/u)
})

test('a finished sign-in reports the stored account and a rejected one a fixed reason', async () => {
  const authenticated = fakeAuth({
    async status() {
      return { authenticated: true, provider: MINIMAX_PROVIDER, method: 'oauth', region: 'mainland-cn' }
    },
  })
  const done = new MinimaxLoginCoordinator(authenticated.auth, { createId: () => 'login-2' })
  const finishing = done.start({ region: 'mainland-cn' })
  await tick()
  authenticated.calls[0].resolve({ type: 'oauth', access: 'access-1', refresh: 'refresh-1', expires: NOW })
  assert.deepEqual(await finishing, { id: 'login-2', provider: MINIMAX_PROVIDER, phase: 'authenticated', authenticated: true })

  const denied = fakeAuth()
  const failing = new MinimaxLoginCoordinator(denied.auth, { createId: () => 'login-3' })
  const started = failing.start({ region: 'mainland-cn' })
  await tick()
  const upstream = new Error('upstream body access-1 refresh-1')
  upstream.code = 'oauth/denied'
  denied.calls[0].reject(upstream)
  assert.deepEqual(await started, {
    id: 'login-3',
    provider: MINIMAX_PROVIDER,
    phase: 'failed',
    authenticated: false,
    error: 'MiniMax login failed',
    reason: 'denied',
  })
})

test('a sign-in link outside the official origins fails without reaching the browser', async () => {
  const { auth, calls } = fakeAuth()
  const coordinator = new MinimaxLoginCoordinator(auth, { createId: () => 'login-4' })
  const starting = coordinator.start({ region: 'mainland-cn' })
  await tick()
  // The account module rejects its own sign-in when the link is refused.
  assert.throws(
    () => notifyDevice(calls[0].interaction, 'https://evil.example/steal?token=access-1'),
    /MiniMax auth URL/u,
  )
  calls[0].reject(new Error('MiniMax auth URL must use an official MiniMax HTTPS origin'))
  const view = await starting
  assert.equal(view.phase, 'failed')
  assert.equal(view.deviceCode, undefined)
  assert.doesNotMatch(JSON.stringify(view), /evil\.example|access-1/u)
})

test('saving a key or disconnecting cancels a sign-in still waiting', async () => {
  const { auth, calls } = fakeAuth()
  const coordinator = new MinimaxLoginCoordinator(auth, { createId: () => 'login-5' })
  const starting = coordinator.start({ region: 'mainland-cn' })
  await tick()
  notifyDevice(calls[0].interaction)
  await starting
  await coordinator.cancelActive()
  assert.equal(calls[0].interaction.signal.aborted, true)
  assert.equal(coordinator.read('login-5').phase, 'cancelled')
  // Nothing is waiting any more, so cancelling again is a no-op.
  await coordinator.cancelActive()
  assert.equal(calls.length, 1)
})

/** Wire the real credential store, pi-ai Models, and account sign-in offline. */
function subscriptionModels(backend, fetchImpl) {
  const store = new DshMinimaxCredentialStore(backend, 'MINIMAX_CREDENTIAL')
  const models = createModels({
    credentials: store,
    authContext: { env: async () => undefined, fileExists: async () => false },
  })
  models.setProvider(createMinimaxSubscriptionProvider({
    oauth: createMinimaxOAuth({ fetchImpl, now: () => NOW, pause: async () => {} }),
  }))
  return { auth: createMinimaxAuthService(models, store), models }
}

const subscriptionAuth = (backend, fetchImpl) => subscriptionModels(backend, fetchImpl).auth

function memoryCredential(initial) {
  let value = initial
  return {
    async resolve() { return value === undefined ? undefined : { value } },
    async set(_ref, next) { value = next },
    async unset() { value = undefined },
    readRaw() { return value },
  }
}

test('only an issued sign-in token replaces the stored API key', async () => {
  const existing = JSON.stringify({ type: 'api_key', key: 'sk-cp-existing' })
  const successBackend = memoryCredential(existing)
  const successServer = accountServer([
    deviceAnswer(),
    tokenAnswer({
      status: 'success',
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expired_in: NOW + 900_000,
      resource_url: 'https://api.minimaxi.com',
    }),
  ])
  const success = new MinimaxLoginCoordinator(subscriptionAuth(successBackend, successServer.fetchImpl), { createId: () => 'stored-login-1' })
  let issued = await success.start({ region: 'mainland-cn' })
  for (let attempt = 0; attempt < 20 && issued.phase === 'waiting_device'; attempt += 1) {
    await tick()
    issued = success.read(issued.id)
  }
  assert.equal(issued.phase, 'authenticated')
  assert.deepEqual(JSON.parse(successBackend.readRaw()), {
    type: 'oauth',
    access: 'access-1',
    refresh: 'refresh-1',
    expires: NOW + 900_000,
    region: 'mainland-cn',
    origin: 'https://api.minimaxi.com',
  })

  for (const kind of ['cancelled', 'failed']) {
    const backend = memoryCredential(existing)
    const server = accountServer(kind === 'cancelled'
      ? [deviceAnswer()]
      : [{ match: url => url.endsWith('/oauth2/device/code'), status: 503, payload: { status_msg: 'secret-upstream' } }])
    const coordinator = new MinimaxLoginCoordinator(subscriptionAuth(backend, server.fetchImpl), { createId: () => `stored-${kind}` })
    const starting = coordinator.start({ region: 'mainland-cn' })
    const view = kind === 'cancelled'
      ? await starting.then(waiting => coordinator.cancel(waiting.id))
      : await starting
    assert.equal(view.phase, kind)
    assert.equal(backend.readRaw(), existing)
  assert.doesNotMatch(JSON.stringify(view), /secret-upstream|sk-cp-existing/u)
  }
})

test('pi-ai refreshes an expiring MiniMax token and persists the rotation', async () => {
  const backend = memoryCredential(JSON.stringify({
    type: 'oauth',
    access: 'stale-access',
    refresh: 'refresh-1',
    expires: 1,
    region: 'mainland-cn',
    origin: 'https://api.minimax.cn',
  }))
  const server = accountServer([tokenAnswer({
    status: 'success',
    access_token: 'fresh-access',
    refresh_token: 'fresh-refresh',
    expired_in: Date.now() + 900_000,
    resource_url: 'https://api.minimaxi.com',
  })])
  const { models } = subscriptionModels(backend, server.fetchImpl)
  const resolution = await models.getAuth(MINIMAX_PROVIDER)
  assert.deepEqual(resolution.auth, {
    headers: { Authorization: 'Bearer fresh-access' },
    baseUrl: 'https://api.minimaxi.com/anthropic',
  })
  const stored = JSON.parse(backend.readRaw())
  assert.equal(stored.access, 'fresh-access')
  assert.equal(stored.refresh, 'fresh-refresh')
  assert.equal(stored.origin, 'https://api.minimaxi.com')
  assert.equal(server.requests.length, 1)
  assert.equal(server.requests[0].body.grant_type, 'refresh_token')
})
