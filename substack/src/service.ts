import { AppError, ErrorCode } from "../../backend/src/errors"
import type { SubstackClient } from "./client"
import { countWords, toMarkdown } from "./markdown"

export const SEARCH_TYPES = ["posts", "notes", "publications"] as const
export type SearchType = (typeof SEARCH_TYPES)[number]
export type PostRef = { id: string } | { subdomain: string; slug: string }

const SUBDOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i
const invalid = (msg: string) => new AppError(ErrorCode.INVALID_INPUT, msg)
const changed = (what: string) =>
  new AppError(ErrorCode.UPSTREAM_UNAVAILABLE, `Substack returned an unexpected ${what} response. Its undocumented API may have changed.`)

export function parsePublication(input: string): string {
  const host = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")
  const sub = host.endsWith(".substack.com") ? host.slice(0, -".substack.com".length) : host
  if (!SUBDOMAIN.test(sub) || sub === "www") {
    throw invalid("publication must be a Substack subdomain, such as 'platformer'. search_substack and list_subscriptions return it.")
  }
  return sub
}

export function parsePostRef(input: string): PostRef {
  const text = input.trim()
  if (/^\d+$/.test(text)) return { id: text }
  let u: URL | null = null
  try {
    u = new URL(text)
  } catch {}
  if (u?.hostname === "substack.com" || u?.hostname === "www.substack.com") {
    const id = u.pathname.match(/\/p-(\d+)/)?.[1]
    if (id) return { id }
  }
  const slug = u?.pathname.match(/^\/p\/([\w-]+)/)?.[1]
  if (slug && u!.hostname.endsWith(".substack.com")) return { subdomain: parsePublication(u!.hostname), slug }
  throw invalid("post must be a numeric post ID or a *.substack.com post URL. For a custom domain, use the ID from a search result.")
}

const names = (p: any): string | null =>
  (Array.isArray(p.publishedBylines) ? p.publishedBylines : []).map((b: any) => b?.name).filter(Boolean).join(", ") || null

const publication = (p: any) =>
  p
    ? {
        name: p.name ?? null,
        subdomain: p.subdomain ?? null,
        url: p.base_url ?? (p.custom_domain ? `https://${p.custom_domain}` : p.subdomain ? `https://${p.subdomain}.substack.com` : null),
        author: p.author_name ?? null,
      }
    : null

const postSummary = (p: any, pub?: any) => ({
  type: "post" as const,
  id: String(p.id),
  title: p.title ?? null,
  subtitle: p.subtitle || null,
  excerpt: p.truncated_body_text || p.description || null,
  author: names(p),
  date: p.post_date ?? null,
  url: p.canonical_url ?? null,
  audience: p.audience ?? null,
  words: p.wordcount ?? null,
  likes: p.reaction_count ?? null,
  comments: p.comment_count ?? null,
  ...(pub ? { publication: publication(pub) } : {}),
})

const noteSummary = (c: any) => ({
  type: "note" as const,
  id: String(c.id),
  text: c.body ?? "",
  author: c.name ?? null,
  handle: c.handle ?? null,
  date: c.date ?? null,
  url: c.handle ? `https://substack.com/@${c.handle}/note/c-${c.id}` : null,
  likes: c.reaction_count ?? null,
  replies: c.children_count ?? null,
})

export class SubstackService {
  constructor(private client: SubstackClient) {}

  async search(query: string, type?: SearchType, cursor?: string) {
    const q = requireQuery(query)
    if (type === "publications") {
      if (cursor) throw invalid("Publication search has one page only")
      const raw = await this.client.get("/api/v1/platform/search", { query: q })
      if (!Array.isArray(raw?.results)) throw changed("search")
      return {
        results: raw.results
          .filter((r: any) => r?.publication)
          .map((r: any) => ({ type: "publication", ...publication(r.publication), subscribers: r.publication.subscriber_count_string ?? null })),
        next_cursor: null,
      }
    }
    const raw = await this.client.get("/api/v1/top/search", { query: q, cursor })
    if (!Array.isArray(raw?.items)) throw changed("search")
    const results: (ReturnType<typeof postSummary> | ReturnType<typeof noteSummary>)[] = []
    for (const item of raw.items) {
      if (item?.type === "post" && item.post && type !== "notes") results.push(postSummary(item.post, item.publication))
      if (item?.type === "comment" && item.comment && type !== "posts") results.push(noteSummary(item.comment))
    }
    return { results, next_cursor: raw.nextCursor || null }
  }

  async searchPublication(pub: string, query?: string, limit = 12, cursor?: string) {
    const subdomain = parsePublication(pub)
    const raw = await this.client.getPublication(subdomain, "/api/v1/archive", {
      sort: "new",
      search: query?.trim() || undefined,
      limit: String(limit),
      cursor,
    })
    // Substack has used both a plain array and { posts, nextCursor } here.
    const posts = Array.isArray(raw) ? raw : raw?.posts
    if (!Array.isArray(posts)) throw changed("archive")
    return { publication: subdomain, results: posts.map((p: any) => postSummary(p)), next_cursor: (!Array.isArray(raw) && raw.nextCursor) || null }
  }

  async fetchPost(ref: string, offset = 0, maxChars = 40_000, maxComments = 0) {
    const parsed = parsePostRef(ref)
    let id: string
    if ("id" in parsed) id = parsed.id
    else {
      const found = await this.client.getPublication(parsed.subdomain, `/api/v1/posts/${parsed.slug}`)
      if (!found?.id) throw changed("post")
      id = String(found.id)
    }
    // Read by ID on substack.com, so paid posts on custom domains need no second login.
    const raw = await this.client.get(`/api/v1/posts/by-id/${id}`)
    const post = raw?.post
    if (!post?.id) throw changed("post")

    const html = post.body_html ?? ""
    const text = toMarkdown(html)
    const preview = post.audience !== "everyone" && (post.hidden === true || !html || countWords(html) < (post.wordcount ?? 0) * 0.85)
    const end = Math.min(offset + maxChars, text.length)
    const { excerpt: _, ...summary } = postSummary(post, raw.publication)
    return {
      ...summary,
      access: preview ? "preview" : "full",
      ...(preview ? { access_note: "Paid post: only the preview is available to this session." } : {}),
      text: text.slice(offset, end),
      total_chars: text.length,
      next_offset: end < text.length ? end : null,
      ...(maxComments > 0 ? await this.comments(id, raw.publication?.subdomain, maxComments) : {}),
    }
  }

  /** A comments failure is reported next to the post, so it does not hide the post text. */
  private async comments(id: string, subdomain: string | undefined, max: number) {
    try {
      if (!subdomain) throw changed("publication")
      const raw = await this.client.getPublication(parsePublication(subdomain), `/api/v1/post/${id}/comments`, {
        all_comments: "true",
        sort: "best_first",
      })
      if (!Array.isArray(raw?.comments)) throw changed("comments")
      const rows: { id: string; parent_id: string | null; author: string; text: string; likes: number | null; date: string | null }[] = []
      const walk = (list: any[], parent: string | null) => {
        for (const c of list) {
          if (rows.length >= max) return
          rows.push({ id: String(c.id), parent_id: parent, author: c.name ?? "[deleted]", text: c.body ?? "", likes: c.reaction_count ?? null, date: c.date ?? null })
          if (Array.isArray(c.children)) walk(c.children, String(c.id))
        }
      }
      walk(raw.comments, null)
      return { comment_rows: rows }
    } catch (e) {
      if (!(e instanceof AppError)) throw e
      return { comment_rows: null, comments_error: { code: e.code, message: e.message } }
    }
  }

  async listSubscriptions() {
    const raw = await this.client.get("/api/v1/user/profile/self", {}, true)
    if (!Array.isArray(raw?.subscriptions)) throw changed("profile")
    return raw.subscriptions
      .filter((s: any) => s?.publication)
      .map((s: any) => ({ ...publication(s.publication), membership: s.membership_state ?? null }))
      .sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)))
  }
}

function requireQuery(query: string): string {
  const q = query.trim()
  if (!q) throw invalid("query must not be empty")
  return q
}
