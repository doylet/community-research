import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { ErrorCode } from "../src/errors"

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8")

describe("cross-project consistency", () => {
  it("frontend has a notification for every backend error code", () => {
    const fe = read("../../frontend/lib/api-errors.ts")
    for (const code of Object.values(ErrorCode)) expect(fe, code).toMatch(new RegExp(`\\b${code}\\b`))
  })

  it("wrangler routes match the URLs the frontend uses", () => {
    const wr = read("../wrangler.jsonc")
    const endpoints = read("../../frontend/lib/endpoints.ts")
    for (const host of ["community-research-api.doylet.net", "community-research-mcp.doylet.net"]) {
      expect(wr).toContain(host)
      expect(endpoints).toContain(host)
    }
    expect(endpoints).toContain("community-research-mcp.doylet.net/mcp")
  })

  it("no Render URLs remain", () => {
    for (const p of ["../../README.md", "../../frontend/lib/endpoints.ts", "../../install-claude-fetch-reddit.sh"]) {
      expect(read(p)).not.toContain("onrender.com")
    }
  })
})
