import { AppError, ErrorCode } from "../../backend/src/errors"
import { SubstackClient, USER_AGENT, type ClientOptions } from "./client"
import { parseCookie } from "./cookie"
import type { SessionStore } from "./remote"
import { SubstackService } from "./service"

const ORIGIN = "https://substack.com"

/** A problem to show on the page. */
class LoginError extends Error {}

export async function handleLogin(request: Request, store: SessionStore, client: ClientOptions): Promise<Response> {
  if (request.method === "GET") return status(store, client)
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "GET, POST" } })
  const url = new URL(request.url)
  // Stops other websites from submitting these forms with the owner's Access login.
  if (request.headers.get("Origin") !== url.origin) return new Response("Forbidden", { status: 403 })

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return new Response("Bad request", { status: 400 })
  }
  const field = (name: string) => String(form.get(name) ?? "").trim()
  const email = field("email")
  const fetcher = client.fetcher ?? ((...a: Parameters<typeof fetch>) => fetch(...a))

  if (field("action") === "logout") {
    await store.clear()
    return Response.redirect(url.href, 303)
  }
  if (field("action") === "send") {
    try {
      await sendCode(fetcher, email)
      return codePage(email)
    } catch (e) {
      return emailPage(message(e), email)
    }
  }
  if (field("action") === "verify") {
    try {
      await store.save(await exchangeCode(fetcher, email, field("code").replace(/\s/g, "")))
      return Response.redirect(url.href, 303)
    } catch (e) {
      return codePage(email, message(e))
    }
  }
  return new Response("Bad request", { status: 400 })
}

async function status(store: SessionStore, client: ClientOptions): Promise<Response> {
  if (!(await store.load())) return emailPage()
  try {
    const subs = await new SubstackService(new SubstackClient(client)).listSubscriptions()
    return loggedInPage(`Substack login works. Subscriptions found: ${subs.length}.`)
  } catch (e) {
    if (e instanceof AppError && e.code === ErrorCode.AUTH_CONFIGURATION_ERROR) return emailPage("Your Substack session expired. Log in again.")
    return loggedInPage("A Substack session is saved, but it could not be checked now. Reload this page in a few minutes.")
  }
}

async function sendCode(fetcher: typeof fetch, email: string) {
  requireEmail(email)
  const res = await post(fetcher, "/api/v1/email-login", { email, redirect: "/", for_pub: "", can_create_user: false })
  if (!res.ok) throw await problem(res, "send a code")
  await res.body?.cancel()
}

async function exchangeCode(fetcher: typeof fetch, email: string, code: string): Promise<string> {
  requireEmail(email)
  if (!/^\d{4,8}$/.test(code)) throw new LoginError("Enter the code from the Substack email. It has digits only.")
  const res = await post(fetcher, "/api/v1/email-otp-login/complete", { code, email, redirect: "/", for_pub: "", island_magic_signin: false })
  const cookies = res.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !c.endsWith("="))
  if (res.status >= 400 || !cookies.some((c) => c.startsWith("substack.sid="))) throw await problem(res, "accept the code")
  await res.body?.cancel()
  return parseCookie(cookies.join("; "))
}

/** One attempt only: a repeat could send a second code or use up the first one. */
async function post(fetcher: typeof fetch, path: string, body: object): Promise<Response> {
  try {
    return await fetcher(ORIGIN + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "User-Agent": USER_AGENT },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new LoginError("Could not reach Substack. Try again.")
  }
}

async function problem(res: Response, action: string): Promise<LoginError> {
  let detail: unknown
  try {
    const body: any = await res.json()
    detail = body?.error ?? body?.errors?.[0]?.msg
  } catch {}
  console.warn(JSON.stringify({ event: "substack_login_failed", action, status: res.status }))
  if (res.status === 429) return new LoginError("Substack received too many requests. Wait a few minutes, then try again.")
  const reason = typeof detail === "string" && detail ? ` Substack said: ${detail.slice(0, 200)}` : ""
  return new LoginError(`Substack did not ${action} (HTTP ${res.status}).${reason}`)
}

function requireEmail(email: string) {
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new LoginError("Enter a valid email address.")
}

const message = (e: unknown) => (e instanceof LoginError ? e.message : "Something went wrong. Try again.")

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const alert = (error?: string) => (error ? `<p role="alert">${escape(error)}</p>` : "")

const emailPage = (error?: string, email = "") =>
  page(`${alert(error)}
<p>Enter the email address of your Substack account. Substack will email you a login code.</p>
<form method="post"><input type="hidden" name="action" value="send">
<label for="email">Substack email</label>
<input id="email" name="email" type="email" autocomplete="email" required value="${escape(email)}">
<button>Email me a code</button></form>`)

const codePage = (email: string, error?: string) =>
  page(`${alert(error)}
<p>If ${escape(email)} has a Substack account, a code is on its way. Enter the code here, and do not open the link in that email.</p>
<form method="post"><input type="hidden" name="action" value="verify"><input type="hidden" name="email" value="${escape(email)}">
<label for="code">Login code</label>
<input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required autofocus>
<button>Log in</button></form>
<p><a href="/login">Start again</a></p>`)

const loggedInPage = (text: string) =>
  page(`<p role="status">${escape(text)}</p>
<form method="post"><input type="hidden" name="action" value="logout"><button>Log out</button></form>
<p>Logging out deletes the session saved here.</p>`)

const page = (body: string) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Substack login for Claude</title><style>
:root{color-scheme:light dark}body{font:1.0625rem/1.5 system-ui,sans-serif;max-width:26rem;margin:0 auto;padding:2.5rem 1.25rem}
h1{font-size:1.5rem;line-height:1.25}label{display:block;font-weight:600;margin-bottom:.375rem}
input{box-sizing:border-box;width:100%;font:inherit;padding:.75rem;border:1px solid GrayText;border-radius:.5rem}
button{font:inherit;font-weight:600;margin-top:1rem;width:100%;min-height:3rem;border:0;border-radius:.5rem;background:#b83a00;color:#fff}
[role=alert]{border-left:.25rem solid #d33;padding-left:.75rem}
</style></head><body><main><h1>Substack login for Claude</h1>${body}</main></body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        "X-Content-Type-Options": "nosniff",
        // Not no-referrer: that makes browsers send "Origin: null" with the forms.
        "Referrer-Policy": "same-origin",
      },
    },
  )
