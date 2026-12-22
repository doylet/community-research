import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose"
import { AppError, ErrorCode } from "../../backend/src/errors"
import type { ClientOptions, Pacer } from "./client"
import { parseCookie } from "./cookie"
import { createServer } from "./server"

export type Env = {
  /** Cloudflare Access team URL, such as https://team.cloudflareaccess.com */
  ACCESS_TEAM_DOMAIN?: string
  /** Audience tag of the Access application in front of this Worker */
  ACCESS_AUD?: string
  /** Secret: the substack.sid value or Cookie header */
  SUBSTACK_COOKIE?: string
}

export type Deps = Pick<ClientOptions, "fetcher" | "sleep"> & { keys?: JWTVerifyGetKey }

const HINT = "Update the SUBSTACK_COOKIE secret of the substack-mcp Worker."

// A timestamp only: spaces requests between calls that share this Worker instance.
const pacer: Pacer = { next: 0 }

export async function handle(request: Request, env: Env, deps: Deps = {}): Promise<Response> {
  if (!(await isOwner(request, env, deps.keys))) return new Response("Forbidden", { status: 403 })
  if (new URL(request.url).pathname !== "/mcp") return new Response("Not found", { status: 404 })
  // Stateless server: there is no event stream to open and no session to delete.
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } })

  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  const server = createServer({ fetcher: deps.fetcher, sleep: deps.sleep, pacer, loginHint: HINT, cookie: () => cookieFrom(env) })
  await server.connect(transport)
  return transport.handleRequest(request)
}

/** Access checks the login first. This check also blocks requests that did not pass through Access. */
async function isOwner(request: Request, env: Env, keys?: JWTVerifyGetKey): Promise<boolean> {
  const { ACCESS_TEAM_DOMAIN: issuer, ACCESS_AUD: audience } = env
  const token = request.headers.get("Cf-Access-Jwt-Assertion")
  if (!issuer || !audience || !token) return false
  try {
    const { payload } = await jwtVerify(token, keys ?? createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer)), {
      issuer,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp"],
    })
    return typeof payload.email === "string" && payload.email !== "" // people only, no service tokens
  } catch (e) {
    console.warn(JSON.stringify({ event: "access_denied", reason: (e as { code?: string }).code ?? "unknown" }))
    return false
  }
}

function cookieFrom(env: Env): string | null {
  if (!env.SUBSTACK_COOKIE?.trim()) return null
  try {
    return parseCookie(env.SUBSTACK_COOKIE)
  } catch {
    throw new AppError(ErrorCode.AUTH_CONFIGURATION_ERROR, `The stored Substack session is not valid. ${HINT}`)
  }
}

export default { fetch: (request: Request, env: Env) => handle(request, env) }
