import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { AppError, ErrorCode } from "../../backend/src/errors"

export const LOGIN_HINT = "Run `npm run login` in the substack folder to save a new session cookie."

export const cookiePath = () =>
  process.env.SUBSTACK_COOKIE_FILE || join(homedir(), ".config", "community-research", "substack-cookie")

const KEEP = ["substack.sid", "substack.lli"]

/** Accepts a bare substack.sid value or a Cookie header, and keeps only the session cookies. */
export function parseCookie(input: string): string {
  const text = input.trim().replace(/^cookie:\s*/i, "")
  const found = new Map<string, string>()
  if (/(^|;\s*)substack\.\w+=/.test(text)) {
    for (const part of text.split(";")) {
      const i = part.indexOf("=")
      const name = part.slice(0, i).trim()
      if (i > 0 && KEEP.includes(name)) found.set(name, part.slice(i + 1).trim())
    }
  } else {
    found.set("substack.sid", text)
  }
  const sid = found.get("substack.sid")
  if (!sid || [...found.values()].some((v) => !/^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/.test(v))) {
    throw new AppError(ErrorCode.INVALID_INPUT, "That is not a valid substack.sid cookie value")
  }
  return KEEP.filter((n) => found.has(n)).map((n) => `${n}=${found.get(n)}`).join("; ")
}

/** Read on every call, so a new login applies without restarting the MCP client. */
export function loadCookie(path = cookiePath()): string | null {
  let text: string
  try {
    text = readFileSync(path, "utf8")
  } catch (e: any) {
    if (e?.code === "ENOENT") return null
    throw new AppError(ErrorCode.AUTH_CONFIGURATION_ERROR, "The saved Substack session file cannot be read")
  }
  try {
    return parseCookie(text)
  } catch {
    throw new AppError(ErrorCode.AUTH_CONFIGURATION_ERROR, `The saved Substack session is not valid. ${LOGIN_HINT}`)
  }
}

export function saveCookie(input: string, path = cookiePath()) {
  const cookie = parseCookie(input)
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  writeFileSync(path, cookie + "\n", { mode: 0o600 })
  chmodSync(path, 0o600) // `mode` above has no effect on a file that already exists
}

export const deleteCookie = (path = cookiePath()) => rmSync(path, { force: true })
