import { headers } from "next/headers";
import { listTokens } from "@/core/mcp/tokens";
import { McpConnect } from "@/components/McpConnect";
import { pageSession } from "@/lib/page";

export default async function McpPage() {
  const s = await pageSession();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  const tokens = await listTokens(s.tenantId);
  return (
    <>
      <h1 className="font-display text-[1.75rem] leading-tight font-bold">Connect via MCP</h1>
      <p className="mt-1 text-sm text-muted max-w-2xl">
        Ask the same questions from Claude Desktop. A token belongs to this company: whatever SQL Claude writes, it can only read this company&apos;s data, read-only.
        Every call is rate-limited and shows up in the audit log.
      </p>
      <McpConnect endpoint={`${proto}://${host}/api/mcp`} tokens={tokens} />
    </>
  );
}
