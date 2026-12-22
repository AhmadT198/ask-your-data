import { redirect } from "next/navigation";
import { AdminNav } from "@/components/AdminNav";
import { getSession } from "@/lib/session";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  if (!(await getSession())) redirect("/?ended=1");
  return (
    <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-8 [&>*]:min-w-0">
      <AdminNav />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
