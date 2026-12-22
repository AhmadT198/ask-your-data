import type { Metadata } from "next";
import { AskChat } from "@/components/AskChat";
import { FROM_SPREADSHEET, SUGGESTIONS } from "@/core/ask/suggestions";
import { company } from "@/core/tenant";
import { pageSession } from "@/lib/page";

export const metadata: Metadata = { title: "Ask · Ask Your Data demo" };

export default async function AskPage() {
  const s = await pageSession();
  return <AskChat company={(await company(s.tenantId)).name} suggestions={SUGGESTIONS} fromSpreadsheet={[...FROM_SPREADSHEET]} />;
}
