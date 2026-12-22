import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { checkMcpNetwork, LimitedError, LimitsDownError } from "@/core/limits/limits";
import { authenticate, registerTools } from "@/core/mcp/server";

const handler = createMcpHandler(registerTools, { serverInfo: { name: "ask-your-data", version: "1.0.0" }, telemetry: false });
const authed = withMcpAuth(handler, authenticate, { required: true });

const ipOf = (req: Request) => req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? undefined;

/** Each network is limited before its token is looked up, so guessing tokens can't tie up the database. */
async function guarded(req: Request): Promise<Response> {
  try {
    await checkMcpNetwork(ipOf(req));
  } catch (e) {
    if (e instanceof LimitedError) return Response.json({ error: e.message }, { status: 429, headers: { "retry-after": String(e.retryAfterS) } });
    if (e instanceof LimitsDownError) return Response.json({ error: e.message }, { status: 503 });
    throw e;
  }
  return authed(req);
}

export const maxDuration = 60;
export { guarded as GET, guarded as POST };
