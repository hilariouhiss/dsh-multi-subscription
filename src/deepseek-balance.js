import { credentialRef } from '@deepseek-ai/dsh-credentials'

import { ambientFetch } from './shared-request.js'
import { badRequest, ok } from './vendor-credential.js'

export const DEEPSEEK_API_PROVIDER = 'deepseek-official'
export const DEEPSEEK_API_CHANNEL = '/deepseek-api-balance'
export const DEEPSEEK_API_CREDENTIAL_NAME = 'DEEPSEEK_API_KEY'
export const DEEPSEEK_API_BALANCE_URL = 'https://api.deepseek.com/user/balance'

const CREDENTIAL_REF = credentialRef(DEEPSEEK_API_CREDENTIAL_NAME)
const DEFAULT_TIMEOUT_MS = 15_000
const CURRENCIES = new Set(['CNY', 'USD'])

function readableAmount(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return false
  if (typeof value === 'string' && value.trim() === '') return false
  return Number.isFinite(Number(value))
}

/**
 * Project the official balance response into the existing wallet shape.
 * `total_balance` is deliberately unused: the UI shows recharge and bonus
 * rows separately. Only the two documented currencies and readable amounts
 * survive, and no other upstream field crosses the Host boundary.
 */
export function parseDeepseekBalance(payload) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null
  const rows = Array.isArray(payload.balance_infos) ? payload.balance_infos : []
  const supported = rows.filter(row => row !== null && typeof row === 'object' && !Array.isArray(row)
    && CURRENCIES.has(row.currency))
  const value = supported.filter(row => readableAmount(row.topped_up_balance)).map(row => ({
    currency: row.currency,
    balance: row.topped_up_balance,
  }))
  const bonusWallets = supported.filter(row => readableAmount(row.granted_balance)).map(row => ({
    currency: row.currency,
    balance: row.granted_balance,
  }))
  if (value.length === 0 && bonusWallets.length === 0) return null
  return { status: 'ready', value, bonusWallets }
}

/**
 * Read the balance belonging to the current DeepSeek API key. The key is
 * resolved for every read so a settings change takes effect without a
 * restart. Missing credentials and provider failures stay hidden; a caller's
 * own abort keeps its standard error identity.
 */
export function createDeepseekBalanceReader({ credentials, fetchImpl = ambientFetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('DeepSeek API balance requires fetch')
  // Registration must not touch the credential service; resolve it only on refresh.
  return Object.freeze({
    async read({ signal } = {}) {
      signal?.throwIfAborted()
      try {
        const hit = await credentials.resolve(CREDENTIAL_REF)
        const apiKey = hit?.value
        if (typeof apiKey !== 'string' || apiKey === '') return null
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const requestSignal = signal === undefined ? timeoutSignal : AbortSignal.any([signal, timeoutSignal])
        const response = await fetchImpl(DEEPSEEK_API_BALANCE_URL, {
          headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
          redirect: 'error',
          signal: requestSignal,
        })
        if (!response.ok) return null
        return parseDeepseekBalance(await response.json())
      } catch (error) {
        if (signal?.aborted) throw error
        return null
      }
    },
  })
}

/** Map the loopback balance channel onto its one read operation. */
export function createDeepseekBalanceRpcHandler(reader) {
  return async (endpoint, _payload, signal) => {
    try {
      signal?.throwIfAborted()
      if (endpoint !== 'balance') return badRequest(`unknown DeepSeek API balance endpoint: ${endpoint}`)
      return ok(await reader.read({ signal }))
    } catch (error) {
      if (signal?.aborted) throw error
      return badRequest('DeepSeek API balance request failed')
    }
  }
}
