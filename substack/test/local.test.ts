import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { installClaude } from "../src/install"
import { toMarkdown } from "../src/markdown"
import { parseCookie } from "../src/cookie"
import { deleteCookie, loadCookie, saveCookie } from "../src/session"

const dir = () => mkdtempSync(join(tmpdir(), "substack-"))

describe("session file", () => {
  it("accepts a bare value or a header, and keeps only session cookies", () => {
    expect(parseCookie(" s%3Aabc.def \n")).toBe("substack.sid=s%3Aabc.def")
    expect(parseCookie("Cookie: _ga=1; substack.lli=L; substack.sid=S")).toBe("substack.sid=S; substack.lli=L")
  })

  it("rejects values that could change the request", () => {
    for (const bad of ["", "a b", "a\r\nX: y", "substack.lli=only"]) expect(() => parseCookie(bad), bad).toThrow()
  })

  it("saves a private file, also over a readable one, and deletes it", () => {
    const path = join(dir(), "new", "cookie")
    expect(loadCookie(path)).toBeNull()
    saveCookie("S", path)
    expect(statSync(path).mode & 0o777).toBe(0o600)
    const old = join(dir(), "cookie")
    writeFileSync(old, "x", { mode: 0o644 })
    saveCookie("S", old)
    expect(statSync(old).mode & 0o777).toBe(0o600)
    expect(loadCookie(path)).toBe("substack.sid=S")
    deleteCookie(path)
    expect(loadCookie(path)).toBeNull()
  })
})

describe("Claude Desktop install", () => {
  it("keeps other settings and makes a backup", () => {
    const d = dir()
    const config = join(d, "c.json")
    writeFileSync(config, JSON.stringify({ theme: "dark", mcpServers: { other: { command: "x" } } }))
    installClaude(config, "/node", "/s.cjs")
    expect(JSON.parse(readFileSync(config, "utf8"))).toEqual({ theme: "dark", mcpServers: { other: { command: "x" }, substack: { command: "/node", args: ["/s.cjs"] } } })
    expect(readdirSync(d)).toHaveLength(2)
  })

  it("does not change a broken config", () => {
    const config = join(dir(), "c.json")
    writeFileSync(config, "{ broken")
    expect(() => installClaude(config, "/node", "/s.cjs")).toThrow(/Nothing was changed/)
    expect(readFileSync(config, "utf8")).toBe("{ broken")
  })
})

it("converts post HTML and removes widgets", () => {
  const html = `<h2>Head</h2><p>Text <a href="https://x.test">link</a></p>
    <div class="subscription-widget-wrap-editor"><p>Subscribe now</p></div><p class="button-wrapper"><a href="#">Share</a></p>
    <figure><a class="image-link image2" href="https://cdn.test/big"><img src="https://cdn.test/i" alt="Chart"></a></figure>`
  expect(toMarkdown(html)).toBe("## Head\n\nText [link](https://x.test)\n\n[image: Chart]")
})
