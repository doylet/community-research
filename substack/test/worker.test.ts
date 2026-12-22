import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose"
import { beforeAll, describe, expect, it } from "vitest"
import { handle, type Env } from "../src/worker"
import { fakeFetch } from "./helpers"

const ISS = "https://team.test"
const ENV: Env = { ACCESS_TEAM_DOMAIN: ISS, ACCESS_AUD: "aud", SUBSTACK_COOKIE: "secret" }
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

const request = (token: string | null, params: object = { name: "list_subscriptions", arguments: {} }, path = "/mcp", method = "POST") =>
  new Request(`https://mcp.test${path}`, {
    method,
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token ? { "Cf-Access-Jwt-Assertion": token } : {}) },
    ...(method === "POST" ? { body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }) } : {}),
  })
const PROFILE = "substack.com/api/v1/user/profile/self"

describe("remote server", () => {
  it("runs a tool for the owner with the stored cookie", async () => {
    const { fetcher, calls } = fakeFetch({ [PROFILE]: () => Response.json({ subscriptions: [] }) })
    const res = await handle(request(await sign()), ENV, { keys, fetcher, sleep: async () => {} })
    const body: any = await res.json()
    expect(body.result.structuredContent.success).toBe(true)
    expect(calls[0].cookie).toBe("substack.sid=secret")
  })

  it("rejects every request without a valid Access login, before any Substack call", async () => {
    const { fetcher, calls } = fakeFetch({})
    const bad: Record<string, string | null> = {
      missing: null,
      garbage: "a.b.c",
      audience: await sign({ aud: "other-app" }),
      issuer: await sign({ iss: "https://evil.test" }),
      expired: await sign({ exp: 1 }),
      signature: await sign({ key: otherKey }),
      "service token": await sign({ claims: { common_name: "svc" } }),
    }
    for (const [name, token] of Object.entries(bad)) expect((await handle(request(token), ENV, { keys, fetcher })).status, name).toBe(403)
    expect(calls).toHaveLength(0)
  })

  it("stays closed when Access is not configured", async () => {
    const token = await sign()
    for (const missing of [{ ACCESS_AUD: "" }, { ACCESS_TEAM_DOMAIN: undefined }])
      expect((await handle(request(token), { ...ENV, ...missing }, { keys })).status).toBe(403)
  })

  it("serves only POST /mcp", async () => {
    const token = await sign()
    expect((await handle(request(token, {}, "/other"), ENV, { keys })).status).toBe(404)
    expect((await handle(request(token, {}, "/mcp", "GET"), ENV, { keys })).status).toBe(405)
  })

  it("explains a missing or invalid cookie without showing it", async () => {
    for (const SUBSTACK_COOKIE of [undefined, "bad secret value"]) {
      const text = await (await handle(request(await sign()), { ...ENV, SUBSTACK_COOKIE }, { keys })).text()
      expect(text).toContain("SUBSTACK_COOKIE secret")
      expect(text).not.toContain("bad secret")
    }
  })
})
