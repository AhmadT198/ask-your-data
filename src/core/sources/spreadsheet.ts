// Reads an Excel or CSV file into checked rows. Used by the import command and the seed, never by the site.
// It accepts a plain table (one header row, one row per thing) and refuses anything it would have to guess about.
import * as XLSX from "xlsx";

export type Field = {
  /** The column's heading in the file. */ from: string;
  /** The column in the database. */ to: string;
  type: "text" | "number" | "date";
  optional?: boolean;
  oneOf?: readonly string[];
  max?: number;
};
export type Mapping = { table: string; key: string; fields: readonly Field[]; maxRows: number };
export type Value = string | number | null;

/** Something in the file has to be fixed first. The message says what and where, in the file's own terms. */
export class ImportError extends Error {}

export const MAX_BYTES = 10 * 1024 * 1024;
const MAX_LISTED = 10;
const clean = (v: unknown) => String(v ?? "").replace(/[\s\u00a0\u200b\ufeff]+/g, " ").trim();
const heading = (v: unknown) => clean(v).toLowerCase();

function open(bytes: Buffer, name: string): XLSX.WorkSheet {
  if (bytes.length > MAX_BYTES) throw new ImportError(`${name} is larger than 10 MB.`);
  if (/\.csv$/i.test(name)) {
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { throw new ImportError(`${name} isn't saved as UTF-8. In Excel, choose "CSV UTF-8" when saving.`); }
    if (!text.trim()) throw new ImportError(`${name} is empty.`);
    // raw: keep every cell as typed. Otherwise 007 becomes 7 and 03/04/2026 becomes a guess.
    const book = XLSX.read(text, { type: "string", raw: true, dense: false });
    return book.Sheets[book.SheetNames[0]!]!;
  }
  // An .xlsx is a zip file. The library would read other files as text and return one odd cell.
  if (bytes.subarray(0, 2).toString("latin1") !== "PK") throw new ImportError(`${name} isn't an Excel (.xlsx) or CSV file.`);
  let book: XLSX.WorkBook;
  try { book = XLSX.read(bytes, { type: "buffer", cellDates: true, cellFormula: false, cellHTML: false }); }
  catch (e) { throw new ImportError(`${name} can't be opened as an Excel file: ${(e as Error).message}`); }
  const sheet = book.Sheets[book.SheetNames[0] ?? ""]; // the first sheet
  if (!sheet) throw new ImportError(`${name} has no sheets.`);
  return sheet;
}

const show = (v: unknown) => JSON.stringify(v instanceof Date ? v.toISOString() : clean(v).slice(0, 40));

/** One cell as the database wants it, or why it can't be. */
function convert(cell: XLSX.CellObject | undefined, f: Field): { value: Value } | { problem: string } {
  if (cell?.t === "e") return { problem: "has a formula error" };
  const raw = cell?.v, text = clean(raw);
  if (text === "") return f.optional ? { value: null } : { problem: "is empty" };
  if (f.type === "number") {
    const plain = typeof raw === "number" ? raw : /^\$?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(text) ? Number(text.replace(/[$,]/g, "")) : NaN;
    if (!Number.isFinite(plain)) return { problem: `should be a number, not ${show(raw)}` };
    if (plain < 0 || (f.max !== undefined && plain > f.max)) return { problem: `is out of range: ${plain}` };
    return { value: Number(plain.toFixed(2)) };
  }
  if (f.type === "date") {
    const day = raw instanceof Date ? raw.toISOString().slice(0, 10) : text;
    const d = new Date(`${day}T00:00:00Z`);
    // The round trip refuses 2026-02-30, which JavaScript would turn into 2 March.
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day) {
      return { problem: `should be a date like 2026-04-30, not ${show(raw)}` };
    }
    return { value: day };
  }
  if (f.oneOf && !f.oneOf.includes(text.toLowerCase())) return { problem: `should be one of ${f.oneOf.join(", ")}, not ${show(raw)}` };
  return { value: f.oneOf ? text.toLowerCase() : text };
}

/** Every row of the file's first sheet, checked. Throws ImportError with up to ten problems if anything is wrong. */
export function readRows(bytes: Buffer, name: string, map: Mapping): Record<string, Value>[] {
  const sheet = open(bytes, name);
  if (!sheet["!ref"]) throw new ImportError(`${name} is empty.`);
  if (sheet["!merges"]?.length) {
    throw new ImportError(`${name} has merged cells (${sheet["!merges"].slice(0, 3).map((m) => XLSX.utils.encode_range(m)).join(", ")}). Unmerge them, so every row has its own values.`);
  }
  const area = XLSX.utils.decode_range(sheet["!ref"]);
  const at = (r: number, c: number) => sheet[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;

  const columns = new Map<string, number>();
  for (let c = area.s.c; c <= area.e.c; c++) {
    const h = heading(at(area.s.r, c)?.v);
    if (!h) continue;
    if (columns.has(h) && map.fields.some((f) => heading(f.from) === h)) throw new ImportError(`${name} has the column "${clean(at(area.s.r, c)?.v)}" twice.`);
    columns.set(h, c);
  }
  const missing = map.fields.filter((f) => !columns.has(heading(f.from)));
  if (missing.length) throw new ImportError(`${name} is missing ${missing.map((f) => `"${f.from}"`).join(", ")}. The first row must hold the column names.`);

  const rows: Record<string, Value>[] = [], problems: string[] = [], seen = new Map<Value, number>();
  for (let r = area.s.r + 1; r <= area.e.r; r++) {
    const cells = map.fields.map((f) => at(r, columns.get(heading(f.from))!));
    if (cells.every((c) => !c || (c.t !== "e" && clean(c.v) === ""))) continue; // a blank row
    if (rows.length >= map.maxRows) throw new ImportError(`${name} has more than ${map.maxRows} rows.`);
    const row: Record<string, Value> = {};
    map.fields.forEach((f, i) => {
      const got = convert(cells[i], f);
      if ("problem" in got) problems.push(`row ${r + 1}: ${f.from} ${got.problem}`);
      else row[f.to] = got.value;
    });
    const key = row[map.key];
    if (key !== undefined) {
      if (seen.has(key)) problems.push(`row ${r + 1}: ${key} was already used in row ${seen.get(key)}`);
      else seen.set(key, r + 1);
    }
    rows.push(row);
  }
  if (problems.length) {
    const more = problems.length - MAX_LISTED;
    throw new ImportError(`Nothing was imported from ${name}:\n${problems.slice(0, MAX_LISTED).join("\n")}${more > 0 ? `\nand ${more} more` : ""}`);
  }
  if (!rows.length) throw new ImportError(`${name} has no rows under the column names.`);
  return rows;
}
