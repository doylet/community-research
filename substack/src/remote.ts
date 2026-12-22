import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose"
import type { ClientOptions, Pacer } from "./client"
import { handleLogin } from "./login"
import { createServer } from "./server"

export type SessionStore = {
  load(): Promise<string | null>
  save(cookie: string): Promise<void>
  clear(): Promise<void>
}

export type Remote = Pick<ClientOptions, "fetcher" | "sleep"> & {
  issuer?: string
  audience?: string
  /** Each verified email address has its own Substack session. */
  sessions: (email: string) => SessionStore
  keys?: JWTVerifyGetKey
}

// A timestamp only: spaces requests between calls that share this Worker instance.
const pacer: Pacer = { next: 0 }

export async function handle(request: Request, remote: Remote): Promise<Response> {
  const email = await verifiedEmail(request, remote)
  if (!email) return new Response("Forbidden", { status: 403 })

  const url = new URL(request.url)
  const store = remote.sessions(email)
  const client: ClientOptions = {
    fetcher: remote.fetcher,
    sleep: remote.sleep,
    pacer,
    loginHint: `Ask the user to open ${url.origin}/login and log in.`,
    cookie: () => store.load(),
  }
  if (url.pathname === "/") return Response.redirect(`${url.origin}/login`, 302)
  if (url.pathname === "/login") return handleLogin(request, store, client)
  if (url.pathname !== "/mcp") return new Response("Not found", { status: 404 })
  // Stateless server: there is no event stream to open and no session to delete.
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } })

  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  await createServer(client).connect(transport)
  return transport.handleRequest(request)
}

/** Access checks the login first. This check also blocks requests that did not pass through Access. */
async function verifiedEmail(request: Request, { issuer, audience, keys }: Remote): Promise<string | null> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion")
  if (!issuer || !audience || !token) return null
  try {
    const { payload } = await jwtVerify(token, keys ?? createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer)), {
      issuer,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp"],
    })
    // People only: service tokens have no email.
    return typeof payload.email === "string" && payload.email ? payload.email.toLowerCase() : null
  } catch (e) {
    console.warn(JSON.stringify({ event: "access_denied", reason: (e as { code?: string }).code ?? "unknown" }))
    return null
  }
}
