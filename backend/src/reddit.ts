import { AppError, ErrorCode } from "./errors"
import type { Config } from "./config"

export type Fetcher = typeof fetch

type Listing = { kind: string; data: any }

let lastReadOnly = true
let cachedToken: { value: string; expires: number; key: string } | null = null

export function resetTokenCache() {
  cachedToken = null
  lastReadOnly = true
}

function unavailable(msg: string) {
  return new AppError(ErrorCode.UPSTREAM_UNAVAILABLE, msg, true)
}

export function mapStatus(status: number): AppError {
  if (status === 429) return new AppError(ErrorCode.UPSTREAM_RATE_LIMIT, "Reddit rate limit exceeded")
  if (status === 404) return new AppError(ErrorCode.NOT_FOUND, "Reddit resource was not found")
  if (status === 403) return new AppError(ErrorCode.FORBIDDEN, "Reddit denied access to this resource")
  if (status === 401) return new AppError(ErrorCode.AUTH_CONFIGURATION_ERROR, "Reddit rejected the API credentials")
  return unavailable(`Reddit returned HTTP ${status}`)
}

export class RedditClient {
  constructor(
    private cfg: Config,
    private fetcher: Fetcher = (...a) => fetch(...a),
  ) {}

  private async timed(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetcher(url, {
        ...init,
        redirect: "manual",
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      })
    } catch {
      throw unavailable("Could not reach Reddit")
    }
  }

  private async token(): Promise<string> {
    const { clientId, clientSecret, username, password } = this.cfg
    if (!clientId || !clientSecret) {
      throw new AppError(ErrorCode.AUTH_CONFIGURATION_ERROR, "Reddit API credentials are not configured")
    }
    const key = `${clientId}:${username ?? ""}`
    if (cachedToken && cachedToken.key === key && cachedToken.expires > Date.now() + 30_000) {
      return cachedToken.value
    }
    const grants: Record<string, string>[] = []
    if (username && password) grants.push({ grant_type: "password", username, password })
    grants.push({ grant_type: "client_credentials" })

    let accessToken: string | undefined
    let expiresIn = 3600
    let readOnly = false
    for (const [i, grant] of grants.entries()) {
      const res = await this.timed("https://www.reddit.com/api/v1/access_token", {
        method: "POST",
        headers: {
          Authorization: "Basic " + btoa(`${clientId}:${clientSecret}`),
          "User-Agent": this.cfg.userAgent,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(grant),
      })
      if (res.status >= 500 || res.status === 429) throw mapStatus(res.status)
      let json: any = null
      try {
        json = await res.json()
      } catch {}
      if (res.ok && json?.access_token) {
        accessToken = json.access_token
        expiresIn = json.expires_in ?? 3600
        readOnly = grant.grant_type === "client_credentials"
        break
      }
      // Non-script apps can't use the password grant; fall back to read-only.
      if (i === grants.length - 1) {
        throw new AppError(ErrorCode.AUTH_CONFIGURATION_ERROR, "Reddit authentication failed")
      }
    }
    lastReadOnly = readOnly
    cachedToken = { value: accessToken!, expires: Date.now() + expiresIn * 1000, key }
    return accessToken!
  }

  async get(path: string, params: Record<string, string | number> = {}, subredditCheck = false): Promise<any> {
    const token = await this.token()
    const qs = new URLSearchParams({ raw_json: "1", ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) })
    const res = await this.timed(`https://oauth.reddit.com${path}?${qs}`, {
      headers: { Authorization: `Bearer ${token}`, "User-Agent": this.cfg.userAgent },
    })
    if (res.status >= 300 && res.status < 400) {
      throw new AppError(ErrorCode.NOT_FOUND, subredditCheck ? "Subreddit was not found" : "Reddit resource was not found")
    }
    if (res.status === 401) cachedToken = null
    if (!res.ok) throw mapStatus(res.status)
    try {
      return await res.json()
    } catch {
      throw unavailable("Reddit returned an invalid response")
    }
  }

  async post(path: string, form: Record<string, string>): Promise<any> {
    const token = await this.token()
    const res = await this.timed(`https://oauth.reddit.com${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "User-Agent": this.cfg.userAgent,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ raw_json: "1", api_type: "json", ...form }),
    })
    if (!res.ok) throw mapStatus(res.status)
    try {
      return await res.json()
    } catch {
      throw unavailable("Reddit returned an invalid response")
    }
  }

  isReadOnly(): boolean {
    return lastReadOnly
  }
}

export type { Listing }
