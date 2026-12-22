# Community Research

Reddit community data retrieval: a REST API and an MCP server, both running as one native TypeScript Cloudflare Worker (`backend/`), plus a Next.js frontend on Cloudflare Workers via OpenNext (`frontend/`).

## Local Setup

```bash
cd backend
npm install
cp .dev.vars.example .dev.vars   # fill in Reddit credentials
npm run dev                      # http://localhost:8787
```

## Configuration

Secrets (set with `npx wrangler secret put NAME`, or in `.dev.vars` locally): `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `REDDIT_USER_AGENT`; optionally `REDDIT_USERNAME`, `REDDIT_PASSWORD` (not needed for read-only access). The password login only works if the Reddit app is a "script" type; otherwise the API automatically falls back to read-only client credentials.

Optional vars (see `backend/wrangler.jsonc`): `REDDIT_TIMEOUT_SECONDS` (10), `REDDIT_REPLACE_MORE_LIMIT` (32, or `none`), `MCP_RETRY_ATTEMPTS` (3), `MCP_RETRY_BACKOFF_SECONDS` (0.5), `MCP_MAX_COMMENTS` (2000), `MCP_MAX_SEARCH_LIMIT` (100), `COMMUNITY_RESEARCH_FRONTEND_URL`.

## Deploying (Cloudflare)

| Component | Where | Hostname |
| --- | --- | --- |
| API + MCP | Worker, `backend/wrangler.jsonc` | `community-research-api.doylet.net`, `community-research-mcp.doylet.net` (`/mcp`) |
| Frontend | Worker via OpenNext, `frontend/wrangler.jsonc` | `community-research.doylet.net` |

Requires `CLOUDFLARE_API_TOKEN` (Workers edit, DNS edit on `doylet.net`) and `CLOUDFLARE_ACCOUNT_ID`. No Docker or paid plan needed.

```bash
cd backend
npx wrangler secret put REDDIT_CLIENT_ID
npx wrangler secret put REDDIT_CLIENT_SECRET
npx wrangler secret put REDDIT_USER_AGENT
npm run deploy

cd ../frontend && npm run deploy
```

`backend/test/consistency.test.ts` keeps hostnames and error codes in step across backend, frontend and docs.

## Health Endpoints

- `/health`: lightweight API process health (no Reddit API call)
- `/health/reddit`: explicit Reddit connectivity diagnostics (calls Reddit API)

## MCP Server

Served by the same Worker at `/mcp` (stateless streamable HTTP, JSON responses). Tools: `fetch_thread_comments`, `search_subreddit`.

## Claude Desktop (Production)

To connect Claude Desktop to the production MCP endpoint, deploy the `community-research-mcp` Worker and use an MCP HTTP bridge.

Production MCP URL:
- https://community-research-mcp.doylet.net/mcp

macOS Claude Desktop config file:
- ~/Library/Application Support/Claude/claude_desktop_config.json

Example config:

{
  "mcpServers": {
    "fetch-reddit": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote@0.1.38",
        "https://community-research-mcp.doylet.net/mcp"
      ]
    }
  }
}

Install helper script (macOS):

./install-claude-fetch-reddit.sh

Optional bridge version override:

MCP_REMOTE_VERSION=0.1.38 ./install-claude-fetch-reddit.sh

Optional custom MCP URL:

./install-claude-fetch-reddit.sh https://community-research-mcp.doylet.net/mcp

Bridge diagnostics helper (verbose `mcp-remote` logs):

./scripts/diagnose-mcp-remote.sh

Optional URL + version override for diagnostics:

MCP_REMOTE_VERSION=0.1.38 ./scripts/diagnose-mcp-remote.sh https://community-research-mcp.doylet.net/mcp

After saving config, fully quit and reopen Claude Desktop.

## MCP Response Contract

All tools return the same response envelope:

{
  "success": true,
  "request_id": "uuid",
  "data": [ ... ],
  "error": null,
  "meta": {
    "retries": 0,
    "version": "v1"
  }
}

Failure shape:

{
  "success": false,
  "request_id": "uuid",
  "data": null,
  "error": {
    "code": "INVALID_INPUT",
    "message": "..."
  },
  "meta": {
    "retries": 0,
    "version": "v1"
  }
}

Error codes:
- INVALID_INPUT
- NOT_FOUND (thread or subreddit does not exist; HTTP 404, not retried)
- FORBIDDEN (private, quarantined or banned; HTTP 403, not retried)
- AUTH_CONFIGURATION_ERROR
- UPSTREAM_RATE_LIMIT
- UPSTREAM_UNAVAILABLE
- INTERNAL_ERROR

## Substack MCP server

`substack/` is a separate, read-only MCP server that searches Substack with your own login. It runs on your computer, or as a private Cloudflare Worker behind Cloudflare Access. See [substack/README.md](substack/README.md).

## Tests

```bash
cd backend && npm test && npm run typecheck
cd ../substack && npm test && npm run typecheck
```
