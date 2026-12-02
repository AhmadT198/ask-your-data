import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { authenticate, registerTools } from "@/core/mcp/server";

const handler = createMcpHandler(registerTools, { serverInfo: { name: "fielddesk", version: "1.0.0" }, telemetry: false });
const authed = withMcpAuth(handler, authenticate, { required: true });

export const maxDuration = 60;
export { authed as GET, authed as POST };
