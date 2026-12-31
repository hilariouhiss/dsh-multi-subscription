# Kimi 订阅使用指南

[返回项目首页](../README.md) · **简体中文** · [English](guide.en.md)

本指南补充安装、权限、搜索与排障细节。快速上手请先看 [README](../README.md#安装)。

## 安装与兼容性

本仓库的 DSH peer 声明为 `>=0.1.1-rc.2 <0.5.0-0`；已记录的验证版本、依赖版本与验证范围见 [compatibility.json](../compatibility.json) 和 [package.json](../package.json)。兼容范围不代表其中每个版本都经过完整 GUI、登录和真实模型调用验证。

**升级 DSH 后找不到 Kimi 订阅？** DSH 0.4.0-rc.1 需要插件 v0.1.0 或更高版本，DSH 0.3 需要 v1.7.0 或更高版本。版本过低时，DSH 会在启动时跳过插件。请在桌面应用的**插件**页安装 `dsh-multi-subscription@0.1.0`，完整退出并重启 DSH，再打开**设置 → Kimi 订阅**。

**桌面应用（唯一支持的方式）：** 打开桌面应用的**插件**页，点击**添加插件**，在**包名或地址**中填入 `dsh-multi-subscription`，在**安装源**中选择**官方源**，然后点击**安装**。同一个输入框也接受 GitHub 仓库地址和本机插件目录的绝对路径。

安装完成后**手动重启桌面应用**；应用自身会提示「更改将在下次启动生效」。

需要可重复安装时，在同一个输入框中把版本一起写上（版本号换成你要的）：

```text
dsh-multi-subscription@0.1.0
```

从 [GitHub Releases](https://github.com/hilariouhiss/dsh-multi-subscription/releases/latest) 下载 `dsh-multi-subscription-0.1.0.tgz` 后，也可以改用该文件的绝对路径安装，适合离线或审计场景。

**其它 profile（例如自建 profile）：** `dsh plugin --profile <name> add dsh-multi-subscription@latest` 仍可用于非桌面 profile。**不要**对 `desktop` 使用它：CLI 会直接拒绝（`profile "desktop" is managed exclusively by the Electron application`），请改用上面的插件页。

插件页只列出当前部署中存在的 profile；如果提示「本部署没有可管理的 profile」，说明 profile 尚未就绪，应先在桌面应用中完成初始化。分享诊断信息前请检查并隐藏个人路径和敏感配置，不要公开整份配置。

本 fork 在 Kimi 订阅之外还提供 **设置 → ZCode 订阅** 与 **设置 → MiniMax 订阅**。ZCode 仅支持订阅 API Key；MiniMax 支持订阅 API Key 和账号设备登录。安装、重启与 profile 限制与上文相同；两者的站点、模型分组和额度说明见下文。

## 登录与凭据

在 **设置 → Kimi 订阅** 中，先选服务站点，再选择 Kimi Code 订阅 API Key 或设备登录。前者应来自 Kimi Code 控制台，后者按页面提示完成官方授权。

Kimi Code 有两个站点，会员开在哪个站点就选哪个。国内站的订阅服务在 `https://api.kimi.com/coding`，账号登录走 `https://auth.kimi.com`；国际站分别是 `https://api.kimi.ai/coding` 和 `https://auth.kimi.ai`。两站的 API 地址见 [Kimi Code 文档](https://www.kimi.com/code/docs/kimi-code/models.html)，授权服务器见官方客户端 [kimi-code](https://github.com/MoonshotAI/kimi-code) 的地区配置。

站点和凭据保存在一起，与官方客户端的做法相同：模型请求、网页搜索、额度读取和 OAuth 刷新都发往连接时选定的站点，令牌只回签发它的授权服务器刷新。插件不会自动探测站点，也不会在一个站点失败后改试另一个。要换站点，先断开再重新连接。加入站点选择之前保存的连接都属于国内站，升级后不变。

两个站点都与 `api.moonshot.ai` / `api.moonshot.cn` 的按量计费 Open Platform 不同，凭据与额度不能混用。项目不会静默读取环境中的 Open Platform 密钥作为备用。

API Key 和 OAuth 凭据由 DSH Host 的凭据服务管理。OAuth 支持自动刷新，但账号撤销授权、登录失效或网络异常仍可能要求重新登录；不要把自动刷新理解为永不掉线。安全边界见 [SECURITY.md](../SECURITY.md)。

**ZCode 订阅。** 在 **设置 → ZCode 订阅** 中，先选 **ZCode 站点**：**国内站 · bigmodel.cn**（默认）或 **国际站 · z.ai**，再填入 GLM Coding Plan 的**订阅 API Key**（不是按量计费的 API Key）并点击**连接**。模型 API 分别为 `https://open.bigmodel.cn/api/coding/paas/v4` 与 `https://api.z.ai/api/coding/paas/v4`，额度接口分别为 `https://open.bigmodel.cn/api/monitor/usage/quota/limit` 与 `https://api.z.ai/api/monitor/usage/quota/limit`。站点保存在凭据中，模型和额度请求都发往所选站点；要换站点，先断开再重新连接。

「用量页面请求头（可选）」中的**组织**、**项目**和**套餐级别**是 BigModel 团队套餐所需的可选字段，可从 `bigmodel.cn` 用量页面的请求头中获取。套餐级别可选 `1`（个人）或 `2`（团队）。只有组织和项目同时保存时，额度请求才会发送 `bigmodel-organization`、`bigmodel-project` 请求头和 `?type=` 查询参数；只填其中一项时三者都不会发送。两者都填写且未指定套餐级别时，按 `2`（团队）查询。

**MiniMax 订阅。** 在 **设置 → MiniMax 订阅** 中，先选 **MiniMax 站点**：国内站（默认）或国际站，再填入 MiniMax M Plan（原 Token Plan）的**订阅 API Key** 并点击**连接**，或点击**使用 MiniMax 账号登录**完成设备授权。账号登录国内站走 `https://account.minimaxi.com`，国际站走 `https://account.minimax.io`，使用 MiniMax 官方 CLI 的公开客户端、PKCE S256 和 `openid profile coding_plan` scope。访问令牌到期前会自动刷新并保存轮换后的令牌；刷新被拒绝时需要重新登录。

API Key 的模型 API 国内站为 `https://api.minimax.cn/anthropic`、国际站为 `https://api.minimax.io/anthropic`，额度接口为对应站点的 `/backend/account/token_plan/remains_percent`。账号登录的模型与额度请求使用授权服务器下发的 `resource_url`，但只接受 `api.minimax.cn`、`api.minimax.io`、`api.minimaxi.com` 这三个 HTTPS 主机，其他值回退到所选站点的主机；账号登录的额度接口为 `/v1/token_plan/remains`。两种凭据都以 `Authorization: Bearer` 发送。要换站点先断开再重新连接。

## 模型与订阅权限

模型目录来自 DSH 使用的 pi-ai Kimi Code provider。测试覆盖的 pi-ai `1.1.0`、`1.3.0`、`1.9.0` 和 `1.11.0` 都包含 `k3`、`k3-256k`、`kimi-for-coding` 和 `kimi-for-coding-highspeed`。`1.9.0` 和 `1.11.0` 还自带 K3.1 Pro 和 K3.1 Pro Highspeed，插件保留这两项，只补充 K3.2 Flash。

插件按 [Kimi Code 模型文档](https://www.kimi.com/code/docs/kimi-code/models.html) 在 `k3` 前依次补齐 **Kimi K3.2 Flash**（`k3.2-flash`）、**Kimi K3.1 Pro**（`k3.1-pro`）和 **Kimi K3.1 Pro Highspeed**（`k3.1-pro-highspeed`）。这三个模型的上下文上限为 `1048576`，思考档位可选 `low`、`high`、`max`。不选时由 Kimi 默认使用 `high`，不支持关闭思考。建议切换模型时新建会话。

插件补齐的条目沿用 `k3` 的请求协议、端点和输出上限。当前 DSH 适配器可向 K3.2 Flash 发送文本和图片，暂不支持视频输入。

本仓库按 [Kimi Code 模型文档](https://www.kimi.com/code/docs/kimi-code/models.html) 对目录里两个模型的元数据作了本地修正：

- `kimi-for-coding`：名称为 **Kimi K2.8 Preview**，上下文声明为 `1048576`，思考档位映射为 `low` / `high` / `max`。
- `kimi-for-coding-highspeed`：名称为 **Kimi K2.7 Code Highspeed**。这个模型始终开启思考，也不能调整思考程度，所以模型选择器里没有它的「推理等级」，请求也不带思考字段。Kimi 会把关闭思考的请求交给 K2.8 Preview 无思考版处理。

这些是插件的模型元数据，不是服务端容量或账号权限的保证，实现见 [pi-ai-runtime.js](../src/pi-ai-runtime.js)。

Kimi 开放平台的 [定价页](https://platform.kimi.com/docs/pricing/chat) 用的是另一套模型 ID（如 `kimi-k3.1-pro`、`kimi-k2.7-code-highspeed`），价格按 token 计，只适用于按量计费的 Open Platform。Kimi Code 按套餐额度计量，Kimi Code 模型文档表格以外的 ID 会被兜底到 K2.8 Preview 无思考版，所以插件只使用 Kimi Code 模型文档里的 ID。

**目录不是授权清单。** 插件不按会员档位过滤模型。不同模型与上下文能力的权益应以 [Kimi Code 模型文档](https://www.kimi.com/code/docs/kimi-code/models.html) 和当前账号为准，避免依赖容易过期的套餐对照表。

服务端明确返回「没有该模型访问权限」或档位限制时，插件会转换为可读的模型权限提示，避免误导为单纯密钥错误。其他 `401`、认证失败或网络错误需要单独排查；不能把所有 `401` 都解释为档位不足。

**ZCode 订阅。** 模型出现在模型选择器的 `ZCode subscription` 分组。插件按 GLM Coding Plan 文档顺序补齐 `glm-5.4`、`glm-5.3`、`glm-5.3-flash`、`glm-5`、`glm-4.6`，并保留 pi-ai 目录中的其他条目；`glm-5.4` 声明支持图片输入。实现见 [zcode-subscription.js](../src/zcode-subscription.js)。

**MiniMax 订阅。** 模型出现在 `MiniMax subscription` 分组。插件按 M Plan 文档顺序补齐 `MiniMax-M4`、`MiniMax-M3.1-Flash`、`MiniMax-M3`，并保留 pi-ai 目录中的其他条目；`MiniMax-M4` 与 `MiniMax-M3.1-Flash` 声明支持图片输入。实现见 [minimax-subscription.js](../src/minimax-subscription.js)。

## 额度说明

设置页通过连接所在站点的 Kimi Code `/coding/v1/usages` 读取用量，展示响应中实际存在的剩余比例、已用量、重置时间和加量包信息。输入框按服务端返回结果显示 5 小时、每周和每月的剩余额度（`5h`、`7d`、`mo`），每 60 秒刷新。

同一周期同时返回计数和比例时，插件保留计数，按需补上缺失的重置时间。例如，168 小时和 7 天算同一个周期。设置页根据 `usages.limit_month_total` 和 `usages.limit_month_code` 显示 Code 和其他 Kimi 服务各自用掉的月度额度。如果缺少 Code 用量、拆分与总量矛盾或重置时间不一致，仍显示月度总量，省略拆分。

`5h 82%　7d 64%` 仅是显示格式示例，不是你的余额，也不是所有账号都拥有这些窗口。没有可用读数时，到设置页刷新并查看错误；缺失数据不等于额度为零。实现见 [usage.js](../src/usage.js) 和 [client.jsx](../src/client.jsx)。

**ZCode 订阅。** 设置页通过连接站点的 `/api/monitor/usage/quota/limit` 读取 GLM Coding Plan 余量，展示 5 小时、7 天和每月窗口的剩余比例、已用量与重置时间。选中 `ZCode subscription` 分组的模型时，输入框显示服务端返回的 `5h`、`7d`、`mo` 剩余百分比，悬停可看各窗口的重置时间，每 60 秒刷新。保存了组织和项目时，额度请求会带 `bigmodel-organization`、`bigmodel-project` 请求头与 `?type=` 套餐级别参数。实现见 [zcode-subscription.js](../src/zcode-subscription.js) 与 [vendor-usage.js](../src/vendor-usage.js)。

**MiniMax 订阅。** API Key 连接通过所选站点的 `/backend/account/token_plan/remains_percent` 读取 M Plan 余量；账号登录通过凭据所指 MiniMax 主机的 `/v1/token_plan/remains` 读取。两种方式都只读取 `general` 行中的 5 小时和 7 天窗口（标记为无可用额度的窗口会省略），没有每月窗口。选中 `MiniMax subscription` 分组的模型时，输入框显示 `5h`、`7d` 剩余百分比，悬停可看重置时间，每 60 秒刷新。实现见 [minimax-subscription.js](../src/minimax-subscription.js) 与 [vendor-usage.js](../src/vendor-usage.js)。

**DeepSeek 账户余额。** 当会话当前模型路由为 `deepseek-account` 时，输入框会在模型选择器旁显示已登录 DeepSeek 账户的钱包余额，列出充值余额与赠送余额（例如 `¥1,234.50 $5.50`）；所有钱包余额均为 0 时显示第一个钱包的 `¥0.00`，金额无法解析的行会被丢弃。未登录、读取被拒绝或失败、余额状态不是 `ready` 或没有可读金额时不显示任何内容，也不会用 `0` 代替。余额通过宿主自己的账户 Remote（`remote.account.getBalance`）读取，客户端元数据复用 `accountUi.clientMetadata`，插件不新增网络主机或宿主路由；每 60 秒刷新，切换到其他模型路由或组件卸载时停止刷新。宿主未提供 `remote:account` 或 `accountUi` 服务时，该入口不会出现。

**DeepSeek API 余额。** 当会话使用 `deepseek-official` 路由时，`deepseek-api-balance` 入口（order 19）会显示当前 `DEEPSEEK_API_KEY` 对应的充值和赠送余额。Host 只请求官方 `https://api.deepseek.com/user/balance`，超时 15 秒并拒绝重定向；浏览器通过 loopback `/deepseek-api-balance` 仅接收币种和金额，不接触 API Key 或原始响应。未配置密钥、读取失败或金额不可读时隐藏，不用 `0` 代替；每 60 秒刷新，切换路由后停止。该入口不依赖 `remote:account` 或 `accountUi`。实现见 [deepseek-balance.js](../src/deepseek-balance.js)、[client-wallet.js](../src/client-wallet.js) 与 [client.jsx](../src/client.jsx)。

## 网页搜索与 Codex 共存

DSH 同一运行环境中只有一个生效的全局搜索提供方槽位；选择聊天模型本身不一定改变搜索来源。本插件注册 `kimi-subscription` 和 `kimi-subscription-auto` 两个搜索提供方，使用连接所在站点的 Kimi Code `/coding/v1/search`。

| 设置 | 本插件的行为 |
| --- | --- |
| **不接管（默认）** | 保持 DSH 或其他插件已有的搜索安排；从接管状态切回时恢复由本插件管理的部分 |
| **按模型自动路由** | Kimi 模型使用 Kimi 搜索；可与 Codex 搜索组合；其他模型使用配置中的 DSH 默认搜索 |
| **始终使用 Kimi 搜索** | 没有其他插件管理搜索槽位时，让模型的搜索统一使用 Kimi；订阅未连接时请求会失败 |

搜索路由切换是明确的全局设置，不是模型请求失败后的自动付费回退。

**与 Codex 订阅插件同时使用：** 检测到 Codex 搜索管理器后，本插件不会争夺它的运行时槽位，而是在所属 profile 的 `cordis.patch.yml` 中维护一个有标记的 `web.searchProvider` 补丁块。推荐从「按模型自动路由」开始；Codex 插件仍参与最终路由，不能把「始终使用 Kimi」理解为必然覆盖另一插件的所有策略。共存行为也取决于安装的 Codex 插件版本。

在组合路由中，目标是 Kimi 模型走 Kimi 搜索、Codex 模型走相应的 Codex 搜索、其他模型走 DSH 默认搜索。DSH 会热加载这个 profile 补丁；切回「不接管」会移除本插件的标记块。它不会删除其他补丁条目。实现见 [index.js](../src/index.js)、[kimi-search.js](../src/kimi-search.js) 和 [search-composition.js](../src/search-composition.js)。

## 故障排查

**读取图片后，连发文字也报 `Image request maxImageBytes must be a positive integer.`** 在 DSH 0.2.3-alpha.2 上，请将插件升级到 1.5.2 或更高版本，完整退出并重启 DSH，然后在原会话重试。无需删除图片或清空历史记录。

**设置页不出现 / 仍是旧版本。** 先确认安装的是正在运行的 profile，然后完整重启 DSH、刷新浏览器。不要仅凭安装命令成功就判断当前进程已加载新代码。

**设备授权失败。** 按页面区分拒绝授权、设备码过期、网络失败等状态；过期时重新发起，网络失败时检查 DSH Host 的连接。不要把所有失败归为密钥无效。

**Key 或登录被拒绝，但会员有效。** 看设置页的「服务站点」是不是开通会员的那个站点。不是的话，断开后选对站点重新连接；插件不会自己换站点。

**能登录、能读额度，但模型失败。** 额度读取与模型调用是不同请求。先看错误是否明确提示模型权限；尝试账号有权使用的模型。仍为认证失败时，再检查凭据来源与登录状态。

**K2.7 Code Highspeed 报 `does not support reasoning effort`。** 这个模型不能调整思考程度，模型选择器里也没有它的「推理等级」。旧会话里给它选过推理等级的，在模型选择器里先换成别的模型，再换回 K2.7 Code Highspeed；从列表里选模型不会带上推理等级。

**没有额度徽章。** 确认选择的是 `Kimi subscription` 分组，然后到设置页手动刷新用量。记录脱敏后的错误，不要提交原始账号响应。

**ZCode 或 MiniMax 连接失败 / 没有余量。** 先确认站点与订阅所在站点一致。使用 API Key 时，确认填写的是订阅 API Key 而不是按量计费密钥；MiniMax 账号登录失败时按页面提示重新授权，刷新被拒绝时重新登录。ZCode 团队套餐需要在「用量页面请求头（可选）」中填写组织和项目（来自 `bigmodel.cn` 用量页面的请求头）；两者缺一时，额度请求不会携带组织、项目和套餐级别。MiniMax M Plan 密钥和账号访问令牌都通过 `Authorization: Bearer` 发送。不要把密钥或令牌粘贴到 Issue 中。

**搜索来源不符合预期。** 检查 Kimi 搜索选项、是否同时安装 Codex 插件，以及目标 profile 中本插件的标记块。不要删除整个 `cordis.patch.yml` 来恢复一个搜索设置。

## 更新与清理

> **从 1.3.9 或更早版本升级：** 请在插件页填写 `dsh-multi-subscription@0.1.0` 安装，不要点旧版设置页里的「更新插件」。旧按钮安装时会绕过 pnpm 的发布冷却期：装到的版本如果发布还不满 24 小时，这个 profile 在它满 24 小时之前就装不了其他插件。装好并重启后，按钮就换成了修好的版本，以后直接点即可。

**更新。** 首选桌面应用 **设置 → Kimi 订阅 → 更新插件**：它会在 `desktop` profile 目录中用 DSH 自带的 pnpm 安装精确版本，并读回 `package.json` 确认版本真的落地，因此不会把「命令退出码为 0」当成更新成功。安装遵守 pnpm 的发布冷却策略，不会绕过它：默认情况下 pnpm 会直接装上新版本，并把它记进 profile 的 `minimumReleaseAgeExclude`；如果给 pnpm 配了更严格的策略，按钮会提示什么时候可以更新。本地 `link:` 开发安装不适用该按钮，应在对应 checkout 拉取代码、测试并重新构建。

`desktop` profile 由 Electron 应用独占，`dsh plugin --profile desktop …` 会被 CLI 直接拒绝（`profile "desktop" is managed exclusively by the Electron application`），所以桌面版不要走 CLI。若你所在版本较旧、按钮报错，可在终端手动执行（pnpm 需 ≥ 11）：

```sh
cd "$HOME/.dsh/profiles/desktop"    # Windows: cd "$env:USERPROFILE\.dsh\profiles\desktop"
pnpm add --save-exact dsh-multi-subscription@0.1.0
```

不要加 `--config.minimumReleaseAge=0`。安装精确版本时 pnpm 会自己记下例外；加了这个参数，lockfile 里会留下一条 pnpm 之后不认的记录，在该版本发布满 24 小时之前，这个 profile 里再装任何插件都会失败。

然后完全退出并重启桌面版。更新成功后该 profile 的 `package.json` 里依赖应变为目标版本，`dsh.profile.bundles` 条目保持不变。

**卸载。** 建议先将网页搜索切回「不接管」，再在桌面应用的**插件**页中对本插件执行**卸载**。

若插件已经卸载，只删除所属 profile 的 `cordis.patch.yml` 中以下两条标记及其之间的内容：

```text
# >>> dsh-kimi-subscription: web search provider
# <<< dsh-kimi-subscription: web search provider
```

默认位置是 `~/.dsh/profiles/<profile>/cordis.patch.yml`；设置了 `DSH_HOME` 时以该目录为准。编辑前保留备份，保留其他配置；如果没有其他 YAML 条目，应保留合法的空列表 `[]`。不要删除整个 profile，也不要顺手清理其他插件或凭据。

## 本地开发

```sh
git clone https://github.com/hilariouhiss/dsh-multi-subscription.git
cd dsh-kimi-subscription
pnpm install --frozen-lockfile
pnpm run check
```

需要让桌面应用链接到 checkout 时，把本机插件的绝对路径交给插件页的**添加插件**（该输入框接受本地目录）；非桌面 profile 也可以用 CLI：

```sh
dsh plugin --profile <name> add /absolute/path/to/dsh-multi-subscription
```

`pnpm run check` 执行测试、构建，并在 `.artifacts/` 中生成包。修改源码后至少重新测试、构建并手动重启 DSH；仅修改文档时运行 `pnpm run test` 与 `git diff --check`。构建通过不等于登录、GUI 或真实模型调用已经验证。

发布与 Agent 操作必须遵循 [AGENTS.md](../AGENTS.md)。提交文档不等于授权发布 npm 包或新版本。
