import { Database, FileSpreadsheet } from "lucide-react";
import { dataSources } from "@/core/data/sources";
import { pageSession } from "@/lib/page";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function SourcesPage() {
  const s = await pageSession();
  const sources = await dataSources(s.tenantId);
  return (
    <>
      <h1 className="font-display text-[1.75rem] leading-tight font-bold">Data sources</h1>
      <p className="mt-1 text-sm text-muted">What questions can be asked about. One question can use more than one source.</p>
      <ul className="mt-6 border-t border-line">
        {sources.map((x) => {
          const Icon = x.importedAt ? FileSpreadsheet : Database;
          return (
            <li key={x.name} className="flex gap-4 border-b border-line py-5">
              <Icon size={24} className="mt-0.5 shrink-0 text-muted" aria-hidden />
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-lg font-bold [overflow-wrap:anywhere]">{x.name}</h2>
                <p className="text-sm text-muted">{x.kind} · {x.importedAt ? `Updated ${day(x.importedAt)}` : "Read directly"}</p>
                <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
                  {x.tables.map((t) => (
                    <div key={t.name}>
                      <dt className="text-muted first-letter:uppercase">{t.name.replace(/_/g, " ")}</dt>
                      <dd className="font-semibold tabular">{t.rows.toLocaleString("en-US")} rows</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-sm text-muted">Spreadsheet data is as of its last update. This demo has no uploads: the price list is an invented sample.</p>
    </>
  );
}
