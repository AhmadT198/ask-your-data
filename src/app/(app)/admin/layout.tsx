import { redirect } from "next/navigation";
import { AdminNav } from "@/components/AdminNav";
import { getSession } from "@/lib/session";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const s = await getSession();
  if (!s) redirect("/?ended=1");
  if (s.role !== "admin") {
    return <p className="py-16 text-center text-muted">Admin pages are for the company admin. Switch the role to Admin in the top bar to see them.</p>;
  }
  return (
    <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-8 [&>*]:min-w-0">
      <AdminNav />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
