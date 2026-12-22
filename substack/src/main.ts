import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { SubstackClient } from "./client"
import { claudeConfigPath, installClaude } from "./install"
import { createServer } from "./server"
import { SubstackService } from "./service"
import { cookiePath, deleteCookie, loadCookie, LOGIN_HINT, saveCookie } from "./session"

const options = { cookie: loadCookie, loginHint: LOGIN_HINT }

/** Reads one line without showing it, so the cookie stays out of the terminal and shell history. */
function readHidden(prompt: string): Promise<string> {
  const { stdin, stderr } = process
  stderr.write(prompt)
  if (stdin.isTTY) stdin.setRawMode(true)
  stdin.setEncoding("utf8")
  return new Promise((resolve, reject) => {
    let value = ""
    const finish = (error?: Error) => {
      stdin.off("data", onData).off("end", onEnd)
      if (stdin.isTTY) stdin.setRawMode(false)
      stdin.pause()
      stderr.write("\n")
      error ? reject(error) : resolve(value)
    }
    const onEnd = () => finish()
    const onData = (chunk: string | Buffer) => {
      for (const ch of String(chunk)) {
        if (ch === "\r" || ch === "\n") return finish()
        if (ch === "\u0003") return finish(new Error("Cancelled"))
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1)
        else value += ch
      }
    }
    stdin.on("data", onData).on("end", onEnd)
  })
}

async function login() {
  console.error(
    [
      "1. Sign in at https://substack.com in your browser.",
      "2. Open developer tools > Application (Storage in Firefox) > Cookies > https://substack.com.",
      "3. Copy the value of substack.sid.",
      "The value gives access to your account. Do not share it or paste it into a chat.",
    ].join("\n"),
  )
  const input = await readHidden("Paste the value (hidden), then press Enter: ")
  saveCookie(input)
  console.error(`Saved to ${cookiePath()} (readable only by you).`)
  const subs = await new SubstackService(new SubstackClient(options)).listSubscriptions()
  console.error(`Login works. Subscriptions found: ${subs.length}`)
}

async function check() {
  const service = new SubstackService(new SubstackClient(options))
  let failed = 0
  const step = async (name: string, fn: () => Promise<string>) => {
    try {
      console.log(`PASS  ${name}: ${await fn()}`)
    } catch (e) {
      failed++
      console.log(`FAIL  ${name}: ${e instanceof Error ? e.message : e}`)
    }
  }
  const some = (n: number, what: string) => {
    if (!n) throw new Error(`no ${what} returned`)
    return `${n} ${what}`
  }
  let post: any
  await step("search posts", async () => {
    const { results } = await service.search("product management", "posts")
    post = results.find((r: any) => r.audience === "everyone" && r.comments > 0 && r.publication?.subdomain) ?? results[0]
    return some(results.length, "posts")
  })
  await step("search publications", async () => some((await service.search("product management", "publications")).results.length, "publications"))
  if (post) {
    await step("search one publication", async () => some((await service.searchPublication(post.publication.subdomain, undefined, 3)).results.length, "posts"))
    await step("read a post with comments", async () => {
      const p: any = await service.fetchPost(post.id, 0, 1000, 5)
      if (p.comments_error) throw new Error(`post works, comments failed: ${p.comments_error.message}`)
      return `${p.total_chars} characters, ${some(p.comment_rows.length, "comments")}`
    })
  }
  if (loadCookie()) await step("list subscriptions", async () => `${(await service.listSubscriptions()).length} subscriptions`)
  else console.log("SKIP  list subscriptions: no saved login")
  if (failed) process.exitCode = 1
}

async function main() {
  const command = process.argv[2]
  if (!command) return createServer(options).connect(new StdioServerTransport())
  if (command === "login") return login()
  if (command === "logout") {
    deleteCookie()
    return console.error("The saved Substack session was deleted from this computer.")
  }
  if (command === "check") return check()
  if (command === "install") {
    const config = claudeConfigPath()
    const backup = installClaude(config, process.execPath, process.argv[1])
    console.error(`Added to ${config}${backup ? `\nBackup: ${backup}` : ""}\nFully quit and reopen Claude Desktop.`)
    return
  }
  throw new Error(`Unknown command: ${command}. Use login, logout, check or install, or no command to start the MCP server.`)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exitCode = 1
})
