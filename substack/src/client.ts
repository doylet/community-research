import { isIP } from "node:net"
import { AppError, ErrorCode } from "../../backend/src/errors"

const ORIGIN = "https://substack.com"
export const USER_AGENT = "community-research-substack/1.0"
const MIN_GAP_MS = 1_000
const BACKOFF_MS = [2_000, 5_000]
const MAX_RETRY_AFTER_MS = 20_000
const TIMEOUT_MS = 15_000
const MAX_REDIRECTS = 3

export type Params = Record<string, string | undefined>
/** Next free time for a request. Share one between clients to space their requests together. */
export type Pacer = { next: number }

export type ClientOptions = {
  /** Tells the user how to fix a missing or expired login. */
  loginHint?: string
  pacer?: Pacer
  cookie?: () => string | null | Promise<string | null>
  fetcher?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

/** Read-only client: GET only, one request at a time, at least one second apart. */
export class SubstackClient {
  retries = 0
  private queue: Promise<unknown> = Promise.resolve()
  private pacer: Pacer
  private loginHint: string
  private cookie: NonNullable<ClientOptions["cookie"]>
  private fetcher: typeof fetch
  private sleep: (ms: number) => Promise<void>
  private now: () => number

  constructor(opts: ClientOptions = {}) {
    this.pacer = opts.pacer ?? { next: 0 }
    this.loginHint = opts.loginHint ?? "Save a Substack session cookie first."
    this.cookie = opts.cookie ?? (() => null)
    this.fetcher = opts.fetcher ?? ((...a) => fetch(...a))
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.now = opts.now ?? Date.now
  }

  /** substack.com, with the session cookie when there is one. */
  get(path: string, params: Params = {}, requireLogin = false): Promise<any> {
    return this.enqueue(async () => {
      const cookie = await this.cookie()
      if (requireLogin && !cookie) {
        throw new AppError(ErrorCode.AUTH_CONFIGURATION_ERROR, `This needs a Substack login. ${this.loginHint}`)
      }
      return this.request(url(ORIGIN, path, params), cookie)
    })
  }

  /** A publication's own host. Never receives the session cookie. */
  getPublication(subdomain: string, path: string, params: Params = {}): Promise<any> {
    return this.enqueue(() => this.request(url(`https://${subdomain}.substack.com`, path, params), null))
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn)
    this.queue = run.catch(() => {})
    return run
  }

  private async request(target: URL, cookie: string | null): Promise<any> {
    for (let attempt = 0; ; attempt++) {
      let error: AppError
      let wait = BACKOFF_MS[attempt]
      try {
        const res = await this.follow(target, cookie)
        if (res.ok) {
          try {
            return await res.json()
          } catch {
            throw new AppError(ErrorCode.UPSTREAM_UNAVAILABLE, "Substack returned an invalid response")
          }
        }
        await res.body?.cancel()
        error = mapStatus(res.status, Boolean(cookie), this.loginHint)
        const retryAfter = Number(res.headers.get("retry-after")) * 1000
        if (retryAfter > MAX_RETRY_AFTER_MS) error.retryable = false
        if (retryAfter > 0) wait = Math.max(wait ?? 0, retryAfter)
      } catch (e) {
        if (!(e instanceof AppError)) throw e
        error = e
      }
      if (!error.retryable || attempt >= BACKOFF_MS.length) throw error
      this.retries++
      await this.sleep(wait)
    }
  }

  private async follow(target: URL, cookie: string | null): Promise<Response> {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      // Reserve the slot before waiting, so clients that share a pacer never pick the same one.
      const now = this.now()
      const start = Math.max(now, this.pacer.next)
      this.pacer.next = start + MIN_GAP_MS
      if (start > now) await this.sleep(start - now)

      const headers: Record<string, string> = { Accept: "application/json", "User-Agent": USER_AGENT }
      if (cookie && target.origin === ORIGIN) headers.Cookie = cookie
      let res: Response
      try {
        res = await this.fetcher(target, { headers, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) })
      } catch {
        throw new AppError(ErrorCode.UPSTREAM_UNAVAILABLE, "Could not reach Substack", true)
      }
      const location = res.headers.get("location")
      if (res.status < 300 || res.status >= 400 || !location) return res
      await res.body?.cancel()

      // Publications with a custom domain redirect there. Only follow the same API path on a public host.
      const next = new URL(location, target)
      if (next.protocol !== "https:" || next.port || next.pathname !== target.pathname || !isPublicHost(next.hostname)) {
        throw new AppError(ErrorCode.NOT_FOUND, "Substack resource was not found")
      }
      if (!next.search) next.search = target.search
      target = next
    }
    throw new AppError(ErrorCode.UPSTREAM_UNAVAILABLE, "Substack redirected too many times")
  }
}

function url(origin: string, path: string, params: Params): URL {
  const u = new URL(path, origin)
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v)
  return u
}

function isPublicHost(host: string): boolean {
  return host.includes(".") && !host.startsWith("[") && !isIP(host) && !/\.(local|localhost|internal|lan|home|arpa)$/i.test(host)
}

export function mapStatus(status: number, loggedIn: boolean, loginHint: string): AppError {
  if (status === 429) {
    return new AppError(ErrorCode.UPSTREAM_RATE_LIMIT, "Substack rate limit exceeded. Wait a few minutes.", true)
  }
  if (status === 401) {
    return new AppError(
      ErrorCode.AUTH_CONFIGURATION_ERROR,
      `${loggedIn ? "Substack rejected the saved session. It may have expired." : "This needs a Substack login."} ${loginHint}`,
    )
  }
  if (status === 403) return new AppError(ErrorCode.FORBIDDEN, "Substack denied access to this resource")
  if (status === 404) return new AppError(ErrorCode.NOT_FOUND, "Substack resource was not found")
  if (status === 400) return new AppError(ErrorCode.INVALID_INPUT, "Substack rejected the request parameters")
  return new AppError(ErrorCode.UPSTREAM_UNAVAILABLE, `Substack returned HTTP ${status}`, status >= 500)
}
