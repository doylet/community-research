import { DurableObject } from "cloudflare:workers"
import { handle, type SessionStore } from "./remote"

type Env = {
  /** Cloudflare Access team URL, such as https://team.cloudflareaccess.com */
  ACCESS_TEAM_DOMAIN: string
  /** Audience tag of the Access application in front of this Worker */
  ACCESS_AUD: string
  SESSIONS: DurableObjectNamespace<SubstackSession>
}

/** Holds one person's Substack session cookie. */
export class SubstackSession extends DurableObject<Env> implements SessionStore {
  async load(): Promise<string | null> {
    return (await this.ctx.storage.get<string>("cookie")) ?? null
  }
  async save(cookie: string): Promise<void> {
    await this.ctx.storage.put("cookie", cookie)
  }
  async clear(): Promise<void> {
    await this.ctx.storage.deleteAll()
  }
}

export default {
  fetch: (request, env) =>
    handle(request, { issuer: env.ACCESS_TEAM_DOMAIN, audience: env.ACCESS_AUD, sessions: (email) => env.SESSIONS.getByName(email) }),
} satisfies ExportedHandler<Env>
