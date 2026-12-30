// Pure formatting, copy and slot constants for the DeepSeek account and API wallets
// balance beside the composer. The browser UI and the client tests import
// this module without loading React or the DSH host.

export const DEEPSEEK_PROVIDER = 'deepseek-account'
export const DEEPSEEK_API_PROVIDER = 'deepseek-official'
export const DEEPSEEK_API_CHANNEL = '/deepseek-api-balance'
export const DEEPSEEK_API_WALLET_SLOT_ID = 'deepseek-api-balance'
export const DEEPSEEK_WALLET_SLOT_ID = 'deepseek-account-balance'
export const DEEPSEEK_WALLET_ORDER = 19
export const DEEPSEEK_WALLET_REFRESH_MS = 60_000

export const DEEPSEEK_WALLET_NAMESPACE = 'settings.deepseekWallet'
export const DEEPSEEK_WALLET_LOCALES = Object.freeze({
  zh: Object.freeze({
    balanceStatus: 'DeepSeek 账户余额：{value}',
    apiBalanceStatus: 'DeepSeek API 余额：{value}',
  }),
  en: Object.freeze({
    balanceStatus: 'DeepSeek account balance: {value}',
    apiBalanceStatus: 'DeepSeek API balance: {value}',
  }),
})
export const DEEPSEEK_WALLET_COPY = DEEPSEEK_WALLET_LOCALES

/** Parse a reported amount, treating a missing or blank value as unreadable. */
function readableAmount(wallet) {
  const raw = wallet?.balance
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string' && raw.trim() === '') return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

/** Format one wallet row as a signed currency amount, or null when unreadable. */
export function formatWallet(wallet) {
  const value = readableAmount(wallet)
  if (value === null) return null
  const symbol = wallet?.currency === 'CNY' ? '¥' : '$'
  if (value > 0 && value < 0.01) return `<${symbol}0.01`
  const amount = Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return `${value < 0 ? '-' : ''}${symbol}${amount}`
}

/** Format the ready wallet answer, showing non-zero rows or the first zero row. */
export function formatWallets(balance) {
  if (balance?.status !== 'ready') return null
  const rows = [
    ...(Array.isArray(balance.value) ? balance.value : []),
    ...(Array.isArray(balance.bonusWallets) ? balance.bonusWallets : []),
  ].filter(row => readableAmount(row) !== null)
  if (rows.length === 0) return null
  const nonZero = rows.filter(row => readableAmount(row) !== 0)
  const shown = nonZero.length > 0 ? nonZero : rows.slice(0, 1)
  return shown.map(formatWallet).join(' ')
}
