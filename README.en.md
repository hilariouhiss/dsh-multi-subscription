<div align="center">

<img src="icon.svg" width="160" height="160" alt="DSH Multi Subscription icon: three subscription routes converging on one hub">

# DSH Multi Subscription

[简体中文](README.md) · **English**

**Code, search, and check your quota in DSH with Kimi Code, ZCode, and MiniMax subscriptions.**

Each vendor has its own model group, settings page, and credential: Kimi Code takes a subscription API key or device sign-in, ZCode takes a GLM Coding Plan API key, and MiniMax takes an M Plan API key or account device sign-in.
Model selection, web search, and usage information live inside DeepSeek Harness, with the DeepSeek account or API balance shown beside the composer and no separate pay-as-you-go key.

> **Fork note:** This repository, `dsh-multi-subscription`, is a fork of [BaronCyrus/dsh-kimi-subscription](https://github.com/BaronCyrus/dsh-kimi-subscription) v1.8.0 under the MIT license; the upstream repository is https://github.com/BaronCyrus/dsh-kimi-subscription. This fork keeps the original Kimi subscription features and adds ZCode (Z.AI / BigModel GLM Coding Plan) and MiniMax (M Plan, formerly Token Plan). ZCode uses a subscription API key only; MiniMax also supports account device sign-in.

[![CI](https://github.com/hilariouhiss/dsh-multi-subscription/actions/workflows/ci.yml/badge.svg)](https://github.com/hilariouhiss/dsh-multi-subscription/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-multi-subscription?logo=npm&label=npm)](https://www.npmjs.com/package/dsh-multi-subscription)
[![Total npm downloads](https://img.shields.io/npm/dt/dsh-multi-subscription?logo=npm&label=total%20downloads)](https://www.npmjs.com/package/dsh-multi-subscription)
[![MIT](https://img.shields.io/badge/license-MIT-111111.svg)](LICENSE)
[![Star](https://img.shields.io/github/stars/hilariouhiss/dsh-multi-subscription?style=flat&logo=github&label=Star)](https://github.com/hilariouhiss/dsh-multi-subscription/stargazers)

[Features](#features) · [Install](#install) · [Daily use](#daily-use) · [Screenshots](#screenshots) · [User guide](#user-guide) · [Update and uninstall](#update-and-uninstall)

</div>

## Features

| Capability | What it does |
| --- | --- |
| **Dedicated subscription models** | Adds a `Kimi subscription` group without replacing your existing `kimi-coding` or Open Platform configuration |
| **Two connection methods** | Accepts a Kimi Code subscription API key or device sign-in; OAuth supports automatic refresh |
| **China and international sites** | Choose the site your membership belongs to when connecting, China (kimi.com) or International (kimi.ai); models, search, quota, and sign-in all use that site |
| **Subscription web search** | Leaves existing search routing alone by default; optionally routes by model or uses Kimi search |
| **Visible quota** | Shows usage, reset times, and reported booster balances in Settings, with a compact remaining-quota display beside the composer and the DeepSeek account or API wallet balance when that route is selected |
| **Update checks in Settings** | Shows current and latest versions; supported npm installs can update directly, while local development installs receive separate guidance |
| **Clear credential boundaries** | DSH Host manages credentials without returning them through browser RPC; subscription failures do not silently switch to another paid model route |
| **ZCode subscription** | Adds a `ZCode subscription` group with GLM Coding Plan models (`glm-5.4`, `glm-5.3`, `glm-5.3-flash`, `glm-5`, `glm-4.6`); uses a subscription API key only, on the China site (bigmodel.cn) or International site (z.ai) |
| **MiniMax subscription** | Adds a `MiniMax subscription` group with MiniMax M Plan (formerly Token Plan) models (`MiniMax-M4`, `MiniMax-M3.1-Flash`, `MiniMax-M3`); accepts a subscription API key or MiniMax account device sign-in, on the China or International site |
| **Independent subscription credentials** | ZCode uses a subscription API key only; MiniMax also supports account device sign-in with automatic token refresh. Each vendor keeps its own DSH Host credential and never falls back to a pay-as-you-go key |

## Install

You need **DeepSeek Harness** and at least one active subscription: **Kimi Code**, **ZCode** (GLM Coding Plan), or **MiniMax** (M Plan). For DSH setup, see the [official instructions](https://github.com/deepseek-ai/deepseek-harness#run). See the guide for [compatibility declarations and validation records](docs/guide.en.md#installation-and-compatibility).

**Using DSH 0.4.0-rc.1?** Install plugin v0.1.0 or later. DSH skips older releases at startup.

### 1. Install the plugin

Open the desktop application's **Plugins** page, click **Add plugin**, and enter this as the **package name or address**:

```text
dsh-multi-subscription
```

Choose the **official** install source, then click **Install**. The same field also accepts a GitHub repository address or an absolute path to a local plugin directory; to pin a version, enter `dsh-multi-subscription@0.1.0`.

Then **manually restart the desktop application** — it reports that changes take effect on the next launch, and refreshing the page alone does not reload the plugin inside the Host process.

### 2. Connect your subscription

Open **Settings → Kimi subscription**. Under **Kimi Code site**, choose the site where your membership is registered, China (kimi.com) or International (kimi.ai). Then enter a **subscription API key** created in the Kimi Code console, or follow the **device sign-in** flow. To change sites later, disconnect and connect again.

> A subscription API key is not a pay-as-you-go Kimi Open Platform key. Do not mix them, or post keys, device codes, or login callbacks in public issues.

### 3. Select a model

Choose a model your subscription can use from the **Kimi subscription** group, then start a conversation or coding task. A model appearing in the list does not guarantee that your account has access to it.

### 4. Connect ZCode and MiniMax (optional)

**ZCode.** Open **Settings → ZCode subscription**, choose the **ZCode site** — **China · bigmodel.cn** (default) or **International · z.ai** — enter your GLM Coding Plan **subscription API key**, and click **Connect**. Model requests go to `https://open.bigmodel.cn/api/coding/paas/v4` or `https://api.z.ai/api/coding/paas/v4`, and usage requests go to the selected site's `/api/monitor/usage/quota/limit`.

**Usage page headers (optional).** Organization, project, and plan type are for BigModel team plans and can be read from the request headers of the `bigmodel.cn` usage page. Plan type is `1` (personal) or `2` (team). The quota request sends `bigmodel-organization`, `bigmodel-project`, and the `?type=` parameter **only when organization and project are both stored**; filling just one of the two sends none of them. When both are filled and plan type is left unset, it is queried as `2` (team).

**MiniMax.** Open **Settings → MiniMax subscription**, choose the **MiniMax site** — China (default) or International — enter a MiniMax M Plan (formerly Token Plan) **subscription API key** and click **Connect**, or click **Sign in with MiniMax account** and authorize in the official page. Account sign-in uses `account.minimaxi.com` in China or `account.minimax.io` internationally, with automatic access-token refresh.

API-key model and usage requests keep using the selected site's fixed hosts. Account sign-in uses the MiniMax API origin returned by the authorization server only when it is in the plugin's allowlist, and reads usage from `/v1/token_plan/remains`. Only one MiniMax credential is stored: a completed sign-in replaces it, while cancellation or failure leaves the existing connection untouched.

**Select a model.** After connecting, choose `glm-5.4`, `glm-5.3`, `glm-5.3-flash`, `glm-5`, or `glm-4.6` from the **ZCode subscription** group, or `MiniMax-M4`, `MiniMax-M3.1-Flash`, or `MiniMax-M3` from the **MiniMax subscription** group. As with Kimi, a model appearing in the list does not guarantee that your account has access to it. To change sites later, disconnect and connect again.

<details>
<summary>Verify the install / pin a version / install from <code>.tgz</code></summary>

The **Plugins** page shows the installed state and version, and is also where you enable, disable, or uninstall.

The install source can be switched next to it; to pin a version, put `dsh-multi-subscription@<version>` straight into **package name or address**. For offline or audited setups, download `dsh-multi-subscription-0.1.0.tgz` from [GitHub Releases](https://github.com/hilariouhiss/dsh-multi-subscription/releases/latest) and install from that file's absolute path instead.

**For non-desktop profiles only:** `dsh plugin --profile <name> add dsh-multi-subscription@latest` works for a scratch profile. Do not use it for `desktop` — the CLI refuses it outright (`profile "desktop" is managed exclusively by the Electron application`). Use the Plugins page for the desktop app.

Details are in [Installation and compatibility](docs/guide.en.md#installation-and-compatibility).

</details>

## Daily use

**Pick a model.** Starting with 1.6.0, you can select **Kimi K3.2 Flash** (`k3.2-flash`) under **Kimi subscription** in a new session. Kimi defaults to `high` if you leave the reasoning effort unset. See [Models and subscription access](docs/guide.en.md#models-and-subscription-access).

**Check quota.** The composer can show `5h 82%　7d 64%` or `5h 99%　mo 97%`, where `mo` means monthly quota remaining. The numbers are examples. Open Settings for usage, remaining percentages, reset times, and booster information. When the monthly total and Code usage are consistent, Settings also shows how much of the monthly allowance went to Code and other Kimi services.

For ZCode and MiniMax subscriptions, the matching Settings card shows plan usage and the composer shows remaining percentages when a model from that group is selected: ZCode reports 5-hour, 7-day, and monthly windows (`5h`, `7d`, `mo`) with reset times in the tooltip, while MiniMax reports 5-hour and 7-day windows (`5h`, `7d`) and has no monthly window. Both refresh every 60 seconds and can be refreshed manually in Settings.

When the session's model routes through the DeepSeek account (`deepseek-account`), the composer also shows the signed-in DeepSeek account's wallet balance, listing the recharge balance and bonus wallets (for example `¥1,234.50 $5.50`); when every wallet balance is zero it shows the first wallet as `¥0.00`. A signed-out account, a refused or failed read, a balance whose status is not `ready`, or an unreadable amount renders nothing and never a fake zero. The balance is read through the host account Remote (`remote.account.getBalance`) with `accountUi.clientMetadata`, so the plugin adds no network host and no host route. It refreshes every 60 seconds and stops when another model route is selected or the component unmounts. The entry does not appear when the host lacks the `remote:account` or `accountUi` service.

For DeepSeek API models on the `deepseek-official` route, the separate `deepseek-api-balance` entry shows the recharge and bonus balances for the current `DEEPSEEK_API_KEY`. The Host reads the official `https://api.deepseek.com/user/balance` endpoint and returns only currencies and amounts through loopback RPC, never the API key or raw upstream response. It refreshes every 60 seconds and stops on a route change. A missing key or failed read hides the entry rather than displaying zero.

**Enable search deliberately.** Open **Settings → Kimi subscription → Web search**. The default is **Do not take over**; optionally select **Auto (route by model)** or **Always use Kimi search**. With the Codex subscription plugin installed, read [Search coexistence](docs/guide.en.md#web-search-and-codex-coexistence) first.

## Screenshots

<p align="center">
  <img src="https://github.com/user-attachments/assets/b6d485b9-bbf4-49fe-972b-6b6bff4a0812" width="720" alt="Kimi subscription settings in DSH">
</p>

<p align="center">
  <img src="https://github.com/user-attachments/assets/90e68f0b-974b-4f19-a17d-5735773c3f98" width="800" alt="Compact Kimi subscription quota beside the DSH composer">
</p>

Screenshots illustrate where features appear. Models, quota, and controls depend on your installed version and account.

## User guide

The [full user guide](docs/guide.en.md) covers installation, compatibility, model access, quota, search routing, troubleshooting, and removal.

Quick links: [Sign-in and credentials](docs/guide.en.md#sign-in-and-credentials) · [Search and Codex coexistence](docs/guide.en.md#web-search-and-codex-coexistence) · [Troubleshooting](docs/guide.en.md#troubleshooting) · [Changelog](CHANGELOG.md).

## Update and uninstall

> **Upgrading from 1.3.9 or earlier:** install `dsh-multi-subscription@0.1.0` on the Plugins page instead of clicking **Update plugin** in the old settings card. The old button bypasses pnpm's release-age policy: if the version it installs is less than 24 hours old, the profile refuses every other plugin install until that version is 24 hours old. After the install and a restart, the button is the fixed one, and later updates can use it.

**Update:** open **Settings → Kimi subscription → Update plugin**. It installs the exact version into the `desktop` profile with DSH's bundled pnpm and reads the version back from `package.json`, so a command that installed nothing never reads as success. The install keeps pnpm's release-age policy instead of overriding it: by default pnpm installs the version at once and records it in the profile's `minimumReleaseAgeExclude`; under a stricter pnpm policy the button says when the update can run. Manual recovery steps are in [Updates and cleanup](docs/guide.en.md#updates-and-cleanup).

A local `link:` development install cannot use that button; pull, test, and rebuild its checkout instead of replacing the development link with an install command. The desktop app owns its `desktop` profile exclusively and the CLI refuses `dsh plugin --profile desktop …` (`profile "desktop" is managed exclusively by the Electron application`); `dsh plugin --profile <name> …` applies to non-desktop profiles only.

**Uninstall:** if Kimi search was enabled, first switch it to **Do not take over**, then use **Uninstall** for this plugin on the app's **Plugins** page.

Manually restart the desktop application after installation, updates, or removal. If the plugin is already removed but its search patch remains, remove only its marked block as described in [Updates and cleanup](docs/guide.en.md#updates-and-cleanup); do not delete the entire profile.

## FAQ

**Signed in, but one model does not work?** The catalog is not filtered by your subscription tier. Model-access rejections and invalid credentials need different checks; see [Troubleshooting](docs/guide.en.md#troubleshooting).

**No quota readout?** Check that a Kimi subscription model is selected, then refresh usage in Settings. Missing usage data should not be interpreted as a zero balance. For ZCode or MiniMax, check that the selected model belongs to `ZCode subscription` or `MiniMax subscription`.

**Still seeing the old UI?** Quit the desktop application completely and open it again. A page refresh alone does not reload the Host adapter.

## Security and scope

This is a community plugin, not affiliated with or endorsed by DeepSeek, Moonshot AI, Z.AI (BigModel), or MiniMax. The project is intended for personal interactive use; consult the [Kimi Code Community Guidelines](https://www.kimi.com/code/docs/en/kimi-code/community-guidelines.html) for subscription usage rules.

Credentials stay Host-side; the browser receives only necessary status and usage information. Model requests still go to the relevant Kimi service: keeping credentials out of browser responses does not mean inference is offline. With ZCode or MiniMax models, requests go to the Z.AI / BigModel or MiniMax service for the selected site, and usage is likewise read by the Host. See [SECURITY.md](SECURITY.md).

Use [Issues](https://github.com/hilariouhiss/dsh-multi-subscription/issues) for ordinary bugs and [private vulnerability reporting](https://github.com/hilariouhiss/dsh-multi-subscription/security/advisories/new) for security issues. Never publish credentials or raw account responses.

## Local development

```sh
git clone https://github.com/hilariouhiss/dsh-multi-subscription.git
cd dsh-multi-subscription
pnpm install --frozen-lockfile
pnpm run check
```

See [Local development](docs/guide.en.md#local-development) for linking and rebuild steps. Read [AGENTS.md](AGENTS.md) before agent-assisted changes or releases; do not hand-edit generated `lib/` files.

## References and acknowledgements

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) · [Kimi Code](https://github.com/MoonshotAI/kimi-code) · [Model documentation](https://www.kimi.com/code/docs/en/kimi-code/models.html) · [Membership](https://www.kimi.com/code/docs/en/kimi-code/membership.html) · [Third-party tools](https://www.kimi.com/code/docs/en/third-party-tools/claude-code.html) · [Z.AI / BigModel GLM Coding Plan](https://docs.z.ai/) · [MiniMax M Plan](https://platform.minimaxi.com/) · [DSH Codex Subscription](https://github.com/WSL043/dsh-codex-subscription)

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for implementation references and third-party licenses.

## License

[MIT](LICENSE)

## Support the upstream author

The tip codes below belong to the upstream author BaronCyrus; this fork accepts no tips. If the original plugin saved you some hassle using subscriptions in DSH, a tip helps keep it current with new models and new DSH releases.

<table align="center">
  <tr>
    <td align="center"><img src="docs/assets/sponsor-wechat.png" width="200" alt="WeChat tip code"><br><b>WeChat</b></td>
    <td align="center"><img src="docs/assets/sponsor-alipay.png" width="200" alt="Alipay payment code"><br><b>Alipay</b></td>
  </tr>
</table>
