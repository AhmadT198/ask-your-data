import { redirect } from "next/navigation";
import { SUGGESTIONS } from "@/core/ask/suggestions";
import { config } from "@/core/config";
import { customLeft } from "@/core/limits/limits";
import { company } from "@/core/tenant";
import { AppShell } from "@/components/AppShell";
import { networkOf } from "@/lib/http";
import { getSession, type Session } from "@/lib/session";

/** Custom questions left, or null when there is nothing to count or the count can't be read (the line is then hidden). */
async function left(s: Session): Promise<number | null> {
  if (config().AI_MODE !== "public") return null;
  return customLeft(s.sandbox, await networkOf()).catch(() => null);
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await getSession();
  if (!s) redirect("/?ended=1");
  const [me, customQuestions] = await Promise.all([company(s.tenantId), left(s)]);
  return <AppShell company={me.name} suggestions={SUGGESTIONS} customLeft={customQuestions}>{children}</AppShell>;
}
