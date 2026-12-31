# Repository agent guide

This file governs the entire `dsh-multi-subscription` repository. Use it whenever an Agent modifies, tests, installs, publishes, or diagnoses this project.

## Repository identity

- Upstream repository: `https://github.com/BaronCyrus/dsh-kimi-subscription`
- npm package: `dsh-multi-subscription`
- DSH plugin row: `kimi-subscription`
- Model group display names: `Kimi subscription`, `ZCode subscription`, `MiniMax subscription`
- Owner's canonical local checkout: `/Volumes/M.2/WorkSpace/dsh-kimi-subscription`
- On another machine, treat the Git repository root as the canonical checkout.
- Fork: this checkout, `dsh-multi-subscription`, is a fork of `BaronCyrus/dsh-kimi-subscription` v1.8.0 (MIT), upstream `https://github.com/BaronCyrus/dsh-kimi-subscription`. It keeps the Kimi subscription vendor unchanged and adds the `zcode-subscription` and `minimax-subscription` vendors.

Do not edit the obsolete copy under `ClaudeLession`. On the owner's machine, the `web` profile intentionally uses a local `link:` to this WorkSpace checkout for iteration. Preserve that link unless the user explicitly asks to replace it with an npm-installed version.

## Project boundaries

- This is a permanent DSH profile plugin, not a temporary dynamic Cordis Plugin.
- Host code belongs in `src/index.js` and supporting Host modules.
- Browser UI belongs in `src/client.jsx` and is built through the DSH client module wrapper in `tsdown.config.mjs`.
- The subscription route must remain separate from generic `kimi-coding` and Kimi Open Platform routes.
- The added vendors follow the same isolation: each has its own provider id, DSH credential reference, settings section, composer entry, loopback RPC channel, region-aware model/usage hosts, and usage reader. ZCode is API-key-only. MiniMax also supports account device sign-in with OAuth token refresh; neither vendor falls back to an environment or pay-as-you-go key.
- Never introduce a silent fallback to another provider or paid API.
- Kimi Code subscriptions are for interactive use. Do not add batch automation, resale, or service-repackaging features.
- The in-plugin update installs under the profile's own pnpm release-age policy. Never pass `--config.minimumReleaseAge` or edit `minimumReleaseAgeExclude` from the plugin. Bypassing the policy leaves a lockfile entry pnpm later rejects, and pnpm then refuses every plugin install in that profile until the version is 24 hours old. pnpm records an exact version it accepts early itself; a version it holds back is reported as pending.

## Security requirements

- Never print, log, commit, return to the browser, or include in diagnostics any API key, access token, refresh token, npm token, account identifier, or raw credential-store value.
- Do not read or display npm configuration files or credential values. `npm whoami` and sanitized token metadata are acceptable when required for a release.
- Credentials and provider usage requests must remain Host-side.
- Browser RPC must remain loopback-authorized and return only minimal owned JSON projections.
- Keep OAuth verification URLs restricted to official Kimi or MiniMax HTTPS origins for their respective vendors.
- Keep usage requests bounded by a timeout and configured with `redirect: 'error'`.
- Preserve unrelated DSH plugins, profiles, sessions, settings, and credentials.
- Do not start, stop, or restart DSH without explicit user permission.

## Source and generated files

- Edit source files under `src/`; do not hand-edit generated `lib/index.js` or `lib/client.js`.
- `lib/` is tracked and must be regenerated with `pnpm run build` after source changes.
- `.artifacts/` and `node_modules/` are ignored and must never be committed.
- Update or add tests under `tests/` for behavior changes.
- Update `README.md`, `CHANGELOG.md`, `SECURITY.md`, compatibility metadata, and third-party notices when the change affects their claims.

## Module map

- `src/index.js`: Host entry. Registers the Kimi subscription adapter and search providers, plus the `zcode-subscription` and `minimax-subscription` adapters, auth services, usage readers, retry policies, and loopback account channels (`/kimi-subscription`, `/zcode-subscription`, `/minimax-subscription`), plus the DeepSeek API balance channel (`/deepseek-api-balance`).
- `src/vendor-credential.js`: Shared `DshApiKeyCredentialStore` (adapts DSH's managed credential service to pi-ai's typed store) and `createApiKeyRpcHandler` (maps `status`, `api-key/set`, `logout`, and `usage` endpoints with fixed browser-safe errors) shared by the added vendors. `LEGAL_API_KEY` is the same printable-ASCII rule Kimi Code uses.
- `src/vendor-usage.js`: Shared cached, single-flight usage reader (`createVendorUsageReader`); cache TTL 60 s, request timeout 15 s, `redirect: 'error'`, fixed error strings.
- `src/zcode-subscription.js`: ZCode (`zcode-subscription`, `ZCode subscription`) provider, auth service, usage reader/parser, regions, and GLM Coding Plan catalog expansion (`glm-5.4`, `glm-5.3`, `glm-5.3-flash`, `glm-5`, `glm-4.6`).
- `src/minimax-subscription.js`: MiniMax (`minimax-subscription`, `MiniMax subscription`) provider, auth service, usage reader/parser, regions, and M Plan catalog expansion (`MiniMax-M4`, `MiniMax-M3.1-Flash`, `MiniMax-M3`). M Plan keys and account access tokens are sent as `Authorization: Bearer`.
- `src/minimax-oauth.js`: MiniMax account device authorization, token refresh, and `toAuth` using the official MiniMax CLI's public client, PKCE S256, and `openid profile coding_plan` scope.
- `src/minimax-login.js`: Host-side MiniMax login session coordinator; the browser receives only the user code, an allowlisted official authorization URL, and fixed failure reasons.
- `src/client-vendors.js`: Browser-side vendor identities (`ZCODE_VENDOR`, `MINIMAX_VENDOR`), localized copy for the new settings sections and composer entries, and pure payload helpers (`apiKeySetPayload`, `normalizeRegion`, `normalizePlanType`, `formatPlanTypeLine`); imported by `src/client.jsx` and the offline tests.
- `src/deepseek-balance.js`: Host-side DeepSeek API balance reader and `/deepseek-api-balance` RPC. Creation never accesses credentials; a refresh resolves `DEEPSEEK_API_KEY`, calls only `https://api.deepseek.com/user/balance` with a 15 s timeout and `redirect: 'error'`, and returns only recharge/bonus projections.
- `src/client-wallet.js`: Pure constants, zh/en copy, and formatting helpers (`formatWallet`, `formatWallets`) for the DeepSeek account and API wallet composer entries; imported by `src/client.jsx` and the offline tests without loading React or the host.
- `src/client.jsx`: Browser half. Registers settings sections `Kimi subscription`, `ZCode subscription`, and `MiniMax subscription` (ids `kimi-subscription`, `zcode-subscription`, `minimax-subscription`) and composer entries `kimi-subscription-usage`, `zcode-subscription-usage`, `minimax-subscription-usage`. It registers `deepseek-api-balance` (order 19) for the `deepseek-official` route without requiring account services. When the optional `remote:account` and `accountUi` services exist, it also registers `deepseek-account-balance` (order 19, namespace `settings.deepseekWallet`) showing the DeepSeek account wallet only while the session model routes through `deepseek-account`.
- Vendor and wallet tests: `tests/zcode-subscription.test.mjs`, `tests/minimax-subscription.test.mjs`, `tests/minimax-oauth.test.mjs`, `tests/client-vendors.test.mjs`, `tests/deepseek-balance.test.mjs`, and `tests/client-wallet.test.mjs`. Host-level tests (`tests/plugin-integration.test.mjs`, `tests/connection-compat.test.mjs`, `tests/retry-policy.test.mjs`, `tests/package-contract.test.mjs`) also cover the added vendors.
- `lib/` is generated from `src/` by `pnpm run build`; edit `src/` only and never hand-edit `lib/index.js` or `lib/client.js`.

## Subscription vendors

| Vendor | Provider id | Credential reference | RPC channel | Settings section / id | Composer slot |
| --- | --- | --- | --- | --- | --- |
| Kimi Code (unchanged) | `kimi-subscription` | `KIMI_CODE_SUBSCRIPTION_CREDENTIAL` | `/kimi-subscription` | `Kimi subscription` / `kimi-subscription` | `kimi-subscription-usage` |
| ZCode (Z.AI / BigModel GLM Coding Plan) | `zcode-subscription` | `ZCODE_SUBSCRIPTION_CREDENTIAL` | `/zcode-subscription` | `ZCode subscription` / `zcode-subscription` | `zcode-subscription-usage` |
| MiniMax (M Plan, formerly Token Plan) | `minimax-subscription` | `MINIMAX_SUBSCRIPTION_CREDENTIAL` | `/minimax-subscription` | `MiniMax subscription` / `minimax-subscription` | `minimax-subscription-usage` |

Hosts contacted by the new vendors:

- ZCode `mainland-cn` (default): model API `https://open.bigmodel.cn/api/coding/paas/v4`, quota `https://open.bigmodel.cn/api/monitor/usage/quota/limit`.
- ZCode `global`: model API `https://api.z.ai/api/coding/paas/v4`, quota `https://api.z.ai/api/monitor/usage/quota/limit`.
- MiniMax `mainland-cn` (default): model API `https://api.minimax.cn/anthropic`, quota `https://api.minimax.cn/backend/account/token_plan/remains_percent`.
- MiniMax `global`: model API `https://api.minimax.io/anthropic`, quota `https://api.minimax.io/backend/account/token_plan/remains_percent`. pi-ai's legacy catalog host `api.minimaxi.com` is accepted as an input base URL and rewritten to the region's current host for API-key requests.
- MiniMax account sign-in uses `https://account.minimaxi.com` (`mainland-cn`) or `https://account.minimax.io` (`global`). Its `resource_url` is accepted only for the allowlisted API origins `https://api.minimax.cn`, `https://api.minimax.io`, and `https://api.minimaxi.com`; otherwise requests use the region's fixed host. Account sign-in reads quota from `/v1/token_plan/remains` on that origin.

Each stored credential's region selects the host for both model and usage requests, and the plugin never retries the other region's host. ZCode usage sends the API key as plain `authorization` (no Bearer prefix); MiniMax model and usage requests send `Authorization: Bearer`. MiniMax stores either an API key or an OAuth credential, replaces it only after a token is issued, and refreshes OAuth tokens before expiry. When organization and project are both stored for ZCode, the quota request adds `bigmodel-organization`, `bigmodel-project`, and `?type=1|2` (default `2` for an unset plan type).

The DeepSeek account wallet entry adds no host route and contacts no new host: it reads the signed-in account's balance through the host's own `remote.account.getBalance(clientMetadata)` Remote, with metadata from `accountUi.clientMetadata`, and is registered only when both optional services exist. The separate `deepseek-api-balance` entry reads `https://api.deepseek.com/user/balance` with the Host-resolved `DEEPSEEK_API_KEY` through `/deepseek-api-balance`; the API key and raw upstream response never reach the browser. Neither entry changes Kimi, ZCode, or MiniMax behavior.

## Required validation

For code or package changes, run from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm run check
```

`pnpm run check` must complete all tests, rebuild Host and Client bundles, and create the versioned tarball in `.artifacts/`.

For documentation-only changes, at minimum run:

```sh
pnpm run test
```

Before committing, also run:

```sh
git diff --check
git status --short --branch
```

Do not claim runtime success merely because a build succeeds. Live GUI verification requires a manual DSH restart and user credentials; do not consume subscription quota unless the user explicitly requests a live model call.

## Local iteration workflow

1. Fetch the remote and inspect the working tree before editing:

   ```sh
   git fetch origin --tags --prune
   git status --short --branch
   ```

2. Preserve remote/user edits. Never force-push or rewrite published tags.
3. Implement the requested change in the canonical WorkSpace checkout.
4. Add tests and run the required validation.
5. If the user requested only local iteration, stop after validation unless they explicitly ask for commit, push, or release.
6. If committing was requested, use a focused commit message and push `main` normally.

The active owner profile should continue to resolve:

```text
link:/Volumes/M.2/WorkSpace/dsh-kimi-subscription
```

After a local build, tell the user that the running DSH process still requires a manual restart before Host or Client changes appear.

## Installation and profile verification

For an ordinary user installation from npm:

```sh
dsh plugin --profile web add dsh-multi-subscription@<exact-version>
dsh plugin --profile web list dsh-multi-subscription --depth 0
dsh --profile web --dump-config
```

Verify that the package appears once and that the composed config contains exactly one `kimi-subscription` row. Use an exact version for reproducible verification. Do not replace the owner's local development link with npm unless explicitly asked.

## Release authorization

`npm publish`, Git tags, GitHub Releases, and version publication are externally visible and partially irreversible. Execute them only when the user explicitly asks to publish or release and confirms the target version. A request to “modify,” “test,” or “commit” alone is not release authorization.

Never reuse, move, delete, or overwrite a published npm version or Git tag. If a published version needs a correction, create a new patch version.

## Release checklist

1. Synchronize and confirm a clean base:

   ```sh
   git fetch origin --tags --prune
   git status --short --branch
   git log --oneline HEAD..origin/main
   ```

   Fast-forward clean remote changes before editing. Never discard remote changes.

2. Confirm the requested SemVer is unused:

   ```sh
   npm view dsh-multi-subscription@<version> version --json
   git ls-remote --exit-code --tags origin refs/tags/v<version>
   ```

   For an unused npm version, `npm view` normally returns `E404`. An existing npm version or Git tag requires choosing a new version.

3. Update all release metadata together:

   - `package.json` version
   - `CHANGELOG.md`
   - version-specific README commands or links
   - compatibility or notices when applicable

4. Validate and inspect the exact release artifact:

   ```sh
   pnpm install --frozen-lockfile
   pnpm run check
   npm publish .artifacts/dsh-multi-subscription-<version>.tgz --access public --dry-run --json
   tar -tzf .artifacts/dsh-multi-subscription-<version>.tgz
   shasum -a 256 .artifacts/dsh-multi-subscription-<version>.tgz
   git diff --check
   ```

5. Commit the release and push `main` without force. The publish workflow must be on the commit that will be tagged. Do not push the tag in this step.

   ```sh
   git add <release-files>
   git commit -m "chore: prepare release v<version>"
   git push origin main
   ```

6. Confirm the package has a GitHub Actions trusted publisher before pushing the tag: repository `hilariouhiss/dsh-multi-subscription`, workflow filename `publish.yml`, environment empty, and direct `npm publish` allowed. A granular token that bypasses 2FA cannot create this relationship. Never request that a token, password, or one-time code be pasted into chat.

7. Create the annotated tag and push it. That push runs [`.github/workflows/publish.yml`](.github/workflows/publish.yml), which publishes with GitHub OIDC. Do not run `npm publish` locally for a release. A local publish cannot attach provenance, and that version can never gain the green check. Do not set `NODE_AUTH_TOKEN` or a setup-node `registry-url` in the publish workflow; npm treats either as token auth and skips OIDC.

   ```sh
   git tag -a v<version> -m "dsh-multi-subscription v<version>"
   git push origin v<version>
   ```

8. Confirm the publish workflow succeeded for that tag before declaring the release public. On an OIDC `package not found` error, fix the trusted publisher and re-run the same workflow. Do not move the tag.

9. Verify npm before creating release claims:

   ```sh
   npm view dsh-multi-subscription@<version> name version dist-tags dist.tarball dist.shasum dist.integrity dist.attestations repository --json
   ```

   `dist.attestations.provenance` must be present. Download the npm tarball into a temporary directory, compare its SHA-256 with the local artifact, install it in a temporary directory, and smoke-test the exported Host bundle. The publish workflow packs with `npm publish` from the tagged commit; if the local `pnpm pack` checksum differs, compare the file list and then the downloaded npm tarball against a fresh `npm pack` of that same commit.

10. Create the matching GitHub Release from the same artifact:

    ```sh
    gh release create v<version> \
      .artifacts/dsh-multi-subscription-<version>.tgz \
      --repo hilariouhiss/dsh-multi-subscription \
      --verify-tag --latest \
      --title "dsh-multi-subscription v<version>" \
      --notes-file <release-notes-file>
    ```

11. Verify the GitHub Release is public/latest and that its downloaded asset SHA-256 matches both the local and npm tarballs.

12. Report the npm package URL, GitHub Release URL, CI URL, version, commit, tests, and checksum. Keep the owner's DSH profile linked to the canonical WorkSpace checkout unless explicitly instructed otherwise.

## Failure handling

- Distinguish code/test failures from Git divergence, npm authentication, immutable-version conflicts, registry propagation, GitHub API, and DSH profile failures.
- Never disable TLS verification, expose credentials, force-push, delete tags, unpublish versions, wipe a profile, or silently switch to a different package name.
- If npm succeeds but GitHub Release creation fails, report that npm is already irreversible and repair only the GitHub side.
- If a tag is pushed but npm fails, do not move the tag. Fix authentication without changing content, or create a new patch version if artifact content must change.
- Report exactly what changed, what external operations succeeded, and what remains unverified.
