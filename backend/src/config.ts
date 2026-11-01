export interface Env {
  REDDIT_CLIENT_ID?: string
  REDDIT_CLIENT_SECRET?: string
  REDDIT_USER_AGENT?: string
  REDDIT_USERNAME?: string
  REDDIT_PASSWORD?: string
  REDDIT_TIMEOUT_SECONDS?: string
  REDDIT_REPLACE_MORE_LIMIT?: string
  MCP_RETRY_ATTEMPTS?: string
  MCP_RETRY_BACKOFF_SECONDS?: string
  MCP_MAX_COMMENTS?: string
  MCP_MAX_SEARCH_LIMIT?: string
  COMMUNITY_RESEARCH_FRONTEND_URL?: string
}

export interface Config {
  clientId?: string
  clientSecret?: string
  userAgent: string
  username?: string
  password?: string
  timeoutMs: number
  replaceMoreLimit: number | null
  retryAttempts: number
  retryBackoffSeconds: number
  maxComments: number
  maxSearchLimit: number
  minSearchLimit: number
  frontendUrl: string
}

function num(v: string | undefined, def: number, min: number): number {
  const n = v === undefined || v === "" ? NaN : Number(v)
  return Number.isFinite(n) && n >= min ? n : def
}

export function loadConfig(env: Env): Config {
  const more = (env.REDDIT_REPLACE_MORE_LIMIT ?? "32").trim().toLowerCase()
  let replaceMoreLimit: number | null = 32
  if (more === "none") replaceMoreLimit = null
  else if (/^\d+$/.test(more)) replaceMoreLimit = Number(more)
  return {
    clientId: env.REDDIT_CLIENT_ID,
    clientSecret: env.REDDIT_CLIENT_SECRET,
    userAgent: env.REDDIT_USER_AGENT || "community_sentiment_app",
    username: env.REDDIT_USERNAME || undefined,
    password: env.REDDIT_PASSWORD || undefined,
    timeoutMs: num(env.REDDIT_TIMEOUT_SECONDS, 10, 1) * 1000,
    replaceMoreLimit,
    retryAttempts: Math.floor(num(env.MCP_RETRY_ATTEMPTS, 3, 1)),
    retryBackoffSeconds: num(env.MCP_RETRY_BACKOFF_SECONDS, 0.5, 0),
    maxComments: Math.floor(num(env.MCP_MAX_COMMENTS, 2000, 1)),
    maxSearchLimit: Math.floor(num(env.MCP_MAX_SEARCH_LIMIT, 100, 1)),
    minSearchLimit: 1,
    frontendUrl: env.COMMUNITY_RESEARCH_FRONTEND_URL || "https://community-research.doylet.net",
  }
}
