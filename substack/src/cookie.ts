import { AppError, ErrorCode } from "../../backend/src/errors"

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
