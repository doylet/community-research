import { describe, expect, it } from "vitest"
import { connect, post, pub } from "./helpers"

const SEARCH = "substack.com/api/v1/top/search"
const BY_ID = "substack.com/api/v1/posts/by-id/42"
const ARCHIVE = "pub.substack.com/api/v1/archive"
const COOKIE = "substack.sid=secret"
const json = (body: unknown, init?: ResponseInit) => () => Response.json(body, init)
const redirect = (to: string) => () => new Response(null, { status: 301, headers: { location: to } })

describe("tools", () => {
  it("lists four read-only tools", async () => {
    const { client } = await connect({})
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(["fetch_post", "list_subscriptions", "search_publication", "search_substack"])
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true)
  })

  it("searches posts and notes, filters, and passes the cursor", async () => {
    const items = [
      { type: "post", post: post(), publication: pub() },
      { type: "comment", comment: { id: 7, body: "hi", handle: "bo", name: "Bo" } },
      { type: "profileSearchResults", results: [] },
    ]
    const { call, calls } = await connect({ [SEARCH]: json({ items, nextCursor: "n2" }) })
    const all = await call("search_substack", { query: "ai", cursor: "n1" })
    expect(all.data.results.map((r: any) => r.type)).toEqual(["post", "note"])
    expect(all.data.results[0]).toMatchObject({ id: "42", publication: { subdomain: "pub" } })
    expect(all.data.next_cursor).toBe("n2")
    expect(calls[0].url.searchParams.get("cursor")).toBe("n1")
    expect((await call("search_substack", { query: "ai", type: "notes" })).data.results).toHaveLength(1)
  })

  it("searches publications", async () => {
    const { call } = await connect({ "substack.com/api/v1/platform/search": json({ results: [{ type: "publication", publication: pub() }] }) })
    expect((await call("search_substack", { query: "ai", type: "publications" })).data.results[0]).toMatchObject({ type: "publication", subdomain: "pub" })
  })

  it("accepts both archive response shapes", async () => {
    for (const [body, cursor] of [[[post()], null], [{ posts: [post()], nextCursor: "c" }, "c"]] as const) {
      const { call } = await connect({ [ARCHIVE]: json(body) })
      const res = await call("search_publication", { publication: "https://pub.substack.com/archive", query: "x" })
      expect(res.data.results).toHaveLength(1)
      expect(res.data.next_cursor).toBe(cursor)
    }
  })

  it("reads a long post in parts", async () => {
    const { call } = await connect({ [BY_ID]: json({ post: post({ body_html: `<p>${"a".repeat(1500)}</p>` }), publication: pub() }) })
    const one = (await call("fetch_post", { post: "42", max_chars: 1000 })).data
    expect([one.text.length, one.next_offset, one.total_chars, one.access]).toEqual([1000, 1000, 1500, "full"])
    const two = (await call("fetch_post", { post: "42", max_chars: 1000, offset: 1000 })).data
    expect([two.text.length, two.next_offset]).toEqual([500, null])
  })

  it("resolves a post URL to its ID", async () => {
    const { call } = await connect({ "pub.substack.com/api/v1/posts/t": json(post()), [BY_ID]: json({ post: post(), publication: pub() }) })
    expect((await call("fetch_post", { post: "https://pub.substack.com/p/t?utm=1" })).data.id).toBe("42")
  })

  it("marks a paid preview, but not a paid post with its full text", async () => {
    const paid = { audience: "only_paid" }
    const a = await connect({ [BY_ID]: json({ post: post({ ...paid, wordcount: 100, hidden: true }), publication: pub() }) })
    expect((await a.call("fetch_post", { post: "42" })).data.access).toBe("preview")
    const b = await connect({ [BY_ID]: json({ post: post(paid), publication: pub() }) }, COOKIE)
    expect((await b.call("fetch_post", { post: "42" })).data.access).toBe("full")
  })

  it("flattens comments, and keeps the post when comments fail", async () => {
    const comments = [{ id: 1, name: "A", body: "x", children: [{ id: 2, name: "B", body: "y" }] }, { id: 3, body: "z" }]
    const byId = { [BY_ID]: json({ post: post(), publication: pub() }) }
    const ok = await connect({ ...byId, "pub.substack.com/api/v1/post/42/comments": json({ comments }) })
    const rows = (await ok.call("fetch_post", { post: "42", max_comments: 2 })).data.comment_rows
    expect(rows.map((r: any) => [r.id, r.parent_id])).toEqual([["1", null], ["2", "1"]])
    const bad = (await (await connect(byId)).call("fetch_post", { post: "42", max_comments: 2 })).data
    expect(bad.text).toBe("one two three")
    expect(bad.comments_error.code).toBe("NOT_FOUND")
  })

  it("lists subscriptions without other profile data", async () => {
    const { call } = await connect({ "substack.com/api/v1/user/profile/self": json({ email: "me@x.test", subscriptions: [{ membership_state: "subscribed", publication: pub() }] }) }, COOKIE)
    const res = await call("list_subscriptions")
    expect(res.data).toEqual([{ name: "Pub", subdomain: "pub", url: "https://pub.substack.com", author: null, membership: "subscribed" }])
  })
})

describe("session safety", () => {
  it("sends the cookie to substack.com only", async () => {
    const { call, calls } = await connect({
      [BY_ID]: json({ post: post(), publication: pub() }),
      "pub.substack.com/api/v1/post/42/comments": redirect("https://pub.example.com/api/v1/post/42/comments"),
      "pub.example.com/api/v1/post/42/comments": json({ comments: [] }),
    }, COOKIE)
    expect((await call("fetch_post", { post: "42", max_comments: 5 })).data.comment_rows).toEqual([])
    expect(calls.map((c) => [c.url.host, c.cookie])).toEqual([["substack.com", COOKIE], ["pub.substack.com", null], ["pub.example.com", null]])
    expect(calls[2].url.searchParams.get("all_comments")).toBe("true")
  })

  it("drops the cookie when substack.com redirects to another host", async () => {
    const { call, calls } = await connect({ [BY_ID]: redirect("https://other.example.com/api/v1/posts/by-id/42") }, COOKIE)
    await call("fetch_post", { post: "42" })
    expect(calls[1].cookie).toBeNull()
  })

  it("does not follow redirects to private hosts, http or other paths", async () => {
    for (const to of ["https://127.0.0.1/api/v1/archive", "https://[::1]/api/v1/archive", "https://localhost/api/v1/archive", "http://x.example.com/api/v1/archive", "https://x.example.com/other"]) {
      const { call, calls } = await connect({ [ARCHIVE]: redirect(to) })
      expect((await call("search_publication", { publication: "pub" })).error.code, to).toBe("NOT_FOUND")
      expect(calls).toHaveLength(1)
    }
  })

  it("rejects hosts outside Substack without a request", async () => {
    const { call, calls } = await connect({}, COOKIE)
    for (const publication of ["evil.com", "a.b.substack.com", "x@evil.com", "", "pub.substack.com.evil.com"])
      expect((await call("search_publication", { publication })).error.code, publication).toBe("INVALID_INPUT")
    for (const p of ["https://evil.com/p/t", "https://pub.substack.com.evil.com/p/t", "../x"])
      expect((await call("fetch_post", { post: p })).error.code, p).toBe("INVALID_INPUT")
    expect(calls).toHaveLength(0)
  })
})

describe("errors and pacing", () => {
  it("needs a login for subscriptions and makes no request without one", async () => {
    const { call, calls } = await connect({})
    expect((await call("list_subscriptions")).error.code).toBe("AUTH_CONFIGURATION_ERROR")
    expect(calls).toHaveLength(0)
  })

  it("explains an expired session without showing the cookie", async () => {
    const { call } = await connect({ "substack.com/api/v1/user/profile/self": json({}, { status: 401 }) }, COOKIE)
    const res = await call("list_subscriptions")
    expect(res.error.message).toMatch(/expired.*npm run login/)
    expect(JSON.stringify(res)).not.toContain("secret")
  })

  it("retries a rate limit with backoff, then succeeds", async () => {
    let n = 0
    const { call, sleeps } = await connect({ [SEARCH]: () => (n++ ? Response.json({ items: [] }) : new Response("", { status: 429, headers: { "retry-after": "3" } })) })
    const res = await call("search_substack", { query: "x" })
    expect([res.success, res.meta.retries]).toEqual([true, 1])
    expect(sleeps).toContain(3000)
  })

  it("stops after two retries, and at once for a long Retry-After", async () => {
    const a = await connect({ [SEARCH]: json({}, { status: 503 }) })
    expect((await a.call("search_substack", { query: "x" })).error.code).toBe("UPSTREAM_UNAVAILABLE")
    expect(a.calls).toHaveLength(3)
    const b = await connect({ [SEARCH]: json({}, { status: 429, headers: { "retry-after": "600" } }) })
    expect((await b.call("search_substack", { query: "x" })).error.code).toBe("UPSTREAM_RATE_LIMIT")
    expect(b.calls).toHaveLength(1)
  })

  it("spaces requests one second apart", async () => {
    const { call, sleeps } = await connect({ [SEARCH]: json({ items: [] }) })
    await Promise.all([call("search_substack", { query: "a" }), call("search_substack", { query: "b" })])
    expect(sleeps).toEqual([1000])
  })

  it("reports a changed response shape", async () => {
    const { call } = await connect({ [SEARCH]: json({ hits: [] }) })
    expect((await call("search_substack", { query: "x" })).error.message).toMatch(/may have changed/)
  })
})
