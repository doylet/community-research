import type { ThreadRow } from "./service"

const COLUMNS = ["type", "author", "text", "score", "id", "parent_id", "created_utc"] as const

function cell(v: unknown, key: string): string {
  if (v === null || v === undefined) return ""
  let s: string
  if (key === "created_utc" && typeof v === "number") s = Number.isInteger(v) ? v.toFixed(1) : String(v)
  else s = String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// Matches pandas to_csv output for the thread export.
export function threadToCsv(rows: ThreadRow[]): string {
  const lines = [COLUMNS.join(",")]
  for (const r of rows) lines.push(COLUMNS.map((c) => cell((r as any)[c], c)).join(","))
  return lines.join("\n") + "\n"
}
