import { handleRequest } from "./routes"
import type { Env } from "./config"

export default {
  fetch: (request: Request, env: Env) => handleRequest(request, env),
}
