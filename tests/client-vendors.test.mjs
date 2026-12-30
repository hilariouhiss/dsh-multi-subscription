import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import {
  MINIMAX_VENDOR,
  ZCODE_VENDOR,
  apiKeySetPayload,
  formatPlanTypeLine,
  normalizePlanType,
  normalizeRegion,
} from '../src/client-vendors.js'
import { formatKimiComposerQuota, selectKimiComposerQuota } from '../src/composer-quota.js'

const text = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

const REQUIRED_KEYS = [
  'nav', 'title', 'intro', 'loading', 'connected', 'disconnected', 'methodApiKey',
  'regionTitle', 'regionHint', 'regionMainland', 'regionMainlandHint', 'regionGlobal', 'regionGlobalHint',
  'connectedRegion', 'apiKeyTitle', 'apiKeyHint', 'apiKeyPlaceholder', 'saveApiKey', 'saving',
  'logout', 'retry', 'failed', 'loadFailed', 'readyHint',
  'usageTitle', 'usageLoading', 'usageFailed', 'usageEmpty', 'refreshUsage', 'refreshingUsage',
  'remaining', 'used', 'resetAt', 'weeklyQuota', 'monthlyQuota', 'codeBreakdown', 'windowQuota',
  'minute', 'hour', 'day', 'week', 'month', 'boosterBalance', 'monthlySpend',
  'quickUsageStatus', 'planLine', 'planTypePersonal', 'planTypeTeam',
]

test('new vendor identities and slot registrations match the fixed contract', async () => {
  assert.deepEqual(
    {
      provider: ZCODE_VENDOR.provider,
      channel: ZCODE_VENDOR.channel,
      displayName: ZCODE_VENDOR.displayName,
      namespace: ZCODE_VENDOR.namespace,
      hasApiKeyMetadata: ZCODE_VENDOR.hasApiKeyMetadata,
      hasDeviceLogin: ZCODE_VENDOR.hasDeviceLogin,
    },
    {
      provider: 'zcode-subscription',
      channel: '/zcode-subscription',
      displayName: 'ZCode subscription',
      namespace: 'settings.zcodeSubscription',
      hasApiKeyMetadata: true,
      hasDeviceLogin: false,
    },
  )
  assert.deepEqual(
    {
      provider: MINIMAX_VENDOR.provider,
      channel: MINIMAX_VENDOR.channel,
      displayName: MINIMAX_VENDOR.displayName,
      namespace: MINIMAX_VENDOR.namespace,
      hasApiKeyMetadata: MINIMAX_VENDOR.hasApiKeyMetadata,
      hasDeviceLogin: MINIMAX_VENDOR.hasDeviceLogin,
    },
    {
      provider: 'minimax-subscription',
      channel: '/minimax-subscription',
      displayName: 'MiniMax subscription',
      namespace: 'settings.minimaxSubscription',
      hasApiKeyMetadata: false,
      hasDeviceLogin: true,
    },
  )
  const client = await text('src/client.jsx')
  assert.match(client, /const NS = 'settings\.kimiSubscription'/u)
  assert.match(client, /id: 'kimi-subscription',\s*order: 16,[\s\S]*?locale: NS,[\s\S]*?\}, KimiSection\)/u)
  assert.match(client, /id: 'kimi-subscription-usage',\s*order: 16,[\s\S]*?locale: NS,[\s\S]*?\}, KimiComposerUsage\)/u)
  assert.match(client, /name: 'settings\.section',\s*id: 'zcode-subscription',\s*order: 17,\s*label: \(\) => zcodeT\('nav'\),\s*locale: ZCODE_VENDOR\.namespace,\s*inject: \(\) => \(\{ rpc: connection\.rpc, t: zcodeT, vendor: ZCODE_VENDOR \}\),\s*\}, VendorSection\)/u)
  assert.match(client, /name: 'conversation\.input\.right',\s*id: 'zcode-subscription-usage',\s*order: 17,\s*locale: ZCODE_VENDOR\.namespace,\s*inject: sessionId => \(\{[\s\S]*?vendor: ZCODE_VENDOR,\s*\}\),\s*\}, VendorComposerUsage\)/u)
  assert.match(client, /name: 'settings\.section',\s*id: 'minimax-subscription',\s*order: 18,\s*label: \(\) => minimaxT\('nav'\),\s*locale: MINIMAX_VENDOR\.namespace,\s*inject: \(\) => \(\{ rpc: connection\.rpc, t: minimaxT, vendor: MINIMAX_VENDOR \}\),\s*\}, VendorSection\)/u)
  assert.match(client, /name: 'conversation\.input\.right',\s*id: 'minimax-subscription-usage',\s*order: 18,\s*locale: MINIMAX_VENDOR\.namespace,\s*inject: sessionId => \(\{[\s\S]*?vendor: MINIMAX_VENDOR,\s*\}\),\s*\}, VendorComposerUsage\)/u)
  assert.match(client, /ctx\.locale\.register\(ZCODE_VENDOR\.namespace, ZCODE_VENDOR\.locales\)/u)
  assert.match(client, /ctx\.locale\.register\(MINIMAX_VENDOR\.namespace, MINIMAX_VENDOR\.locales\)/u)
})

test('new locale namespaces provide complete zh and en copy with vendor-specific hints', () => {
  const brands = new Map([[ZCODE_VENDOR, 'ZCode'], [MINIMAX_VENDOR, 'MiniMax']])
  for (const vendor of [ZCODE_VENDOR, MINIMAX_VENDOR]) {
    assert.deepEqual(Object.keys(vendor.locales), ['zh', 'en'])
    for (const language of ['zh', 'en']) {
      const copy = vendor.locales[language]
      for (const key of REQUIRED_KEYS) {
        assert.equal(typeof copy[key], 'string', `${vendor.provider} ${language} ${key}`)
        assert.ok(copy[key].length > 0, `${vendor.provider} ${language} ${key} is empty`)
      }
      assert.ok(copy.quickUsageStatus.includes('{value}'), `${vendor.provider} ${language} quick usage placeholder`)
      assert.ok(copy.quickUsageStatus.includes(brands.get(vendor)), `${vendor.provider} ${language} quick usage names the vendor`)
      assert.ok(copy.connectedRegion.includes('{region}'), `${vendor.provider} ${language} region placeholder`)
      assert.ok(copy.planLine.includes('{plan}'), `${vendor.provider} ${language} plan placeholder`)
      assert.ok(copy.windowQuota.includes('{duration}') && copy.windowQuota.includes('{unit}'), `${vendor.provider} ${language} window placeholders`)
      assert.ok(copy.codeBreakdown.includes('{code}') && copy.codeBreakdown.includes('{kimi}'), `${vendor.provider} ${language} breakdown placeholders`)
      assert.ok(copy.readyHint.includes(vendor.displayName), `${vendor.provider} ${language} names the model group`)
      assert.ok(copy.intro.includes(vendor.displayName), `${vendor.provider} ${language} intro names the model group`)
    }
  }
  for (const language of ['zh', 'en']) {
    const zcode = ZCODE_VENDOR.locales[language]
    assert.match(zcode.apiKeyHint, /GLM Coding Plan/u)
    assert.match(zcode.zcodeHeadersHint, /bigmodel\.cn/u)
    assert.match(zcode.zcodeHeadersHint, language === 'zh' ? /请求头/u : /request headers/u)
    for (const key of ['zcodeHeadersTitle', 'organizationTitle', 'organizationPlaceholder', 'projectTitle', 'projectPlaceholder', 'planTypeTitle', 'planTypeUnset']) {
      assert.ok(typeof zcode[key] === 'string' && zcode[key].length > 0, `zcode ${language} ${key}`)
    }
    assert.match(zcode.planTypePersonal, /1/u)
    assert.match(zcode.planTypePersonal, language === 'zh' ? /个人/u : /Personal/u)
    assert.match(zcode.planTypeTeam, /2/u)
    assert.match(zcode.planTypeTeam, language === 'zh' ? /团队/u : /Team/u)
    const minimax = MINIMAX_VENDOR.locales[language]
    assert.match(minimax.apiKeyHint, /M Plan/u)
    assert.match(minimax.intro, /M Plan/u)
    assert.match(minimax.intro, /Token Plan/u)
    assert.equal('zcodeHeadersHint' in minimax, false)
    assert.equal('organizationLine' in minimax, false)
    for (const key of ['methodOauth', 'or', 'deviceLogin', 'deviceHint', 'openLogin', 'waiting', 'cancel', 'failedDenied', 'failedExpired', 'failedExchange', 'failedResponse', 'failedNetwork', 'failedUnreachable']) {
      assert.ok(typeof minimax[key] === 'string' && minimax[key].length > 0, `minimax ${language} ${key}`)
      assert.equal(key in zcode, false, `zcode ${language} must not offer ${key}`)
    }
  }
})

test('api-key/set payload is trimmed, region-normalized and scoped to ZCode metadata', () => {
  assert.deepEqual(
    apiKeySetPayload(ZCODE_VENDOR, { apiKey: '  secret  ', region: 'global', organization: ' org-1 ', project: ' proj-1 ', planType: 2 }),
    { apiKey: 'secret', region: 'global', organization: 'org-1', project: 'proj-1', planType: 2 },
  )
  assert.deepEqual(apiKeySetPayload(ZCODE_VENDOR, { apiKey: 'key' }), { apiKey: 'key', region: 'mainland-cn' })
  assert.deepEqual(
    apiKeySetPayload(ZCODE_VENDOR, { apiKey: 'key', region: 'somewhere', organization: '   ', project: '', planType: 3 }),
    { apiKey: 'key', region: 'mainland-cn' },
  )
  assert.deepEqual(
    apiKeySetPayload(ZCODE_VENDOR, { apiKey: 'key', region: 'mainland-cn', planType: '1' }),
    { apiKey: 'key', region: 'mainland-cn' },
  )
  assert.deepEqual(
    apiKeySetPayload(MINIMAX_VENDOR, { apiKey: ' key ', region: 'mainland-cn', organization: 'org-1', project: 'proj-1', planType: 2 }),
    { apiKey: 'key', region: 'mainland-cn' },
  )
  assert.deepEqual(
    apiKeySetPayload(MINIMAX_VENDOR, { apiKey: 'key', region: 'global' }),
    { apiKey: 'key', region: 'global' },
  )
  assert.equal(normalizeRegion('global'), 'global')
  assert.equal(normalizeRegion('elsewhere'), 'mainland-cn')
  assert.equal(normalizePlanType(1), 1)
  assert.equal(normalizePlanType(2), 2)
  assert.equal(normalizePlanType(3), undefined)
  assert.equal(normalizePlanType('1'), undefined)
})

test('plan level is rendered only for known ZCode plan types', () => {
  const t = key => ({ planLine: 'Plan: {plan}', planTypePersonal: '1 · Personal', planTypeTeam: '2 · Team' }[key] ?? key)
  assert.equal(formatPlanTypeLine(1, t), 'Plan: 1 · Personal')
  assert.equal(formatPlanTypeLine(2, t), 'Plan: 2 · Team')
  assert.equal(formatPlanTypeLine(undefined, t), undefined)
  assert.equal(formatPlanTypeLine(3, t), undefined)
})

test('vendor section gates account sign-in by vendor and never exposes credentials', async () => {
  const client = await text('src/client.jsx')
  const start = client.indexOf('function VendorSection')
  const end = client.indexOf('function KimiSection')
  assert.ok(start > 0 && end > start)
  const section = client.slice(start, end)
  assert.match(section, /call\('status'\)/u)
  assert.match(section, /call\('api-key\/set', apiKeySetPayload\(vendor, \{ apiKey: value, region, organization, project, planType \}\)\)/u)
  assert.match(section, /call\('logout'\)/u)
  assert.match(section, /type="password"/u)
  assert.match(section, /vendor\.hasApiKeyMetadata \?/u)
  assert.match(section, /setError\('failed'\)/u)
  assert.match(section, /t\(failureText\)/u)
  assert.match(section, /vendor\.hasDeviceLogin/u)
  assert.match(section, /call\('login\/start', \{ region \}\)/u)
  assert.match(section, /call\('login\/status', \{ id: flow.id \}\)/u)
  assert.match(section, /call\('login\/cancel', \{ id: flow.id \}\)/u)
  assert.match(section, /readLoginProgress/u)
  assert.match(section, /flow\.deviceCode\?\.userCode/u)
  assert.match(section, /flow\.deviceCode\?\.verificationUri/u)
  assert.match(section, /account\?\.method === 'oauth' \? t\('methodOauth'\) : t\('methodApiKey'\)/u)
  assert.doesNotMatch(section, /\.message\b/u)
  assert.match(section, /<UsageCard call=\{call\} t=\{t\} planLabel=\{planLabel\} \/>/u)
  assert.match(section, /formatPlanTypeLine\(account\?\.planType, t\)/u)
  assert.doesNotMatch(client, /console\.|localStorage|sessionStorage|accessToken|refreshToken/u)
})

test('vendor composer entries gate on the selected provider and reuse the shared quick-usage loop', async () => {
  const client = await text('src/client.jsx')
  const start = client.indexOf('function VendorComposerUsage')
  const end = client.indexOf('/** One labelled radio option')
  assert.ok(start > 0 && end > start)
  const composer = client.slice(start, end)
  assert.match(composer, /modelState\.current\?\.provider === vendor\.provider/u)
  assert.match(composer, /useQuickUsage\(rpc, enabled, vendor\.channel\)/u)
  assert.match(composer, /formatKimiComposerQuota\(quota\)/u)
  assert.match(composer, /t\('quickUsageStatus'\)\.replace\('\{value\}', display\)/u)
  assert.match(composer, /quota\.fiveHour\?\.resetAt/u)
  assert.match(composer, /quota\.sevenDay\?\.resetAt/u)
  assert.match(composer, /quota\.monthly\?\.resetAt/u)
  assert.match(composer, /title=\{title\}/u)
  const quickStart = client.indexOf('function useQuickUsage')
  const quickEnd = client.indexOf('function KimiComposerUsage')
  assert.ok(quickStart > 0 && quickEnd > quickStart)
  const quick = client.slice(quickStart, quickEnd)
  assert.match(quick, /rpc\.call\(channel, 'status', \{\}\)/u)
  assert.match(quick, /rpc\.call\(channel, 'usage', \{ force: false \}\)/u)
  assert.match(quick, /window\.setInterval\(refresh, QUICK_USAGE_REFRESH_MS\)/u)
  assert.match(quick, /window\.addEventListener\(QUICK_USAGE_REFRESH_EVENT, refresh\)/u)
  assert.match(quick, /selectKimiComposerQuota\(usage\)/u)
  assert.match(client, /const QUICK_USAGE_REFRESH_MS = 60_000/u)
  assert.match(client, /const QUICK_USAGE_REFRESH_EVENT = 'dsh-kimi-subscription:refresh-quick-usage'/u)
  const usage = {
    summary: null,
    limits: [
      { name: '5-hour', window: { duration: 5, unit: 'hour' }, used: 25, limit: 100, remaining: 75, remainingPercent: 75, resetAt: '2026-12-30T18:00:00Z' },
      { name: '7-day', window: { duration: 7, unit: 'day' }, used: 50, limit: 100, remaining: 50, remainingPercent: 50, resetAt: '2027-01-05T00:00:00Z' },
      { name: 'Monthly', window: { duration: 1, unit: 'month' }, used: 20, limit: 100, remaining: 80, remainingPercent: 80, resetAt: '2027-01-25T00:00:00Z' },
    ],
    extraUsage: null,
    fetchedAt: '2026-12-30T15:00:00Z',
  }
  const quota = selectKimiComposerQuota(usage)
  assert.equal(formatKimiComposerQuota(quota), '5h 75%　7d 50%　mo 80%')
  assert.equal(quota.fiveHour.resetAt, '2026-12-30T18:00:00Z')
})
