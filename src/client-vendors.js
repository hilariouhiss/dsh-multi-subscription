// Vendor identities, locale copy and pure payload helpers for the added
// subscription vendors. The browser UI and the client tests import this module.

const baseZh = {
  loading: '正在读取连接状态…',
  connected: '已连接',
  disconnected: '未连接',
  methodApiKey: '订阅 API Key',
  regionTitle: '服务站点',
  regionHint: '选择开通订阅的站点。API Key 和用量请求都发往所选站点；连接后要换站点，请先断开再重新连接。',
  connectedRegion: '服务站点：{region}',
  apiKeyTitle: '订阅 API Key',
  saveApiKey: '连接',
  saving: '连接中…',
  logout: '断开连接',
  retry: '重试',
  failed: '操作失败，请重试。',
  planLine: '套餐级别：{plan}',
  planTypePersonal: '1 · 个人',
  planTypeTeam: '2 · 团队',
}

const baseEn = {
  loading: 'Reading connection status…',
  connected: 'Connected',
  disconnected: 'Not connected',
  methodApiKey: 'Subscription API key',
  regionTitle: 'Site',
  regionHint: 'Choose the site where your subscription is registered. The API key and usage requests both go to that site; to change sites later, disconnect and connect again.',
  connectedRegion: 'Site: {region}',
  apiKeyTitle: 'Subscription API key',
  saveApiKey: 'Connect',
  saving: 'Connecting…',
  logout: 'Disconnect',
  retry: 'Retry',
  failed: 'The operation failed. Try again.',
  planLine: 'Plan: {plan}',
  planTypePersonal: '1 · Personal',
  planTypeTeam: '2 · Team',
}

const usageZh = {
  usageTitle: '订阅余量',
  usageLoading: '正在读取余量…',
  usageFailed: '无法读取订阅余量。',
  usageEmpty: '当前账号没有返回可显示的余量信息。',
  refreshUsage: '刷新余量',
  refreshingUsage: '刷新中…',
  remaining: '剩余',
  used: '已使用',
  resetAt: '重置时间',
  weeklyQuota: '每周额度',
  monthlyQuota: '每月额度',
  codeBreakdown: 'Code 已用 {code}% · 其他已用 {kimi}%',
  windowQuota: '{duration} {unit}额度',
  minute: '分钟',
  hour: '小时',
  day: '天',
  week: '周',
  month: '个月',
  boosterBalance: '加量包余额',
  monthlySpend: '本月已用',
}

const usageEn = {
  usageTitle: 'Subscription usage',
  usageLoading: 'Reading usage…',
  usageFailed: 'Could not read subscription usage.',
  usageEmpty: 'This account did not return any displayable usage information.',
  refreshUsage: 'Refresh usage',
  refreshingUsage: 'Refreshing…',
  remaining: 'Remaining',
  used: 'Used',
  resetAt: 'Resets',
  weeklyQuota: 'Weekly quota',
  monthlyQuota: 'Monthly quota',
  codeBreakdown: 'Code {code}% used · Other {kimi}% used',
  windowQuota: '{duration} {unit} quota',
  minute: 'minute',
  hour: 'hour',
  day: 'day',
  week: 'week',
  month: 'month',
  boosterBalance: 'Booster balance',
  monthlySpend: 'Used this month',
}

const zcodeZh = {
  ...baseZh,
  ...usageZh,
  nav: 'ZCode 订阅',
  title: 'ZCode 订阅',
  intro: '使用 Z.AI / 智谱 BigModel 的 GLM Coding Plan 订阅，不会与按量计费的 API Key 混用。模型会显示在 ZCode subscription 分组。',
  regionTitle: 'ZCode 站点',
  regionMainland: '国内站 · bigmodel.cn',
  regionMainlandHint: '使用智谱 BigModel（国内站）的 GLM Coding Plan。',
  regionGlobal: '国际站 · z.ai',
  regionGlobalHint: '使用 Z.AI（国际站）的 GLM Coding Plan。',
  apiKeyHint: '请使用 GLM Coding Plan 的 API Key，不要填写按量计费的 API Key。',
  apiKeyPlaceholder: '粘贴 ZCode 订阅 API Key',
  readyHint: '现在可在模型选择器的 ZCode subscription 分组中选择订阅模型。',
  loadFailed: '无法读取 ZCode 订阅状态。',
  quickUsageStatus: 'ZCode 订阅余量：{value}',
  organizationLine: '组织：{value}',
  projectLine: '项目：{value}',
  zcodeHeadersTitle: '用量页面请求头（可选）',
  zcodeHeadersHint: '组织、项目和套餐级别为可选项，可从 bigmodel.cn 用量页面的请求头中获取。',
  organizationTitle: '组织（可选）',
  organizationPlaceholder: '组织（来自请求头，可选）',
  projectTitle: '项目（可选）',
  projectPlaceholder: '项目（来自请求头，可选）',
  planTypeTitle: '套餐级别（可选）',
  planTypeUnset: '不指定',
}

const zcodeEn = {
  ...baseEn,
  ...usageEn,
  nav: 'ZCode subscription',
  title: 'ZCode subscription',
  intro: 'Use a Z.AI / BigModel GLM Coding Plan subscription without mixing it with pay-as-you-go API keys. Models appear under ZCode subscription.',
  regionTitle: 'ZCode site',
  regionMainland: 'China · bigmodel.cn',
  regionMainlandHint: 'Use a GLM Coding Plan from Zhipu BigModel (China site).',
  regionGlobal: 'International · z.ai',
  regionGlobalHint: 'Use a GLM Coding Plan from Z.AI (international site).',
  apiKeyHint: 'Use your GLM Coding Plan API key, not a pay-as-you-go API key.',
  apiKeyPlaceholder: 'Paste a ZCode subscription API key',
  readyHint: 'You can now select a subscription model from the ZCode subscription group.',
  loadFailed: 'Could not read ZCode subscription status.',
  quickUsageStatus: 'ZCode subscription usage: {value}',
  organizationLine: 'Organization: {value}',
  projectLine: 'Project: {value}',
  zcodeHeadersTitle: 'Usage page headers (optional)',
  zcodeHeadersHint: 'Organization, project and plan type are optional; they can be read from the request headers of the bigmodel.cn usage page.',
  organizationTitle: 'Organization (optional)',
  organizationPlaceholder: 'Organization from request headers (optional)',
  projectTitle: 'Project (optional)',
  projectPlaceholder: 'Project from request headers (optional)',
  planTypeTitle: 'Plan type (optional)',
  planTypeUnset: 'Not specified',
}

// Account sign-in copy, for the vendors that offer it.
const deviceZh = {
  methodOauth: 'MiniMax 账号设备登录',
  or: '或者',
  deviceLogin: '使用 MiniMax 账号登录',
  deviceHint: '在 MiniMax 登录页确认此设备代码：',
  openLogin: '打开 MiniMax 登录页',
  waiting: '正在等待登录完成…',
  cancel: '取消',
  failedDenied: 'MiniMax 拒绝了本次授权。请确认该账号的订阅有效，然后重试。',
  failedExpired: '设备码已过期，请重新发起登录。',
  failedExchange: 'MiniMax 未能签发登录令牌，请稍后重试。',
  failedResponse: 'MiniMax 返回的登录响应不完整，请重试。',
  failedNetwork: '无法连接 MiniMax 授权服务，请检查网络或代理设置。',
  failedUnreachable: 'MiniMax 授权服务返回异常，请稍后重试。',
}

const deviceEn = {
  methodOauth: 'MiniMax account device sign-in',
  or: 'or',
  deviceLogin: 'Sign in with MiniMax account',
  deviceHint: 'Confirm this device code on the MiniMax sign-in page:',
  openLogin: 'Open MiniMax sign-in',
  waiting: 'Waiting for sign-in to finish…',
  cancel: 'Cancel',
  failedDenied: 'MiniMax denied this authorization. Check that the account has an active subscription, then retry.',
  failedExpired: 'The device code expired. Start the sign-in again.',
  failedExchange: 'MiniMax did not issue a sign-in token. Try again shortly.',
  failedResponse: 'MiniMax returned an incomplete sign-in response. Try again.',
  failedNetwork: 'Could not reach the MiniMax authorization service. Check your network or proxy settings.',
  failedUnreachable: 'The MiniMax authorization service returned an error. Try again shortly.',
}

const minimaxZh = {
  ...baseZh,
  ...usageZh,
  ...deviceZh,
  nav: 'MiniMax 订阅',
  title: 'MiniMax 订阅',
  intro: '使用 MiniMax M Plan（原 Token Plan）订阅，不会与按量计费的 API Key 混用。模型会显示在 MiniMax subscription 分组。',
  regionTitle: 'MiniMax 站点',
  regionHint: '选择开通订阅的站点。API Key 和账号登录都连接到所选站点；连接后要换站点，请先断开再重新连接。',
  regionMainland: '国内站 · minimax.cn',
  regionMainlandHint: '使用 MiniMax 国内开放平台的 M Plan（原 Token Plan）；账号登录使用 account.minimaxi.com。',
  regionGlobal: '国际站 · minimax.io',
  regionGlobalHint: '使用 MiniMax 国际开放平台的 M Plan（原 Token Plan）；账号登录使用 account.minimax.io。',
  apiKeyHint: '请使用 MiniMax M Plan（原 Token Plan）的 API Key，不要填写按量计费的 API Key。',
  apiKeyPlaceholder: '粘贴 MiniMax 订阅 API Key',
  readyHint: '现在可在模型选择器的 MiniMax subscription 分组中选择订阅模型。',
  loadFailed: '无法读取 MiniMax 订阅状态。',
  quickUsageStatus: 'MiniMax 订阅余量：{value}',
}

const minimaxEn = {
  ...baseEn,
  ...usageEn,
  ...deviceEn,
  nav: 'MiniMax subscription',
  title: 'MiniMax subscription',
  intro: 'Use a MiniMax M Plan (formerly Token Plan) subscription without mixing it with pay-as-you-go API keys. Models appear under MiniMax subscription.',
  regionTitle: 'MiniMax site',
  regionHint: 'Choose the site where your subscription is registered. The API key and account sign-in both connect to that site; to change sites later, disconnect and connect again.',
  regionMainland: 'China · minimax.cn',
  regionMainlandHint: 'Use an M Plan (formerly Token Plan) from MiniMax’s China platform; account sign-in uses account.minimaxi.com.',
  regionGlobal: 'International · minimax.io',
  regionGlobalHint: 'Use an M Plan (formerly Token Plan) from MiniMax’s international platform; account sign-in uses account.minimax.io.',
  apiKeyHint: 'Use your MiniMax M Plan (formerly Token Plan) API key, not a pay-as-you-go API key.',
  apiKeyPlaceholder: 'Paste a MiniMax subscription API key',
  readyHint: 'You can now select a subscription model from the MiniMax subscription group.',
  loadFailed: 'Could not read MiniMax subscription status.',
  quickUsageStatus: 'MiniMax subscription usage: {value}',
}

export const ZCODE_VENDOR = Object.freeze({
  provider: 'zcode-subscription',
  channel: '/zcode-subscription',
  displayName: 'ZCode subscription',
  namespace: 'settings.zcodeSubscription',
  hasApiKeyMetadata: true,
  hasDeviceLogin: false,
  locales: Object.freeze({ zh: zcodeZh, en: zcodeEn }),
})

export const MINIMAX_VENDOR = Object.freeze({
  provider: 'minimax-subscription',
  channel: '/minimax-subscription',
  displayName: 'MiniMax subscription',
  namespace: 'settings.minimaxSubscription',
  hasApiKeyMetadata: false,
  hasDeviceLogin: true,
  locales: Object.freeze({ zh: minimaxZh, en: minimaxEn }),
})

const REGIONS = new Set(['mainland-cn', 'global'])

/** Coerce a region to one of the host’s two site IDs. */
export function normalizeRegion(region) {
  return REGIONS.has(region) ? region : 'mainland-cn'
}

/** Coerce a plan type to the host’s 1 (personal) or 2 (team), or undefined. */
export function normalizePlanType(planType) {
  return planType === 1 || planType === 2 ? planType : undefined
}

/** Build the `api-key/set` payload; MiniMax ignores the ZCode header fields. */
export function apiKeySetPayload(vendor, fields = {}) {
  const payload = {
    apiKey: typeof fields.apiKey === 'string' ? fields.apiKey.trim() : '',
    region: normalizeRegion(fields.region),
  }
  if (vendor.hasApiKeyMetadata !== true) return payload
  const organization = typeof fields.organization === 'string' ? fields.organization.trim() : ''
  if (organization !== '') payload.organization = organization
  const project = typeof fields.project === 'string' ? fields.project.trim() : ''
  if (project !== '') payload.project = project
  const planType = normalizePlanType(fields.planType)
  if (planType !== undefined) payload.planType = planType
  return payload
}

/** Render the localized plan-level line, or undefined when no plan is known. */
export function formatPlanTypeLine(planType, t) {
  const plan = normalizePlanType(planType)
  if (plan === undefined) return undefined
  return t('planLine').replace('{plan}', t(plan === 1 ? 'planTypePersonal' : 'planTypeTeam'))
}
