import { randomUUID } from 'node:crypto'

import { assertMinimaxAuthUrl, classifyMinimaxOAuthFailure } from './minimax-oauth.js'
import { MINIMAX_PROVIDER, minimaxRegionOf } from './minimax-subscription.js'

const TERMINAL_PHASES = new Set(['authenticated', 'failed', 'cancelled'])
const publicClone = value => structuredClone(value)

const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

/** Own one host-side device-code login without exposing tokens to the client. */
export class MinimaxLoginCoordinator {
  #sessions = new Map()
  #activeId

  constructor(auth, options = {}) {
    this.auth = auth
    this.createId = options.createId ?? randomUUID
  }

  /** Start a device sign-in on one region's account server, or return the one in progress. */
  async start({ region } = {}) {
    const loginRegion = minimaxRegionOf(region)
    const active = this.#activeId === undefined ? undefined : this.#sessions.get(this.#activeId)
    if (active !== undefined && !TERMINAL_PHASES.has(active.view.phase)) return this.read(active.view.id)
    if (active !== undefined) this.#sessions.delete(active.view.id)

    const id = this.createId()
    const ready = deferred()
    const controller = new AbortController()
    const session = {
      controller,
      ready,
      view: {
        id,
        provider: MINIMAX_PROVIDER,
        phase: 'starting',
        authenticated: false,
      },
    }
    this.#sessions.set(id, session)
    this.#activeId = id

    // A cancelled terminal session may be superseded and removed before the
    // provider's aborted login promise settles. Resolve from this session's
    // public view directly so the old finally handler can never throw.
    const publishReady = () => ready.resolve(publicClone(session.view))
    const interaction = {
      region: loginRegion,
      signal: controller.signal,
      prompt: async () => {
        throw new Error('MiniMax device login unexpectedly requested interactive input')
      },
      notify: event => {
        if (controller.signal.aborted) return
        if (event.type === 'device_code') {
          const userCode = typeof event.userCode === 'string' ? event.userCode : ''
          if (userCode.length === 0) throw new Error('MiniMax device login returned no user code')
          session.view = {
            ...session.view,
            phase: 'waiting_device',
            deviceCode: {
              userCode,
              verificationUri: assertMinimaxAuthUrl(event.verificationUri),
              ...(typeof event.intervalSeconds === 'number' ? { intervalSeconds: event.intervalSeconds } : {}),
              ...(typeof event.expiresInSeconds === 'number' ? { expiresInSeconds: event.expiresInSeconds } : {}),
            },
          }
        } else {
          session.view = { ...session.view, message: String(event.message ?? '') }
        }
        publishReady()
      },
    }

    session.run = Promise.resolve()
      .then(() => this.auth.login(interaction))
      .then(async () => {
        if (controller.signal.aborted) return
        const status = await this.auth.status()
        session.view = {
          id,
          provider: MINIMAX_PROVIDER,
          phase: 'authenticated',
          authenticated: status.authenticated === true,
        }
      })
      .catch(error => {
        if (controller.signal.aborted) {
          session.view = {
            id,
            provider: MINIMAX_PROVIDER,
            phase: 'cancelled',
            authenticated: false,
          }
          return
        }
        const failureReason = classifyMinimaxOAuthFailure(error)
        session.view = {
          id,
          provider: MINIMAX_PROVIDER,
          phase: 'failed',
          authenticated: false,
          error: 'MiniMax login failed',
          // A safe step name only. Provider output stays in hostError because it
          // may quote a token.
          ...failureReason === undefined ? {} : { reason: failureReason },
        }
        // Provider failures may include credentials. Keep diagnostics host-only.
        session.hostError = error
      })
      .finally(publishReady)

    return ready.promise
  }

  read(id) {
    const session = this.#sessions.get(id)
    if (session === undefined) throw new Error('unknown MiniMax login')
    return publicClone(session.view)
  }

  async cancel(id) {
    const session = this.#sessions.get(id)
    if (session === undefined) throw new Error('unknown MiniMax login')
    if (!TERMINAL_PHASES.has(session.view.phase)) {
      session.view = {
        id,
        provider: MINIMAX_PROVIDER,
        phase: 'cancelled',
        authenticated: false,
      }
      session.controller.abort(new Error('MiniMax login cancelled'))
    }
    return this.read(id)
  }

  /** Cancel a sign-in still waiting, if any. */
  async cancelActive() {
    const active = this.#activeId === undefined ? undefined : this.#sessions.get(this.#activeId)
    if (active !== undefined && !TERMINAL_PHASES.has(active.view.phase)) await this.cancel(active.view.id)
  }
}
