// Writes the sample spreadsheets from the invented rows: npx tsx db/samples/make.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import * as XLSX from "xlsx";
import { PRICE_FILES, PRICE_LIST, type PriceRow } from "../seed/price-list";

const HEADER = ["Code", "Item", "Category", "Type", "Unit", "Cost (USD)", "Price (USD)", "Price updated"];
const row = (p: PriceRow, date: (d: string) => unknown) => [p.code, p.item, p.category, p.kind, p.unit, p.cost_price, p.price, date(p.price_updated_on)];

const sheet = XLSX.utils.aoa_to_sheet([HEADER, ...PRICE_LIST.a.map((p) => row(p, (d) => new Date(`${d}T00:00:00Z`)))], { UTC: true });
sheet["!cols"] = [8, 32, 18, 9, 8, 12, 12, 15].map((wch) => ({ wch }));
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, sheet, "Price list");
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Demo data. Every item and price here is invented."]]), "About");
book.Props = { Title: "Demo price list (invented)", CreatedDate: new Date("2026-06-15T00:00:00Z") };
writeFileSync(join(import.meta.dirname, PRICE_FILES.a), XLSX.write(book, { type: "buffer", bookType: "xlsx", cellDates: true, compression: true }));

const cell = (v: unknown) => (v === null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
writeFileSync(join(import.meta.dirname, PRICE_FILES.b), [HEADER, ...PRICE_LIST.b.map((p) => row(p, (d) => d))].map((r) => r.map(cell).join(",")).join("\n") + "\n");
