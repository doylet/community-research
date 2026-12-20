import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { z } from "zod"
import { failure, success } from "./errors"
import type { RedditService } from "./service"

export function createMcpServer(service: RedditService): McpServer {
  const server = new McpServer({ name: "community-research", version: "1.0.0" })
  const reply = (envelope: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(envelope) }], structuredContent: envelope as Record<string, unknown> })

  server.registerTool(
    "fetch_thread_comments",
    {
      description:
        "Fetch a Reddit thread (the post plus its comments) by thread ID. Returns a success/error envelope whose data is a list of post and comment rows.",
      inputSchema: {
        thread_id: z.string().describe("Reddit thread ID, e.g. 1abc23"),
        max_comments: z.number().int().min(1).default(2000).describe("Maximum comments to return"),
      },
    },
    async ({ thread_id, max_comments }) => {
      try {
        const { result, retries } = await service.fetchThread(thread_id, max_comments, true)
        return reply(success(result, retries))
      } catch (e) {
        return reply(failure(e))
      }
    },
  )

  server.registerTool(
    "search_subreddit",
    {
      description: "Search posts in a subreddit, or across all of Reddit by default. Returns a success/error envelope whose data is a list of matching posts.",
      inputSchema: {
        subreddit: z.string().default("all").describe("Subreddit name without the r/ prefix; use 'all' to search across Reddit"),
        query: z.string().describe("Search query"),
        limit: z.number().int().min(1).max(100).default(25).describe("Maximum posts to return"),
        sort: z.string().default("relevance").describe("relevance, hot, top, new or comments"),
      },
    },
    async ({ subreddit, query, limit, sort }) => {
      try {
        const { result, retries } = await service.searchPosts(subreddit, query, limit, sort)
        return reply(success(result, retries))
      } catch (e) {
        return reply(failure(e))
      }
    },
  )
  return server
}

export async function handleMcp(request: Request, service: RedditService): Promise<Response> {
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  await createMcpServer(service).connect(transport)
  return transport.handleRequest(request)
}
