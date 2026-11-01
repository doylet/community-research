import { AppError, ErrorCode } from "./errors"
import type { Config } from "./config"
import { RedditClient, type Fetcher } from "./reddit"

export type ThreadRow = {
  type: "post" | "comment"
  author: string
  text: string
  score: number | null
  id: string
  parent_id: string | null
  created_utc: number | null
  url?: string
}

const THREAD_ID = /^[A-Za-z0-9]{5,10}$/
const SUBREDDIT = /^[A-Za-z0-9_]{3,21}$/
const SORTS = new Set(["relevance", "hot", "top", "new", "comments"])

const author = (d: any) => d.author ?? "[deleted]"

export class RedditService {
  client: RedditClient
  constructor(
    public cfg: Config,
    fetcher?: Fetcher,
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    this.client = new RedditClient(cfg, fetcher)
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<{ result: T; retries: number }> {
    let attempt = 0
    for (;;) {
      attempt++
      try {
        return { result: await fn(), retries: attempt }
      } catch (e) {
        if (!(e instanceof AppError) || !e.retryable || attempt >= this.cfg.retryAttempts) throw e
        await this.sleep(this.cfg.retryBackoffSeconds * 2 ** (attempt - 1) * 1000)
      }
    }
  }

  validateThreadId(id: unknown): string {
    if (typeof id !== "string" || !THREAD_ID.test(id)) {
      throw new AppError(ErrorCode.INVALID_INPUT, "thread_id must be 5-10 alphanumeric characters")
    }
    return id
  }

  fetchThread(threadId: string, maxComments?: number, includeUrl = true) {
    const id = this.validateThreadId(threadId)
    const max = maxComments ?? this.cfg.maxComments
    if (!Number.isInteger(max) || max < 1) {
      throw new AppError(ErrorCode.INVALID_INPUT, "max_comments must be at least 1")
    }
    return this.withRetry(() => this.loadThread(id, Math.min(max, this.cfg.maxComments), includeUrl))
  }

  private async loadThread(id: string, max: number, includeUrl: boolean): Promise<ThreadRow[]> {
    const json = await this.client.get(`/comments/${id}`, { limit: 500 })
    const post = json?.[0]?.data?.children?.[0]?.data
    if (!post) throw new AppError(ErrorCode.NOT_FOUND, "Reddit resource was not found")
    const rows: ThreadRow[] = [
      {
        type: "post",
        author: author(post),
        text: `${post.title ?? ""}\n\n${post.selftext ?? ""}`,
        score: post.score ?? null,
        id: post.id,
        parent_id: null,
        created_utc: post.created_utc ?? null,
        ...(includeUrl ? { url: `https://reddit.com${post.permalink}` } : {}),
      },
    ]

    const queue: any[] = [...(json?.[1]?.data?.children ?? [])]
    const comments: any[] = []
    const mores: any[] = []
    // Breadth-first flatten, matching PRAW's comments.list().
    for (let i = 0; i < queue.length; i++) {
      const node = queue[i]
      if (node.kind === "t1") {
        comments.push(node.data)
        const replies = node.data.replies?.data?.children
        if (replies) queue.push(...replies)
      } else if (node.kind === "more") {
        mores.push(node.data)
      }
    }

    let calls = 0
    const limit = this.cfg.replaceMoreLimit
    mores.sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
    for (const more of mores) {
      if (comments.length >= max) break
      if (limit !== null && calls >= limit) break
      const ids: string[] = (more.children ?? []).filter((c: string) => c !== "_")
      for (let i = 0; i < ids.length; i += 100) {
        if (comments.length >= max || (limit !== null && calls >= limit)) break
        calls++
        const res = await this.client.post("/api/morechildren", {
          link_id: `t3_${id}`,
          children: ids.slice(i, i + 100).join(","),
        })
        for (const t of res?.json?.data?.things ?? []) {
          if (t.kind === "t1") comments.push(t.data)
        }
      }
    }

    for (const c of comments.slice(0, max)) {
      rows.push({
        type: "comment",
        author: author(c),
        text: c.body ?? "",
        score: c.score ?? null,
        id: c.id,
        parent_id: c.parent_id ?? null,
        created_utc: c.created_utc ?? null,
        ...(includeUrl ? { url: `https://reddit.com${c.permalink}` } : {}),
      })
    }
    return rows
  }

  searchPosts(subreddit: unknown, query: unknown, limit: unknown, sort: unknown = "relevance") {
    if (typeof subreddit !== "string" || !SUBREDDIT.test(subreddit)) {
      throw new AppError(ErrorCode.INVALID_INPUT, "subreddit must be 3-21 letters, numbers, or underscores")
    }
    if (typeof query !== "string" || !query.trim()) {
      throw new AppError(ErrorCode.INVALID_INPUT, "query must not be empty")
    }
    if (typeof sort !== "string" || !SORTS.has(sort)) {
      throw new AppError(ErrorCode.INVALID_INPUT, "sort must be one of relevance, hot, top, new, comments")
    }
    const { minSearchLimit: lo, maxSearchLimit: hi } = this.cfg
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < lo || limit > hi) {
      throw new AppError(ErrorCode.INVALID_INPUT, `limit must be between ${lo} and ${hi}`)
    }
    return this.withRetry(async () => {
      const json = await this.client.get(
        `/r/${subreddit}/search`,
        { q: query, restrict_sr: 1, sort, limit },
        true,
      )
      return (json?.data?.children ?? []).map(({ data: p }: any) => ({
        id: p.id,
        title: p.title,
        author: author(p),
        score: p.score,
        url: `https://reddit.com${p.permalink}`,
        num_comments: p.num_comments,
        created_utc: p.created_utc,
        selftext: (p.selftext ?? "").slice(0, 500),
      }))
    })
  }

  async checkSubreddit(name: string): Promise<void> {
    await this.client.get(`/r/${name}/about`, {}, true)
  }

  async fetchSubmission(id: string) {
    const json = await this.client.get(`/comments/${id}`, { limit: 1 })
    const p = json?.[0]?.data?.children?.[0]?.data
    if (!p) throw new AppError(ErrorCode.NOT_FOUND, "Reddit resource was not found")
    return { title: p.title as string, author: author(p) as string, score: p.score as number }
  }
}
