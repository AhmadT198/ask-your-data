import { redirect } from "next/navigation";
import { getSession, type Session } from "./session";

// Pages render alongside their layouts, not after them, so each page checks the session itself instead of
// trusting the layout's check. A database outage throws and lands on src/app/error.tsx.

/** The visitor's session; without one, back to the landing page. */
export async function pageSession(): Promise<Session> {
  const s = await getSession();
  if (!s) redirect("/?ended=1");
  return s;
}
