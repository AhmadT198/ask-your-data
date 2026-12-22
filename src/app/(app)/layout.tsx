import { redirect } from "next/navigation";
import { config } from "@/core/config";
import { customLeft } from "@/core/limits/limits";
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
  return <AppShell customLeft={await left(s)}>{children}</AppShell>;
}
