import { getLimits } from "@/core/data/admin";
import { LimitsForm } from "@/components/LimitsForm";
import { pageSession } from "@/lib/page";

export default async function LimitsPage() {
  const s = await pageSession();
  const l = await getLimits(s.tenantId);
  return (
    <>
      <h1 className="font-display text-[1.75rem] leading-tight font-bold">Limits</h1>
      <p className="mt-1 text-sm text-muted max-w-xl">How many questions people at this company can ask. Applies at once to the web app and to MCP. Going over gives a clear message with a retry time, and is logged.</p>
      <LimitsForm perMinute={l.perMinute} perDay={l.perDay} />
    </>
  );
}
