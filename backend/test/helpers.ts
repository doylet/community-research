import { handleRequest } from "../src/routes"
import { resetTokenCache } from "../src/reddit"

export const ENV = { REDDIT_CLIENT_ID: "id", REDDIT_CLIENT_SECRET: "secret" }

type Route = (url: URL, init?: RequestInit) => Response | Promise<Response>

export function fakeFetch(routes: Record<string, Route>) {
  const calls: string[] = []
  const f = (async (input: any, init?: RequestInit) => {
    const url = new URL(String(input))
    calls.push(url.pathname)
    if (url.pathname === "/api/v1/access_token") {
      return Response.json({ access_token: "tok", expires_in: 3600 })
    }
    const route = routes[url.pathname]
    if (!route) return new Response("nope", { status: 500 })
    return route(url, init)
  }) as typeof fetch
  return { f, calls }
}

export function call(path: string, f: typeof fetch, env: any = ENV, init?: RequestInit) {
  resetTokenCache()
  return handleRequest(new Request(`https://api.test${path}`, init), env, f, async () => {})
}

export const comment = (id: string, body: string, replies?: any) => ({
  kind: "t1",
  data: { id, body, author: "u", score: 1, parent_id: "t3_abc123", created_utc: 1694000000, permalink: `/r/x/c/${id}`, replies: replies ?? "" },
})

export const threadListing = (children: any[]) => [
  { data: { children: [{ data: { id: "abc123", title: "T", selftext: "S", author: "op", score: 5, created_utc: 1694000000, permalink: "/r/x/abc123" } }] } },
  { data: { children } },
]
