# Substack MCP server (local)

A read-only MCP server that searches Substack and reads posts with your own login. It runs on your computer over stdio. Do not deploy it: anyone who can call it reads with your account.

## Set up

Needs Node.js 22 or later.

```bash
cd substack
npm install
npm run build
npm run login           # optional: saves your session cookie
npm run check           # tests each endpoint against live Substack
npm run install-claude  # adds the server to Claude Desktop
```

Then fully quit and reopen Claude Desktop. For Claude Code, run this in the `substack` folder instead of the last command:

```bash
claude mcp add --scope user substack -- node "$PWD/dist/substack-mcp.cjs"
```

After you pull changes, run `npm install && npm run build` again.

## Tools

| Tool | Purpose | Login |
| --- | --- | --- |
| `search_substack` | Search all posts, notes or publications | No |
| `search_publication` | Search one publication, or list its latest posts | No |
| `fetch_post` | Read a post as Markdown, with optional comments | Only for the full text of paid posts |
| `list_subscriptions` | List your subscriptions | Yes |

Responses use the envelope and error codes in the [main README](../README.md#mcp-response-contract). `meta.retries` counts repeated requests. `fetch_post` returns `access: "preview"` when your account cannot read the full post.

Limits: Substack publications on a custom domain must be given by subdomain or post ID, which the search tools return. Comments on subscriber-only posts can be missing, because comments are read without the cookie.

## Session cookie

- `npm run login` asks for the `substack.sid` value with hidden input. For a paid post that still shows a preview, log in again with `substack.sid=...; substack.lli=...`.
- It is stored unencrypted in `~/.config/community-research/substack-cookie`, readable only by your user (file permissions do not apply on Windows). `SUBSTACK_COOKIE_FILE` changes the location.
- It is sent only to `https://substack.com`, never to publication hosts or redirect targets.
- It expires after about 90 days. Run `npm run login` again; no restart is needed.
- `npm run logout` deletes the local copy. To end the session itself, sign out on Substack.

## Terms and request volume

This uses undocumented Substack endpoints, which can change without notice. Substack's [Terms of Use](https://substack.com/tos) prohibit crawling and scraping, with no stated exception for research, so use can put your account at risk. The server runs only when a tool is called, sends one request at a time at least one second apart, returns one page per call, and stores no Substack content.

## Tests

```bash
npm test && npm run typecheck
```
