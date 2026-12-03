import { redirect } from "next/navigation";
import { SUGGESTIONS } from "@/core/ask/suggestions";
import { company } from "@/core/tenant";
import { AppShell } from "@/components/AppShell";
import { getSession } from "@/lib/session";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await getSession();
  if (!s) redirect("/?ended=1");
  const [me, other] = await Promise.all([company(s.tenantId), company(s.slot === "a" ? s.b : s.a)]);
  // The "other company" chip names the company this visitor isn't viewing.
  const suggestions = SUGGESTIONS.map((q) => q.replace("Brightline", other.name.split(" ")[0]!));
  return <AppShell company={me.name} other={other.name} slot={s.slot} role={s.role} suggestions={suggestions}>{children}</AppShell>;
}
