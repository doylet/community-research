import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { createServer } from "../src/server"

export type Call = { url: URL; cookie: string | null }
type Route = (url: URL) => Response

export function fakeFetch(routes: Record<string, Route>) {
  const calls: Call[] = []
  const fetcher = (async (input: any, init?: RequestInit) => {
    const url = new URL(String(input))
    calls.push({ url, cookie: new Headers(init?.headers).get("cookie") })
    return routes[url.host + url.pathname]?.(url) ?? new Response("", { status: 404 })
  }) as typeof fetch
  return { fetcher, calls }
}

export async function connect(routes: Record<string, Route>, cookie: string | null = null) {
  const { fetcher, calls } = fakeFetch(routes)
  const sleeps: number[] = []
  const server = createServer({ fetcher, cookie: () => cookie, loginHint: "Run `npm run login`.", sleep: async (ms) => void sleeps.push(ms), now: () => 0 })
  const client = new Client({ name: "test", version: "1" })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })).structuredContent as any
  return { client, call, calls, sleeps }
}

export const post = (over: object = {}) => ({
  id: 42, title: "T", audience: "everyone", wordcount: 3, body_html: "<p>one two three</p>",
  canonical_url: "https://pub.substack.com/p/t", publishedBylines: [{ name: "Ann" }], ...over,
})
export const pub = (over: object = {}) => ({ name: "Pub", subdomain: "pub", base_url: "https://pub.substack.com", ...over })
