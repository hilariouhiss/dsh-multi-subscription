const abortIfNeeded = options => options?.signal?.throwIfAborted()
const clone = value => value === undefined ? undefined : structuredClone(value)

/** Printable ASCII without whitespace, the same API-key rule Kimi Code uses. */
export const LEGAL_API_KEY = /^[\x21-\x7E]+$/u

/**
 * Trim an optional metadata string and drop it when empty.
 * @param value - the request's optional field.
 * @param message - fixed error message for a non-string value.
 * @returns the trimmed non-empty string, or undefined.
 */
export function trimmedOptionalString(value, message) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error(message)
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * Adapt DSH's managed string credential service to pi-ai's typed store for a
 * subscription vendor. Each vendor supplies its own credential
 * normalizer so only the fields that vendor owns can be persisted.
 */
export class DshApiKeyCredentialStore {
  #chains = new Map()

  constructor(credentials, ref, { provider, label, normalize } = {}) {
    if (credentials === undefined || credentials === null) {
      throw new Error(`${label} subscription authentication requires the DSH credentials service`)
    }
    this.credentials = credentials
    this.ref = ref
    this.provider = provider
    this.label = label
    this.normalize = normalize
  }

  #assertProvider(providerId) {
    if (providerId !== this.provider) {
      throw new Error(`${this.label} credential store does not own provider ${JSON.stringify(providerId)}`)
    }
  }

  #parse(value) {
    try {
      return this.normalize(JSON.parse(value))
    } catch (error) {
      if (error instanceof Error && error.message.startsWith(`${this.label} credential store received`)) throw error
      throw new Error(`${this.label} credential store contains malformed credential JSON`, { cause: error })
    }
  }

  #enqueue(providerId, operation, options) {
    this.#assertProvider(providerId)
    const previous = this.#chains.get(providerId) ?? Promise.resolve()
    const current = previous.catch(() => undefined).then(async () => {
      abortIfNeeded(options)
      return operation()
    })
    const tail = current.catch(() => undefined)
    this.#chains.set(providerId, tail)
    void tail.finally(() => {
      if (this.#chains.get(providerId) === tail) this.#chains.delete(providerId)
    })
    return current
  }

  async #read(providerId, options) {
    this.#assertProvider(providerId)
    abortIfNeeded(options)
    const hit = await this.credentials.resolve(this.ref)
    abortIfNeeded(options)
    if (hit?.value === undefined || hit.value === '') return undefined
    return this.#parse(hit.value)
  }

  /**
   * Read the stored credential for this vendor.
   * @param providerId - must be this vendor's provider id.
   * @param options - optional abort signal.
   * @returns the normalized credential, or undefined when disconnected.
   */
  async read(providerId, options) {
    return this.#enqueue(providerId, () => this.#read(providerId, options), options)
  }

  /**
   * List stored credentials for pi-ai's store contract.
   * @param options - optional abort signal.
   * @returns one entry for this vendor when connected.
   */
  async list(options) {
    abortIfNeeded(options)
    const current = await this.read(this.provider, options)
    return current === undefined ? [] : [{ providerId: this.provider, type: current.type }]
  }

  /**
   * Serialize a credential update for this vendor.
   * @param providerId - must be this vendor's provider id.
   * @param update - receives the current credential and returns the next one, or undefined to keep it.
   * @param options - optional abort signal.
   * @returns the persisted credential, or the unchanged current credential.
   */
  async modify(providerId, update, options) {
    return this.#enqueue(providerId, async () => {
      const current = await this.#read(providerId, options)
      const next = await update(clone(current))
      abortIfNeeded(options)
      if (next === undefined) return current
      const validated = this.normalize(next)
      await this.credentials.set(this.ref, JSON.stringify(validated))
      abortIfNeeded(options)
      return clone(validated)
    }, options)
  }

  /**
   * Remove this vendor's stored credential.
   * @param providerId - must be this vendor's provider id.
   * @param options - optional abort signal.
   */
  async delete(providerId, options) {
    return this.#enqueue(providerId, async () => {
      await this.credentials.unset(this.ref)
      abortIfNeeded(options)
    }, options)
  }
}

export const ok = value => ({ ok: true, value })
export const badRequest = message => ({
  ok: false,
  error: { code: 'bad-request', message, details: { issues: [] } },
})
export const asObject = value => value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}

/**
 * Map one loopback account channel of an API-key-only subscription vendor onto
 * its status, key, logout, and usage services. Provider failures are replaced by
 * fixed browser-safe strings; the API key and upstream bodies never appear in
 * an answer.
 * @param options - the auth service, optional usage reader, vendor label, and fixed-message allowlist predicate.
 * @returns the Connection endpoint handler.
 */
export function createApiKeyRpcHandler({ auth, usageReader, label, isSafeError } = {}) {
  return async (endpoint, payload, signal) => {
    try {
      signal?.throwIfAborted()
      const input = asObject(payload)
      if (endpoint === 'status') return ok(await auth.status({ signal }))
      if (endpoint === 'api-key/set') {
        const status = await auth.setApiKey(input.apiKey, {
          signal,
          region: input.region,
          organization: input.organization,
          project: input.project,
          planType: input.planType,
        })
        usageReader?.invalidate()
        return ok(status)
      }
      if (endpoint === 'logout') {
        const status = await auth.logout({ signal })
        usageReader?.invalidate()
        return ok(status)
      }
      if (endpoint === 'usage') {
        if (usageReader === undefined) throw new Error(`${label} usage is unavailable`)
        return ok(await usageReader.read({ force: input.force === true, signal }))
      }
      return badRequest(`unknown ${label} auth endpoint: ${endpoint}`)
    } catch (error) {
      if (signal?.aborted) throw error
      const message = error instanceof Error && typeof isSafeError === 'function' && isSafeError(error.message)
        ? error.message
        : `${label} request failed`
      return badRequest(message)
    }
  }
}
