import { describe, expect, it } from "vitest"
import { call, comment, ENV, fakeFetch, threadListing } from "./helpers"

describe("routes", () => {
  it("health", async () => {
    const { f } = fakeFetch({})
    const r = await call("/health", f)
    expect(await r.json()).toEqual({ status: "healthy", service: "community-research-api" })
  })

  it("redirects root to frontend", async () => {
    const { f } = fakeFetch({})
    const r = await call("/", f, { ...ENV, COMMUNITY_RESEARCH_FRONTEND_URL: "https://fe.test" })
    expect(r.status).toBe(302)
    expect(r.headers.get("location")).toBe("https://fe.test/")
  })

  it("thread returns envelope with BFS comments and urls", async () => {
    const { f } = fakeFetch({
      "/comments/abc123": () => Response.json(threadListing([comment("c1", "a", { data: { children: [comment("c3", "nested")] } }), comment("c2", "b")])),
    })
    const body: any = await (await call("/api/thread?thread_id=abc123", f)).json()
    expect(body.success).toBe(true)
    expect(body.meta).toEqual({ retries: 1, version: "v1" })
    expect(body.data.map((r: any) => r.id)).toEqual(["abc123", "c1", "c2", "c3"])
    expect(body.data[0].text).toBe("T\n\nS")
    expect(body.data[0].url).toBe("https://reddit.com/r/x/abc123")
  })

  it("max_comments truncates and include_url=0 drops url", async () => {
    const { f } = fakeFetch({ "/comments/abc123": () => Response.json(threadListing([comment("c1", "a"), comment("c2", "b")])) })
    const body: any = await (await call("/api/thread?id=abc123&max_comments=1&include_url=0", f)).json()
    expect(body.data).toHaveLength(2)
    expect(body.data[1]).not.toHaveProperty("url")
  })

  it("expands more placeholders", async () => {
    const { f, calls } = fakeFetch({
      "/comments/abc123": () => Response.json(threadListing([{ kind: "more", data: { count: 1, children: ["c9"] } }])),
      "/api/morechildren": () => Response.json({ json: { data: { things: [comment("c9", "late")] } } }),
    })
    const body: any = await (await call("/api/thread?thread_id=abc123", f)).json()
    expect(body.data.map((r: any) => r.id)).toEqual(["abc123", "c9"])
    expect(calls).toContain("/api/morechildren")
  })

  it("rejects bad input", async () => {
    const { f } = fakeFetch({})
    const r = await call("/api/thread?thread_id=!!", f)
    expect(r.status).toBe(400)
    expect(((await r.json()) as any).error.code).toBe("INVALID_INPUT")
    expect((await call("/api/thread?thread_id=abc123&max_comments=x", f)).status).toBe(400)
    expect((await call("/api/search_posts?subreddit=python&query=x&limit=500", f)).status).toBe(400)
    expect((await call("/api/search_posts?subreddit=python&query=x&sort=bad", f)).status).toBe(400)
  })

  it("search returns rows", async () => {
    const { f } = fakeFetch({
      "/r/python/search": () =>
        Response.json({ data: { children: [{ data: { id: "p1", title: "Hi", author: null, score: 2, permalink: "/r/python/p1", num_comments: 3, created_utc: 1, selftext: "x".repeat(600) } }] } }),
    })
    const body: any = await (await call("/api/search_posts?subreddit=python&query=flask", f)).json()
    expect(body.data[0]).toMatchObject({ id: "p1", author: "[deleted]", url: "https://reddit.com/r/python/p1" })
    expect(body.data[0].selftext).toHaveLength(500)
  })

  it.each(["", "&subreddit="])("search defaults a missing subreddit to all (%j)", async (param) => {
    const { f, calls } = fakeFetch({ "/r/all/search": () => Response.json({ data: { children: [{ data: { id: "p1", title: "Hi", permalink: "/r/x/p1" } }] } }) })
    expect((await call(`/api/search_posts?query=flask${param}`, f)).status).toBe(200)
    expect(calls).toContain("/r/all/search")
  })

  it.each([
    [404, "NOT_FOUND", 404],
    [403, "FORBIDDEN", 403],
    [429, "UPSTREAM_RATE_LIMIT", 429],
    [302, "NOT_FOUND", 404],
  ])("maps reddit %i to %s", async (status, code, http) => {
    const { f } = fakeFetch({ "/comments/abc123": () => new Response("", { status }) })
    const r = await call("/api/thread?thread_id=abc123", f)
    expect(r.status).toBe(http)
    expect(((await r.json()) as any).error.code).toBe(code)
  })

  it("retries upstream 5xx then succeeds", async () => {
    let n = 0
    const { f } = fakeFetch({
      "/comments/abc123": () => (++n < 3 ? new Response("", { status: 503 }) : Response.json(threadListing([]))),
    })
    const body: any = await (await call("/api/thread?thread_id=abc123", f)).json()
    expect(body.success).toBe(true)
    expect(body.meta.retries).toBe(3)
  })

  it("gives up with UPSTREAM_UNAVAILABLE", async () => {
    const { f } = fakeFetch({ "/comments/abc123": () => new Response("", { status: 500 }) })
    const r = await call("/api/thread?thread_id=abc123", f)
    expect(r.status).toBe(503)
  })

  it("missing credentials is an auth configuration error", async () => {
    const { f } = fakeFetch({})
    const r = await call("/api/thread?thread_id=abc123", f, {})
    expect(r.status).toBe(401)
  })

  it("unknown subreddit redirect maps to Subreddit was not found", async () => {
    const { f } = fakeFetch({ "/r/nosuchsub/search": () => new Response("", { status: 302 }) })
    const body: any = await (await call("/api/search_posts?subreddit=nosuchsub&query=x", f)).json()
    expect(body.error.message).toBe("Subreddit was not found")
  })
})

describe("/search csv", () => {
  it("exports pandas-style csv", async () => {
    const { f } = fakeFetch({ "/comments/abc123": () => Response.json(threadListing([comment("c1", 'say "hi", ok\nbye')])) })
    const r = await call("/search?id=abc123", f)
    expect(r.headers.get("content-disposition")).toBe("attachment; filename=thread_abc123.csv")
    expect(await r.text()).toBe(
      'type,author,text,score,id,parent_id,created_utc\n' +
        'post,op,"T\n\nS",5,abc123,,1694000000.0\n' +
        'comment,u,"say ""hi"", ok\nbye",1,c1,t3_abc123,1694000000.0\n',
    )
  })

  it("errors with friendly messages", async () => {
    const { f } = fakeFetch({})
    expect(await (await call("/search", f)).text()).toBe("Missing thread ID")
    const bad = await call("/search?id=!", f)
    expect(bad.status).toBe(400)
    expect(await bad.text()).toContain("Invalid Reddit thread ID")
  })

  it("falls back to client credentials when the password grant is refused", async () => {
    const grants: string[] = []
    const f = (async (input: any, init?: RequestInit) => {
      const url = new URL(String(input))
      if (url.pathname === "/api/v1/access_token") {
        const grant = new URLSearchParams(String(init?.body)).get("grant_type")!
        grants.push(grant)
        if (grant === "password") return Response.json({ error: "unauthorized_client" }, { status: 401 })
        return Response.json({ access_token: "tok", expires_in: 3600 })
      }
      return Response.json(threadListing([]))
    }) as typeof fetch
    const r = await call("/api/thread?thread_id=abc123", f, { ...ENV, REDDIT_USERNAME: "u", REDDIT_PASSWORD: "p" })
    expect(r.status).toBe(200)
    expect(grants).toEqual(["password", "client_credentials"])
  })
})
