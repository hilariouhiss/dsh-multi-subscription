import { ambientFetch, waitForSharedRequest } from './shared-request.js'

export const DEFAULT_USAGE_TTL_MS = 60_000
export const DEFAULT_USAGE_TIMEOUT_MS = 15_000

const clone = value => structuredClone(value)

/**
 * Parse a finite integer from a number or a numeric string.
 * @param value - a payload field.
 * @returns the truncated integer, or undefined.
 */
export function integerOf(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value)
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return Math.trunc(parsed)
  }
  return undefined
}

/**
 * Clamp a percentage to 0..100.
 * @param value - a used or total percentage.
 * @returns the clamped percentage.
 */
export function clampPercent(value) {
  return Math.max(0, Math.min(100, value))
}

/**
 * Round a percentage to two decimal places.
 * @param value - a percentage value.
 * @returns the rounded value.
 */
export function roundPercent(value) {
  return Math.round(value * 100) / 100
}

/**
 * Convert Unix epoch milliseconds to the ISO reset timestamp Kimi's rows use.
 * @param value - a millisecond timestamp from a vendor payload.
 * @returns the ISO string, or undefined when the value is missing or invalid.
 */
export function isoFromEpochMs(value) {
  const ms = typeof value === 'number' && Number.isFinite(value) ? value : integerOf(value)
  if (ms === undefined || ms <= 0) return undefined
  const date = new Date(ms)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

/**
 * Cached, single-flight usage reader shared by the API-key subscription
 * vendors. It keeps `createKimiUsageReader`'s cache, single-flight, timeout,
 * and cancellation behavior while letting each vendor build its own request
 * and normalize its own payload. Credentials and response bodies stay
 * host-only; every error it throws is a fixed string (apart from a caller's
 * own abort reason and the runtime's TimeoutError).
 * @param options - auth resolver, fetch, clock, cache settings, and vendor request/parse hooks.
 * @returns a host-only usage reader with `read` and `invalidate`.
 */
export function createVendorUsageReader({
  getAuth,
  fetchImpl = ambientFetch,
  now = Date.now,
  ttlMs = DEFAULT_USAGE_TTL_MS,
  timeoutMs = DEFAULT_USAGE_TIMEOUT_MS,
  notConnected,
  readError,
  request,
  parse,
  statusError,
} = {}) {
  if (typeof getAuth !== 'function') throw new Error('Subscription usage reader requires getAuth')
  if (typeof fetchImpl !== 'function') throw new Error('Subscription usage reader requires fetch')
  if (typeof request !== 'function' || typeof parse !== 'function' || typeof statusError !== 'function') {
    throw new Error('Subscription usage reader requires request, parse, and statusError')
  }
  let cached
  let inFlight
  let generation = 0

  const load = async signal => {
    signal?.throwIfAborted()
    const resolution = await getAuth()
    if (resolution === undefined) throw new Error(notConnected)
    // A vendor whose endpoint depends on the credential may name its own parser.
    const { url, headers, parse: requestParse } = request(resolution)
    const timeoutSignal = AbortSignal.timeout(timeoutMs)
    const requestSignal = signal === undefined ? timeoutSignal : AbortSignal.any([signal, timeoutSignal])
    let response
    try {
      response = await fetchImpl(url, {
        headers,
        redirect: 'error',
        signal: requestSignal,
      })
    } catch (error) {
      // A caller abort and a timeout keep their standard error identity; a
      // transport failure is replaced so no URL or upstream detail leaks.
      if (error?.name === 'TimeoutError' || signal?.aborted) throw error
      throw new Error(readError)
    }
    if (!response.ok) throw statusError(response.status)
    let payload
    try {
      payload = await response.json()
    } catch {
      throw new Error(readError)
    }
    return { ...(requestParse ?? parse)(payload), fetchedAt: now() }
  }

  return Object.freeze({
    async read({ force = false, signal } = {}) {
      signal?.throwIfAborted()
      if (!force && cached !== undefined && now() - cached.fetchedAt < ttlMs) return clone(cached)
      const createPending = requestSignal => {
        const observedGeneration = generation
        return load(requestSignal).then(value => {
          if (generation === observedGeneration) cached = value
          return value
        })
      }
      if (force) return clone(await createPending(signal))
      const pending = inFlight ?? createPending()
      if (inFlight === undefined) {
        inFlight = pending
        const clear = () => {
          if (inFlight === pending) inFlight = undefined
        }
        void pending.then(clear, clear)
      }
      return clone(await waitForSharedRequest(pending, signal))
    },
    invalidate() {
      generation += 1
      cached = undefined
    },
  })
}
