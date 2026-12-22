import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export const SERVER_NAME = "substack"

export function claudeConfigPath(): string {
  if (process.platform === "win32") return join(process.env.APPDATA ?? homedir(), "Claude", "claude_desktop_config.json")
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "Claude", "claude_desktop_config.json")
  return join(homedir(), ".config", "Claude", "claude_desktop_config.json")
}

/** Adds this server to Claude Desktop and keeps every other setting. Returns the backup path. */
export function installClaude(config: string, node: string, script: string): string | null {
  let data: any = {}
  let backup: string | null = null
  if (existsSync(config)) {
    const text = readFileSync(config, "utf8")
    if (text.trim()) {
      try {
        data = JSON.parse(text)
      } catch {
        throw new Error(`${config} is not valid JSON. Nothing was changed.`)
      }
    }
    if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error(`${config} is not a JSON object. Nothing was changed.`)
    backup = `${config}.backup.${new Date().toISOString().replace(/[:.]/g, "-")}`
    copyFileSync(config, backup)
  }
  data.mcpServers = { ...data.mcpServers, [SERVER_NAME]: { command: node, args: [script] } }
  mkdirSync(dirname(config), { recursive: true })
  const tmp = `${config}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 })
  renameSync(tmp, config)
  return backup
}
