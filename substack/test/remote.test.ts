import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose"
import { beforeAll, describe, expect, it } from "vitest"
import { handle, type Remote } from "../src/remote"
import { fakeFetch } from "./helpers"

const ISS = "https://team.test"
const HOST = "https://mcp.test"
const PROFILE = "substack.com/api/v1/user/profile/self"
const SEND = "substack.com/api/v1/email-login"
const VERIFY = "substack.com/api/v1/email-otp-login/complete"
let keys: ReturnType<typeof createLocalJWKSet>
let sign: (o?: { claims?: object; aud?: string; iss?: string; exp?: number; key?: CryptoKey }) => Promise<string>
let otherKey: CryptoKey

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256")
  otherKey = (await generateKeyPair("RS256")).privateKey
  keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k", alg: "RS256" }] })
  sign = ({ claims = { email: "me@x.test" }, aud = "aud", iss = ISS, exp = Math.floor(Date.now() / 1000) + 60, key = privateKey } = {}) =>
    new SignJWT({ ...claims }).setProtectedHeader({ alg: "RS256", kid: "k" }).setAudience(aud).setIssuer(iss).setExpirationTime(exp).sign(key)
})

function setup(routes: Parameters<typeof fakeFetch>[0] = {}, saved: Record<string, string> = {}, over: Partial<Remote> = {}) {
  const { fetcher, calls } = fakeFetch(routes)
  const remote: Remote = {
    issuer: ISS, audience: "aud", keys, fetcher, sleep: async () => {},
    sessions: (email) => ({
      load: async () => saved[email] ?? null,
      save: async (c) => void (saved[email] = c),
      clear: async () => void delete saved[email],
    }),
    ...over,
  }
  return { remote, calls, saved }
}

const rpc = (token: string | null, path = "/mcp", method = "POST") =>
  new Request(HOST + path, {
    method,
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token ? { "Cf-Access-Jwt-Assertion": token } : {}) },
    ...(method === "POST" ? { body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_subscriptions", arguments: {} } }) } : {}),
  })

async function login(remote: Remote, fields?: Record<string, string>, origin: string | null = HOST) {
  const headers: Record<string, string> = { "Cf-Access-Jwt-Assertion": await sign(), ...(origin ? { Origin: origin } : {}) }
  const res = await handle(new Request(`${HOST}/login`, fields ? { method: "POST", headers, body: new URLSearchParams(fields) } : { headers }), remote)
  return { res, html: await res.clone().text() }
}
const subs = () => Response.json({ subscriptions: [] })
const session = (...cookies: string[]) => () => {
  const headers = new Headers({ location: "/" })
  for (const c of cookies) headers.append("set-cookie", c)
  return new Response(null, { status: 302, headers })
}

describe("access", () => {
  it("runs a tool with the owner's own session", async () => {
    const { remote, calls } = setup({ [PROFILE]: subs }, { "me@x.test": "substack.sid=mine", "you@x.test": "substack.sid=yours" })
    const body: any = await (await handle(rpc(await sign({ claims: { email: "Me@x.test" } })), remote)).json()
    expect(body.result.structuredContent.success).toBe(true)
    expect(calls[0].cookie).toBe("substack.sid=mine")
  })

  it("rejects every request without a valid Access login, before any Substack call", async () => {
    const { remote, calls } = setup()
    const bad: Record<string, string | null> = {
      missing: null,
      garbage: "a.b.c",
      audience: await sign({ aud: "other-app" }),
      issuer: await sign({ iss: "https://evil.test" }),
      expired: await sign({ exp: 1 }),
      signature: await sign({ key: otherKey }),
      "service token": await sign({ claims: { common_name: "svc" } }),
    }
    for (const [name, token] of Object.entries(bad))
      for (const [path, method] of [["/mcp", "POST"], ["/login", "GET"], ["/login", "POST"]])
        expect((await handle(rpc(token, path, method), remote)).status, `${name} ${path}`).toBe(403)
    expect(calls).toHaveLength(0)
  })

  it("stays closed when Access is not configured", async () => {
    for (const missing of [{ audience: "" }, { issuer: undefined }])
      expect((await handle(rpc(await sign()), setup({}, {}, missing).remote)).status).toBe(403)
  })

  it("serves only its own paths", async () => {
    const { remote } = setup()
    expect((await handle(rpc(await sign(), "/other"), remote)).status).toBe(404)
    expect((await handle(rpc(await sign(), "/mcp", "GET"), remote)).status).toBe(405)
  })

  it("gives the login link when there is no session", async () => {
    expect(await (await handle(rpc(await sign()), setup().remote)).text()).toContain("https://mcp.test/login")
  })
})

describe("login page", () => {
  it("sends a code, then saves only the session cookies", async () => {
    const { remote, saved, calls } = setup({
      [SEND]: () => Response.json({}),
      [VERIFY]: session("ab_testing=1; Path=/", "substack.sid=s%3Anew; Path=/; HttpOnly", "substack.lli=L; Path=/"),
      [PROFILE]: subs,
    })
    expect((await login(remote)).html).toContain('name="email"')
    expect((await login(remote, { action: "send", email: "a@b.test" })).html).toContain('autocomplete="one-time-code"')
    const done = await login(remote, { action: "verify", email: "a@b.test", code: "123 456" })
    expect([done.res.status, done.res.headers.get("location")]).toEqual([303, `${HOST}/login`])
    expect(saved).toEqual({ "me@x.test": "substack.sid=s%3Anew; substack.lli=L" })
    expect(calls).toHaveLength(2)
    expect((await login(remote)).html).toContain("Subscriptions found: 0")
  })

  it("shows Substack's reason, escaped, and saves nothing", async () => {
    const { remote, saved, calls } = setup({ [VERIFY]: () => Response.json({ error: "<b>Wrong code</b>" }, { status: 400 }) })
    const { html } = await login(remote, { action: "verify", email: 'a"<i>@b.test', code: "123456" })
    expect(html).toContain("&#60;b&#62;Wrong code")
    expect(html).not.toMatch(/<b>|<i>/)
    expect(saved).toEqual({})
    expect(calls).toHaveLength(1) // no retry
  })

  it("does not accept a success response without a session", async () => {
    const { remote, saved } = setup({ [VERIFY]: session("substack.sid=; Max-Age=0") })
    expect((await login(remote, { action: "verify", email: "a@b.test", code: "123456" })).html).toContain("did not accept the code")
    expect(saved).toEqual({})
  })

  it("rejects bad input without calling Substack", async () => {
    const { remote, calls } = setup()
    expect((await login(remote, { action: "send", email: "nope" })).html).toContain("valid email")
    expect((await login(remote, { action: "verify", email: "a@b.test", code: "abc" })).html).toContain("digits only")
    expect((await login(remote, { action: "x" })).res.status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it("rejects forms from other websites", async () => {
    const { remote, saved, calls } = setup({}, { "me@x.test": "substack.sid=mine" })
    for (const origin of ["https://evil.test", "null", null])
      expect((await login(remote, { action: "logout" }, origin)).res.status).toBe(403)
    expect(saved).toHaveProperty(["me@x.test"])
    expect(calls).toHaveLength(0)
  })

  it("logs out", async () => {
    const { remote, saved } = setup({}, { "me@x.test": "substack.sid=mine" })
    expect((await login(remote, { action: "logout" })).res.status).toBe(303)
    expect(saved).toEqual({})
  })

  it("asks for a new login when the session expired, and keeps it when Substack is down", async () => {
    const expired = setup({ [PROFILE]: () => Response.json({}, { status: 401 }) }, { "me@x.test": "substack.sid=old" })
    expect((await login(expired.remote)).html).toContain("session expired")
    const down = setup({ [PROFILE]: () => new Response("", { status: 503 }) }, { "me@x.test": "substack.sid=ok" })
    const { html } = await login(down.remote)
    expect(html).toContain("could not be checked")
    expect(html).not.toContain("substack.sid")
  })
})
