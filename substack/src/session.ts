import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { AppError, ErrorCode } from "../../backend/src/errors"
import { parseCookie } from "./cookie"

export const LOGIN_HINT = "Run `npm run login` in the substack folder to save a new session cookie."

export const cookiePath = () =>
  process.env.SUBSTACK_COOKIE_FILE || join(homedir(), ".config", "community-research", "substack-cookie")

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
