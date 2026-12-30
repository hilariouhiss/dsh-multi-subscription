import { createHash, randomBytes } from 'node:crypto'

import { classifyKimiOAuthFailure, decodeJsonBody } from './kimi-oauth.js'
import { minimaxApiOrigin, minimaxRegionOf, minimaxRegionSite } from './minimax-subscription.js'

/** The public step names a MiniMax sign-in failure may show; provider text stays host-side. */
export { classifyKimiOAuthFailure as classifyMinimaxOAuthFailure }

/**
 * MiniMax account sign-in for the M Plan subscription, owned by this plugin.
 *
 * pi-ai ships no MiniMax OAuth, so the two account calls are made here: a
 * device authorization and a token request (RFC 8628 with PKCE S256) against
 * the region's account server. The client id and scopes are the public ones
 * MiniMax's own CLI uses; nothing here imitates that client's headers.
 *
 * The account server answers a poll with `status: 'pending'` until the user
 * approves, then with tokens whose `expired_in` is an absolute millisecond
 * deadline and whose `resource_url` names the API host the token is for.
 * Only a known MiniMax origin is kept; anything else falls back to the
 * region's fixed host.
 */

export const MINIMAX_OAUTH_CLIENT_ID = '659cf4c1-615c-45f6-a5f6-4bf15eb476e5'
const SCOPE = 'openid profile coding_plan'
const DEVICE_CODE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code'
const REQUEST_TIMEOUT_MS = 30_000
const DEFAULT_POLL_INTERVAL_MS = 3_000
const DEFAULT_EXPIRES_IN_MS = 15 * 60 * 1000
const EXCHANGE_MAX_RETRIES = 3

/** Where a device sign-in may send the browser. */
const AUTH_ORIGINS = new Set([
  'https://account.minimaxi.com',
  'https://account.minimax.io',
  'https://platform.minimaxi.com',
  'https://platform.minimax.io',
  'https://api.minimax.cn',
  'https://api.minimax.io',
  'https://api.minimaxi.com',
])

/** One typed failure so the UI can name the step without seeing provider text. */
export class MinimaxOAuthError extends Error {
  constructor(code, message, options) {
    super(message, options)
    this.name = 'MinimaxOAuthError'
    this.code = code
  }
}

/** Restrict browser-visible login links to official MiniMax HTTPS origins. */
export function assertMinimaxAuthUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('MiniMax auth URL is invalid')
  }
  if (url.protocol !== 'https:' || !AUTH_ORIGINS.has(url.origin)
    || url.username !== '' || url.password !== '') {
    throw new Error('MiniMax auth URL must use an official MiniMax HTTPS origin')
  }
  return url.href
}

const abortError = cause => new MinimaxOAuthError('oauth/aborted', 'MiniMax authorization was cancelled', { cause })

/** Abort-aware sleep used between device-code polls. */
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    reject(abortError(signal.reason))
    return
  }
  const onAbort = () => {
    clearTimeout(timer)
    reject(abortError(signal.reason))
  }
  const timer = setTimeout(() => {
    signal?.removeEventListener('abort', onAbort)
    resolve()
  }, ms)
  signal?.addEventListener('abort', onAbort, { once: true })
})

const requestSignal = signal => signal === undefined
  ? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  : AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])

const formUrlEncode = fields => new URLSearchParams(fields).toString()

/**
 * Perform one account request and read its JSON body.
 * @param fetchImpl - transport, resolved per call so a host wrapper swap is followed.
 * @param url - absolute endpoint.
 * @param init - fetch init; headers are completed with the identity request.
 * @param signal - caller cancellation.
 * @returns the response and its parsed body (undefined when unreadable).
 */
async function requestJson(fetchImpl, url, init, signal) {
  if (signal?.aborted) throw abortError(signal.reason)
  let response
  try {
    response = await fetchImpl(url, {
      ...init,
      redirect: 'error',
      headers: {
        Accept: 'application/json',
        // Ask for an unencoded body; the decoder is the fallback, not the plan.
        'accept-encoding': 'identity',
        ...init?.headers,
      },
      signal: requestSignal(signal),
    })
  } catch (error) {
    if (signal?.aborted) throw abortError(error)
    throw new MinimaxOAuthError('oauth/network', 'MiniMax authorization could not reach the MiniMax account server', { cause: error })
  }
  const buffer = Buffer.from(await response.arrayBuffer())
  return { response, payload: decodeJsonBody(buffer, response.headers.get('content-encoding')) }
}

function readDeviceAuthorization(payload, state, now) {
  const userCode = payload?.user_code
  const verificationUri = payload?.verification_uri
  if (typeof userCode !== 'string' || userCode === ''
    || typeof verificationUri !== 'string' || verificationUri === ''
    || payload?.state !== state) {
    throw new MinimaxOAuthError('oauth/response', 'MiniMax device authorization response is missing fields')
  }
  const expiresAt = Number(payload.expired_in)
  const interval = Number(payload.interval)
  return {
    userCode,
    verificationUri,
    deadline: Number.isFinite(expiresAt) ? expiresAt : now + DEFAULT_EXPIRES_IN_MS,
    intervalMs: Number.isFinite(interval) && interval > 0 ? interval : DEFAULT_POLL_INTERVAL_MS,
  }
}

/**
 * Read a token response, keeping the previous refresh token and resource
 * origin when the server omits them.
 * @returns the credential, or undefined when a required field is missing.
 */
function readToken(payload, previous, region) {
  const access = payload?.access_token
  const refresh = typeof payload?.refresh_token === 'string' && payload.refresh_token !== ''
    ? payload.refresh_token
    : previous?.refresh
  const expires = Number(payload?.expired_in)
  if (typeof access !== 'string' || access === '' || typeof refresh !== 'string' || refresh === ''
    || !Number.isFinite(expires) || expires <= 0) {
    return undefined
  }
  const origin = minimaxApiOrigin(payload?.resource_url) ?? previous?.origin
  return {
    type: 'oauth',
    access,
    refresh,
    expires,
    region,
    ...(origin === undefined ? {} : { origin }),
  }
}

/**
 * Build the OAuth methods pi-ai's `Models` drives: `login`, `refresh`, `toAuth`.
 * @param options - transport, clock, and sleep overrides for tests.
 * @returns frozen OAuth provider methods.
 */
export function createMinimaxOAuth({
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = Date.now,
  pause = sleep,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('MiniMax OAuth requires fetch')

  const exchange = async (host, device, verifier, region, signal) => {
    const { response, payload } = await requestJson(fetchImpl, `${host}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formUrlEncode({
        grant_type: DEVICE_CODE_GRANT,
        client_id: MINIMAX_OAUTH_CLIENT_ID,
        user_code: device.userCode,
        code_verifier: verifier,
      }),
    }, signal)
    if (!response.ok) {
      const failure = new MinimaxOAuthError('oauth/exchange', `MiniMax device token request failed (status ${response.status})`)
      // Only a rate limit or a server fault is worth another poll; a rejected
      // request will be rejected the same way every time.
      failure.retryable = response.status === 429 || response.status >= 500
      throw failure
    }
    if (payload?.status === 'pending') return { kind: 'pending' }
    if (payload?.status === 'expired') {
      throw new MinimaxOAuthError('oauth/expired', 'MiniMax device authorization expired. Please restart login.')
    }
    if (payload?.status === 'success') {
      const credential = readToken(payload, undefined, region)
      if (credential === undefined) {
        throw new MinimaxOAuthError('oauth/response', 'MiniMax device token response is missing fields')
      }
      return { kind: 'token', credential }
    }
    throw new MinimaxOAuthError('oauth/exchange', 'MiniMax device authorization was refused')
  }

  const pollForToken = async (host, device, verifier, region, signal) => {
    let failures = 0
    await pause(device.intervalMs, signal)
    for (;;) {
      if (signal?.aborted) throw abortError(signal.reason)
      if (now() >= device.deadline) {
        throw new MinimaxOAuthError('oauth/expired', 'MiniMax device authorization expired. Please restart login.')
      }
      let outcome
      try {
        outcome = await exchange(host, device, verifier, region, signal)
      } catch (error) {
        const retryable = error instanceof MinimaxOAuthError && error.retryable === true
        if (!retryable || failures >= EXCHANGE_MAX_RETRIES) throw error
        failures += 1
        await pause(1000 * 2 ** (failures - 1), signal)
        continue
      }
      if (outcome.kind === 'token') return outcome.credential
      await pause(device.intervalMs, signal)
    }
  }

  return Object.freeze({
    name: 'MiniMax (subscription)',
    isSubscription: true,
    loginLabel: 'Sign in with MiniMax',

    async login(interaction) {
      const signal = interaction?.signal
      // The coordinator passes the region the user chose to sign in on.
      const region = minimaxRegionOf(interaction?.region)
      const host = minimaxRegionSite(region).accountHost
      const verifier = randomBytes(32).toString('base64url')
      const state = randomBytes(16).toString('base64url')
      const { response, payload } = await requestJson(fetchImpl, `${host}/oauth2/device/code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formUrlEncode({
          client_id: MINIMAX_OAUTH_CLIENT_ID,
          scope: SCOPE,
          code_challenge: createHash('sha256').update(verifier).digest('base64url'),
          code_challenge_method: 'S256',
          state,
        }),
      }, signal)
      if (!response.ok) {
        throw new MinimaxOAuthError('oauth/unreachable', `MiniMax device authorization failed (status ${response.status})`)
      }
      if (payload === undefined) {
        throw new MinimaxOAuthError('oauth/response', 'MiniMax device authorization response could not be read')
      }
      const device = readDeviceAuthorization(payload, state, now())
      interaction?.notify?.({
        type: 'device_code',
        userCode: device.userCode,
        verificationUri: device.verificationUri,
        intervalSeconds: Math.max(1, Math.ceil(device.intervalMs / 1000)),
        expiresInSeconds: Math.max(0, Math.round((device.deadline - now()) / 1000)),
      })
      return await pollForToken(host, device, verifier, region, signal)
    },

    async refresh(credential, signal) {
      const region = minimaxRegionOf(credential?.region)
      const host = minimaxRegionSite(region).accountHost
      let lastError
      for (let attempt = 0; attempt <= EXCHANGE_MAX_RETRIES; attempt += 1) {
        if (attempt > 0) await pause(1000 * 2 ** (attempt - 1), signal)
        const { response, payload } = await requestJson(fetchImpl, `${host}/oauth2/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: formUrlEncode({
            grant_type: 'refresh_token',
            refresh_token: credential.refresh,
            client_id: MINIMAX_OAUTH_CLIENT_ID,
          }),
        }, signal)
        if (response.ok && payload?.status === 'success') {
          const next = readToken(payload, credential, region)
          if (next === undefined) {
            throw new MinimaxOAuthError('oauth/response', 'MiniMax token refresh response is missing fields')
          }
          return next
        }
        if (response.status < 500 && response.status !== 429) {
          throw new MinimaxOAuthError('oauth/refresh-rejected', `MiniMax token refresh was refused (status ${response.status})`)
        }
        lastError = new MinimaxOAuthError('oauth/exchange', `MiniMax token refresh failed with status ${response.status}`)
      }
      throw lastError ?? new MinimaxOAuthError('oauth/exchange', 'MiniMax token refresh failed')
    },

    async toAuth(credential) {
      // pi-ai sends the request to this base URL instead of the catalog's.
      const site = minimaxRegionSite(minimaxRegionOf(credential?.region))
      const origin = minimaxApiOrigin(credential?.origin) ?? site.apiOrigin
      return {
        headers: { Authorization: `Bearer ${credential.access}` },
        baseUrl: `${origin}/anthropic`,
      }
    },
  })
}
