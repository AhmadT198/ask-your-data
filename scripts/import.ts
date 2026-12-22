// Brings a spreadsheet into the database, replacing that table's old rows.
//   pnpm data:import price-list.xlsx                    an Excel or CSV file
//   pnpm data:import "https://docs.google.com/..."      a Google Sheet shared by link
//   ... --table price_list   which mapping to use (src/core/sources/mappings.ts)
//   ... --check              read and check only; the database isn't touched
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import pg from "pg";
import { pgConfig } from "../src/core/db/tls";
import { fetchGoogleSheet, googleCsvUrl } from "../src/core/sources/google";
import { importRows } from "../src/core/sources/load";
import { MAPPINGS } from "../src/core/sources/mappings";
import { ImportError, MAX_BYTES, readRows } from "../src/core/sources/spreadsheet";

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { table: { type: "string", default: "price_list" }, name: { type: "string" }, check: { type: "boolean", default: false } } });
  const [from] = positionals;
  const map = MAPPINGS[values.table];
  if (!from || positionals.length !== 1) throw new ImportError("Usage: pnpm data:import <file.xlsx | file.csv | Google Sheets link> [--table price_list] [--check]");
  if (!map) throw new ImportError(`No mapping called ${values.table}. There is: ${Object.keys(MAPPINGS).join(", ")}.`);
  const google = googleCsvUrl(from) !== null;
  if (!google && statSync(from).size > MAX_BYTES) throw new ImportError(`${from} is larger than 10 MB.`);
  const name = values.name ?? (google ? "Google Sheet" : basename(from));
  const rows = readRows(google ? await fetchGoogleSheet(from) : readFileSync(from), google ? "Google Sheet.csv" : from, map);
  if (values.check) return console.log(`${rows.length} rows are fine. Nothing was changed.`);
  const url = process.env.DATABASE_URL_ADMIN;
  if (!url) throw new ImportError("DATABASE_URL_ADMIN is not set");
  const admin = new pg.Client(pgConfig(url));
  await admin.connect();
  try {
    await importRows(admin, { slot: "a", map, rows, source: { name, kind: google ? "Google Sheets" : /\.csv$/i.test(from) ? "CSV" : "Excel" }, transaction: true });
  } finally { await admin.end(); }
  console.log(`${rows.length} rows imported into ${map.table} from ${name}.`);
}
main().catch((e: Error) => { console.error(e instanceof ImportError ? e.message : e); process.exitCode = 1; });
