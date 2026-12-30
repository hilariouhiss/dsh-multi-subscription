import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import {
  DEEPSEEK_API_CHANNEL,
  DEEPSEEK_API_PROVIDER,
  DEEPSEEK_API_WALLET_SLOT_ID,
  DEEPSEEK_PROVIDER,
  DEEPSEEK_WALLET_LOCALES,
  DEEPSEEK_WALLET_NAMESPACE,
  DEEPSEEK_WALLET_ORDER,
  DEEPSEEK_WALLET_REFRESH_MS,
  DEEPSEEK_WALLET_SLOT_ID,
  formatWallet,
  formatWallets,
} from '../src/client-wallet.js'

const text = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('wallet constants, namespace and locale copy match the fixed contract', () => {
  assert.equal(DEEPSEEK_PROVIDER, 'deepseek-account')
  assert.equal(DEEPSEEK_API_PROVIDER, 'deepseek-official')
  assert.equal(DEEPSEEK_API_CHANNEL, '/deepseek-api-balance')
  assert.equal(DEEPSEEK_API_WALLET_SLOT_ID, 'deepseek-api-balance')
  assert.equal(DEEPSEEK_WALLET_SLOT_ID, 'deepseek-account-balance')
  assert.equal(DEEPSEEK_WALLET_ORDER, 19)
  assert.equal(DEEPSEEK_WALLET_REFRESH_MS, 60_000)
  assert.equal(DEEPSEEK_WALLET_NAMESPACE, 'settings.deepseekWallet')
  assert.deepEqual(Object.keys(DEEPSEEK_WALLET_LOCALES), ['zh', 'en'])
  assert.deepEqual(DEEPSEEK_WALLET_LOCALES.zh, { balanceStatus: 'DeepSeek 账户余额：{value}', apiBalanceStatus: 'DeepSeek API 余额：{value}' })
  assert.deepEqual(DEEPSEEK_WALLET_LOCALES.en, { balanceStatus: 'DeepSeek account balance: {value}', apiBalanceStatus: 'DeepSeek API balance: {value}' })
})

test('formatWallet formats CNY and USD amounts with grouping and signs', () => {
  assert.equal(formatWallet({ balance: 1234.5, currency: 'CNY' }), '¥1,234.50')
  assert.equal(formatWallet({ balance: 12.34, currency: 'USD' }), '$12.34')
  assert.equal(formatWallet({ balance: 1234567.891, currency: 'CNY' }), '¥1,234,567.89')
  assert.equal(formatWallet({ balance: 0, currency: 'CNY' }), '¥0.00')
  assert.equal(formatWallet({ balance: '0', currency: 'USD' }), '$0.00')
  assert.equal(formatWallet({ balance: -3, currency: 'CNY' }), '-¥3.00')
  assert.equal(formatWallet({ balance: -1234.5, currency: 'USD' }), '-$1,234.50')
  assert.equal(formatWallet({ balance: 0.01, currency: 'CNY' }), '¥0.01')
  assert.equal(formatWallet({ balance: 0.005, currency: 'CNY' }), '<¥0.01')
  assert.equal(formatWallet({ balance: 0.009, currency: 'USD' }), '<$0.01')
  assert.equal(formatWallet({ balance: 5, currency: 'EUR' }), '$5.00')
})

test('formatWallet returns null for missing or unreadable amounts instead of zero', () => {
  assert.equal(formatWallet(null), null)
  assert.equal(formatWallet(undefined), null)
  assert.equal(formatWallet({}), null)
  assert.equal(formatWallet({ balance: null, currency: 'CNY' }), null)
  assert.equal(formatWallet({ balance: '', currency: 'CNY' }), null)
  assert.equal(formatWallet({ balance: 'not-a-number', currency: 'CNY' }), null)
  assert.equal(formatWallet({ balance: NaN, currency: 'CNY' }), null)
  assert.equal(formatWallet({ balance: Infinity, currency: 'CNY' }), null)
  assert.equal(formatWallet({ balance: -Infinity, currency: 'CNY' }), null)
})

test('formatWallets returns null unless the answer is ready with readable rows', () => {
  assert.equal(formatWallets(null), null)
  assert.equal(formatWallets(undefined), null)
  assert.equal(formatWallets({ status: 'loading', value: [{ balance: 10, currency: 'CNY' }] }), null)
  assert.equal(formatWallets({ status: 'error' }), null)
  assert.equal(formatWallets({ status: 'ready' }), null)
  assert.equal(formatWallets({ status: 'ready', value: [], bonusWallets: [] }), null)
  assert.equal(formatWallets({
    status: 'ready',
    value: [{ balance: 'n/a', currency: 'CNY' }, { balance: null }, { balance: NaN, currency: 'CNY' }],
    bonusWallets: [{ balance: Infinity, currency: 'USD' }],
  }), null)
})

test('formatWallets shows non-zero rows and the first row when every balance is zero', () => {
  assert.equal(formatWallets({
    status: 'ready',
    value: [{ balance: 1234.5, currency: 'CNY' }, { balance: 0, currency: 'CNY' }],
    bonusWallets: [{ balance: 5.5, currency: 'USD' }],
  }), '¥1,234.50 $5.50')
  assert.equal(formatWallets({
    status: 'ready',
    value: [{ balance: 0, currency: 'CNY' }],
    bonusWallets: [{ balance: 0, currency: 'CNY' }],
  }), '¥0.00')
  assert.equal(formatWallets({
    status: 'ready',
    value: [],
    bonusWallets: [{ balance: 0, currency: 'USD' }],
  }), '$0.00')
  assert.equal(formatWallets({
    status: 'ready',
    value: [{ balance: 0, currency: 'CNY' }],
    bonusWallets: [{ balance: 3, currency: 'CNY' }, { balance: -1.5, currency: 'CNY' }],
  }), '¥3.00 -¥1.50')
  assert.equal(formatWallets({
    status: 'ready',
    value: [{ balance: 'not-a-number', currency: 'CNY' }, { balance: 10, currency: 'CNY' }],
    bonusWallets: [{ balance: 0.004, currency: 'USD' }],
  }), '¥10.00 <$0.01')
})

test('client registers account and API wallet entries with independent provider gates', async () => {
  const [client, wallet] = await Promise.all([
    text('src/client.jsx'),
    text('src/client-wallet.js'),
  ])
  assert.match(wallet, /export const DEEPSEEK_PROVIDER = 'deepseek-account'/u)
  assert.match(client, /from '\.\/client-wallet\.js'/u)
  assert.match(client, /ctx\.inject\(\['remote:account', 'accountUi'\], scope => \{/u)
  assert.match(client, /name: 'conversation\.input\.right',\s*id: 'deepseek-account-balance',\s*order: 19,\s*locale: DEEPSEEK_WALLET_NAMESPACE,\s*inject: sessionId => \(\{[\s\S]*?account: scope\.remote\.account,\s*clientMetadata,\s*t: walletT,\s*directory: walletDirectory\(ctx, sessionId\),\s*mode: 'account',\s*\}\),\s*\}, DeepSeekWallet\)/u)
  assert.match(client, /modelState\.current\?\.provider === \(api \? DEEPSEEK_API_PROVIDER : DEEPSEEK_PROVIDER\)/u)
  assert.match(client, /const clientMetadata = \(\) => scope\.accountUi\.clientMetadata\(scope\.locale\.getSnapshot\(\)\.active\)/u)
  assert.match(client, /ctx\.modelDirectories\.directoryFor\(sessionId\)\.store/u)
  assert.match(client, /catch \{\s*return EMPTY_MODEL_DIRECTORY\s*\}/u)
  assert.match(client, /const answer = await account\.getBalance\(clientMetadata\(\)\)/u)
  assert.match(client, /return answer\.ok \? answer\.value : null/u)
  assert.match(client, /if \(live\) setWallet\(next\)/u)
  assert.match(client, /\}, \[readBalance, enabled\]\)/u)
  assert.match(client, /window\.setInterval\(refresh, DEEPSEEK_WALLET_REFRESH_MS\)/u)
  assert.match(client, /ctx\.locale\.register\(DEEPSEEK_WALLET_NAMESPACE, DEEPSEEK_WALLET_LOCALES\)/u)
  assert.match(client, /if \(!enabled \|\| display === null\) return null/u)
  assert.match(client, /id: 'deepseek-api-balance'/u)
  assert.match(client, /order: DEEPSEEK_WALLET_ORDER/u)
  assert.match(client, /connection\.rpc\.call\(DEEPSEEK_API_CHANNEL, 'balance', \{\}\)/u)
  assert.match(client, /mode: 'api'/u)
  assert.match(client, /mode: 'account'/u)
  assert.match(client, /api \? 'apiBalanceStatus' : 'balanceStatus'/u)
  assert.ok(client.indexOf("id: 'deepseek-api-balance'") < client.indexOf("ctx.inject(['remote:account'"), 'API wallet does not depend on account services')
  assert.match(client, /<span className="kimiComposerUsage" role="status" aria-label=\{label\} title=\{label\}>\{display\}<\/span>/u)
})
