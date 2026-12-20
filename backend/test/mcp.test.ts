import { describe, expect, it } from "vitest"
import { call, comment, ENV, fakeFetch, threadListing } from "./helpers"

const rpc = (method: string, params: unknown, id = 1) => ({
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
})

describe("/mcp", () => {
  it("lists both tools", async () => {
    const { f } = fakeFetch({})
    const body: any = await (await call("/mcp", f, ENV, rpc("tools/list", {}))).json()
    expect(body.result.tools.map((t: any) => t.name).sort()).toEqual(["fetch_thread_comments", "search_subreddit"])
  })

  it("fetch_thread_comments returns the envelope", async () => {
    const { f } = fakeFetch({ "/comments/abc123": () => Response.json(threadListing([comment("c1", "a")])) })
    const res: any = await (await call("/mcp", f, ENV, rpc("tools/call", { name: "fetch_thread_comments", arguments: { thread_id: "abc123" } }))).json()
    const env = JSON.parse(res.result.content[0].text)
    expect(env.success).toBe(true)
    expect(env.meta.version).toBe("v1")
    expect(env.data).toHaveLength(2)
  })

  it("search_subreddit defaults to all", async () => {
    const { f, calls } = fakeFetch({ "/r/all/search": () => Response.json({ data: { children: [{ data: { id: "p1", title: "Hi", permalink: "/r/x/p1" } }] } }) })
    const res: any = await (await call("/mcp", f, ENV, rpc("tools/call", { name: "search_subreddit", arguments: { query: "flask" } }))).json()
    expect(JSON.parse(res.result.content[0].text).success).toBe(true)
    expect(calls).toContain("/r/all/search")
  })

  it("invalid input yields an error envelope", async () => {
    const { f } = fakeFetch({})
    const res: any = await (await call("/mcp", f, ENV, rpc("tools/call", { name: "fetch_thread_comments", arguments: { thread_id: "bad" } }))).json()
    const env = JSON.parse(res.result.content[0].text)
    expect(env.success).toBe(false)
    expect(env.error.code).toBe("INVALID_INPUT")
  })
})
