# Substack MCP server

A read-only MCP server that searches Substack and reads posts with your own login. It has two versions with the same tools:

- **Local:** runs on your computer over stdio, for Claude Desktop and Claude Code.
- **Remote:** a Cloudflare Worker for one person, for Claude on iOS and the web. Cloudflare Access handles the login.

## Set up the local version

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

## Session cookie (local version)

- `npm run login` asks for the `substack.sid` value with hidden input. For a paid post that still shows a preview, log in again with `substack.sid=...; substack.lli=...`.
- It is stored unencrypted in `~/.config/community-research/substack-cookie`, readable only by your user (file permissions do not apply on Windows). `SUBSTACK_COOKIE_FILE` changes the location.
- It is sent only to `https://substack.com`, never to publication hosts or redirect targets.
- It expires after about 90 days. Run `npm run login` again; no restart is needed.
- `npm run logout` deletes the local copy. To end the session itself, sign out on Substack.

## Remote version (Cloudflare)

The Worker `substack-mcp` serves `https://substack-mcp.doylet.net/mcp`. The Access application `substack-mcp` allows one email address and uses Managed OAuth (beta), so Claude can sign in. The Worker also verifies the Access token on every request, and returns 403 without one.

**Never remove the Access application or add a bypass policy to it.** If you recreate it, update `ACCESS_AUD` in `wrangler.jsonc`.

```bash
npm install
npx wrangler login      # once per computer
npm run deploy
```

Then add it to Claude: on claude.ai, open the connector settings, add a custom connector with the URL above, and sign in with the emailed PIN. The connector is then available in the iOS app. Claude asks you to sign in again after about two weeks.

Search and free posts need no Substack login. For paid posts and subscriptions, open `https://substack-mcp.doylet.net/login` on any device, enter your Substack email, and enter the code that Substack emails you. When the session expires, Claude gives you this link again.

- The page stores only the Substack session cookie, in a private Durable Object that Cloudflare encrypts at rest. It never stores your Substack email or the code. Each Access email address has its own session.
- **Log out** on the page deletes the stored session. To end the session itself, sign out of all devices on Substack.
- The login uses undocumented Substack endpoints. If Substack blocks it, use the local version.
- One-second spacing applies within each Worker instance. Cloudflare can run more than one instance.

## Terms and request volume

This uses undocumented Substack endpoints, which can change without notice. Substack's [Terms of Use](https://substack.com/tos) prohibit crawling and scraping, with no stated exception for research, so use can put your account at risk. Requests from the remote version come from Cloudflare, which Substack may be more likely to limit. The server runs only when a tool is called, sends one request at a time at least one second apart, returns one page per call, and stores no Substack content.

## Tests

```bash
npm test && npm run typecheck
```
