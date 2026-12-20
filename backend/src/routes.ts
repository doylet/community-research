import { AppError, ErrorCode, failure, success } from "./errors"
import { loadConfig, type Env } from "./config"
import { RedditService, type ThreadRow } from "./service"
import { threadToCsv } from "./csv"
import { handleMcp } from "./mcp"
import type { Fetcher } from "./reddit"

const CSV_ERROR_MESSAGES: Record<string, string> = {
  INVALID_INPUT: "Invalid Reddit thread ID. Please check the thread ID and try again.",
  NOT_FOUND: "Reddit thread not found. Please verify the thread ID.",
  FORBIDDEN: "Access forbidden. The subreddit may be private or restricted.",
  AUTH_CONFIGURATION_ERROR: "Reddit API authentication error. Please check your API credentials.",
  UPSTREAM_RATE_LIMIT: "Rate limit exceeded. Please try again later.",
  UPSTREAM_UNAVAILABLE: "Reddit is temporarily unavailable. Please try again later.",
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "*",
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  })
}

function parseInteger(raw: string | null, name: string): number | undefined {
  if (raw === null || raw === "") return undefined
  if (!/^[+-]?\d+$/.test(raw.trim())) throw new AppError(ErrorCode.INVALID_INPUT, `${name} must be an integer`)
  return Number(raw)
}

export async function handleRequest(
  request: Request,
  env: Env,
  fetcher?: Fetcher,
  sleep?: (ms: number) => Promise<void>,
): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname.replace(/(.)\/$/, "$1")
  const cfg = loadConfig(env)
  const service = new RedditService(cfg, fetcher, sleep)

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS })

  if (path === "/mcp") return handleMcp(request, service)

  try {
    switch (path) {
      case "/":
      case "/about":
      case "/redirect":
        return Response.redirect(cfg.frontendUrl, 302)
      case "/health":
        return json({ status: "healthy", service: "community-research-api" })
      case "/health/reddit":
        try {
          await service.checkSubreddit("test")
          return json({ status: "healthy", reddit_api: "connected", read_only: service.client.isReadOnly() })
        } catch (e) {
          return json({ status: "error", error: (e as Error).message }, 500)
        }
      case "/test":
        try {
          const s = await service.fetchSubmission("16k5n6l")
          return json({ ...s, read_only: service.client.isReadOnly() })
        } catch (e) {
          return json({ error: (e as Error).message, error_type: (e as Error).constructor.name }, 500)
        }
      case "/api/thread": {
        const id = url.searchParams.get("thread_id") ?? url.searchParams.get("id")
        const max = parseInteger(url.searchParams.get("max_comments"), "max_comments")
        const inc = !["0", "false", "no"].includes((url.searchParams.get("include_url") ?? "1").toLowerCase())
        const { result, retries } = await service.fetchThread(id ?? "", max, inc)
        return json(success(result, retries))
      }
      case "/api/search_posts": {
        const limit = parseInteger(url.searchParams.get("limit"), "limit") ?? 25
        const { result, retries } = await service.searchPosts(
          url.searchParams.get("subreddit")?.trim() || "all",
          url.searchParams.get("query") ?? "",
          limit,
          url.searchParams.get("sort") ?? "relevance",
        )
        return json(success(result, retries))
      }
      case "/search": {
        const id = url.searchParams.get("id")
        if (!id) return new Response("Missing thread ID", { status: 400, headers: CORS })
        try {
          const { result } = await service.fetchThread(id, undefined, false)
          return new Response(threadToCsv(result as ThreadRow[]), {
            headers: {
              "Content-Type": "text/csv; charset=utf-8",
              "Content-Disposition": `attachment; filename=thread_${id}.csv`,
              ...CORS,
            },
          })
        } catch (e) {
          if (e instanceof AppError) {
            return new Response(CSV_ERROR_MESSAGES[e.code] ?? "Error processing Reddit thread. Please try again later.", {
              status: e.status,
              headers: CORS,
            })
          }
          return new Response("Error processing Reddit thread. Please try again later.", { status: 500, headers: CORS })
        }
      }
      default:
        return json({ error: "Not found" }, 404)
    }
  } catch (e) {
    const envelope = failure(e)
    return json(envelope, e instanceof AppError ? e.status : 500)
  }
}
