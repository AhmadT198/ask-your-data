// The importer: files in, checked rows out, all or nothing.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import * as XLSX from "xlsx";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TENANT_A, TENANT_B } from "../db/seed/generate";
import { PRICE_FILES, PRICE_LIST } from "../db/seed/price-list";
import { closePools, getPools } from "@/core/db/pools";
import { runGuarded } from "@/core/sql/run";
import { guard, unguardedForTests as unguarded } from "@/core/sql/guard";
import { signScope } from "@/core/scope/scope";
import { fetchGoogleSheet, googleCsvUrl } from "@/core/sources/google";
import { importRows } from "@/core/sources/load";
import { PRICE_LIST_MAP } from "@/core/sources/mappings";
import { ImportError, MAX_BYTES, readRows } from "@/core/sources/spreadsheet";
import { ADMIN_URL, SCOPE_SECRET, TEST_DB } from "./env";

const file = (name: string) => readFileSync(join(import.meta.dirname, "../db/samples", name));
const HEAD = ["Code", "Item", "Category", "Type", "Unit", "Cost (USD)", "Price (USD)", "Price updated"];
const OK = ["X-1", "Thing", "Oven", "part", "each", 1.5, 3, new Date("2026-02-01T00:00:00Z")];
const xlsx = (rows: unknown[][], edit: (s: XLSX.WorkSheet) => void = () => {}) => {
  const s = XLSX.utils.aoa_to_sheet(rows, { UTC: true }), b = XLSX.utils.book_new();
  edit(s);
  XLSX.utils.book_append_sheet(b, s, "S");
  return XLSX.write(b, { type: "buffer", bookType: "xlsx", cellDates: true }) as Buffer;
};
const read = (rows: unknown[][], edit?: (s: XLSX.WorkSheet) => void) => readRows(xlsx(rows, edit), "t.xlsx", PRICE_LIST_MAP);
const csv = (body: string | Buffer) => readRows(typeof body === "string" ? Buffer.from(body) : body, "t.csv", PRICE_LIST_MAP);
const line = (o: Partial<Record<number, unknown>>) => OK.map((v, i) => (i in o ? o[i] : v));

describe("reading a spreadsheet", () => {
  it("the Excel and CSV samples come back exactly as the rows they were made from", () => {
    expect(readRows(file(PRICE_FILES.a), PRICE_FILES.a, PRICE_LIST_MAP)).toEqual(PRICE_LIST.a);
    expect(readRows(file(PRICE_FILES.b), PRICE_FILES.b, PRICE_LIST_MAP)).toEqual(PRICE_LIST.b);
  });
  it("dates are the day in the cell, whatever this computer's time zone", () => {
    const tz = process.env.TZ;
    try {
      for (const zone of ["America/Los_Angeles", "Pacific/Auckland", "UTC"]) {
        process.env.TZ = zone;
        expect(readRows(file(PRICE_FILES.a), PRICE_FILES.a, PRICE_LIST_MAP)[0]!.price_updated_on, zone).toBe("2026-02-10");
      }
    } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
  });
  it("skips blank rows, trims text, keeps odd characters, and accepts $1,234.50", () => {
    const r = read([HEAD, [], line({ 1: "  Dichtung «groß» 🔧, 5\" \u00a0", 6: "$1,234.50" }), []]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ item: "Dichtung «groß» 🔧, 5\"", price: 1234.5 });
  });
  it("finds columns by name, in any order, and ignores extra ones", () => {
    const order = [7, 6, 5, 4, 3, 2, 1, 0], turn = (r: unknown[]) => ["note", ...order.map((i) => r[i])];
    expect(read([turn(HEAD.map((h) => ` ${h.toUpperCase()} `)), turn(OK)])[0]).toMatchObject({ code: "X-1", price: 3, price_updated_on: "2026-02-01" });
  });
  it("an empty cell is empty where that's allowed", () => {
    expect(read([HEAD, line({ 5: null })])[0]!.cost_price).toBeNull();
  });
  it("a code that looks like a number stays as written in a CSV", () => {
    expect(csv(`${HEAD.join(",")}\n007,Thing,Oven,part,each,1,2,2026-02-01\n`)[0]!.code).toBe("007");
  });

  const bad: [string, () => unknown, RegExp][] = [
    ["text in a price", () => read([HEAD, OK, line({ 0: "X-2", 6: "call us" })]), /row 3.*Price \(USD\).*"call us"/s],
    ["an empty required cell", () => read([HEAD, line({ 1: "  " })]), /row 2.*Item.*empty/s],
    ["the row number counts blank rows above it", () => read([HEAD, [], [], line({ 6: "x" })]), /row 4/],
    ["a formula error", () => read([HEAD, OK], (s) => { s.G2 = { t: "e", v: 0x2a }; }), /row 2.*Price.*error/s],
    ["a word outside the allowed ones", () => read([HEAD, line({ 3: "widget" })]), /row 2.*Type.*part, labour/s],
    ["the same code twice", () => read([HEAD, OK, OK]), /row 3.*X-1.*row 2/s],
    ["a negative price", () => read([HEAD, line({ 6: -3 })]), /row 2.*Price/s],
    ["a price too big for the table", () => read([HEAD, line({ 6: 1e12 })]), /row 2.*Price/s],
    ["a missing column", () => read([HEAD.slice(0, 7), OK.slice(0, 7)]), /Price updated/],
    ["the same column twice", () => read([[...HEAD, "Code"], [...OK, "Y"]]), /Code.*twice/],
    ["merged cells", () => read([HEAD, OK, line({ 0: "X-2" })], (s) => { s["!merges"] = [XLSX.utils.decode_range("C2:C3")]; }), /merged.*C2:C3/i],
    ["no rows at all", () => read([HEAD]), /no rows/i],
    ["an empty file", () => csv(""), /empty/i],
    ["a file that isn't a spreadsheet", () => readRows(Buffer.from("%PDF-1.7 hello"), "t.xlsx", PRICE_LIST_MAP), /Excel/],
    ["an unclear date", () => csv(`${HEAD.join(",")}\nA,Thing,Oven,part,each,1,2,03/04/2026\n`), /row 2.*2026-04-30/s],
    ["a date that doesn't exist", () => csv(`${HEAD.join(",")}\nA,Thing,Oven,part,each,1,2,2026-02-30\n`), /row 2.*Price updated/s],
    ["a CSV in an old encoding", () => csv(Buffer.concat([Buffer.from(`${HEAD.join(",")}\nA,Gro`), Buffer.from([0xdf]), Buffer.from(",Oven,part,each,1,2,2026-02-01\n")])), /UTF-8/],
    ["an oversized file", () => csv(Buffer.alloc(MAX_BYTES + 1, 65)), /10 MB/],
    ["too many rows", () => readRows(xlsx([HEAD, ...Array.from({ length: 4 }, (_, i) => line({ 0: `N${i}` }))]), "t.xlsx", { ...PRICE_LIST_MAP, maxRows: 3 }), /3 rows/],
  ];
  it.each(bad)("refuses %s, and says where", (_name, go, message) => {
    expect(go).toThrow(ImportError);
    expect(go).toThrow(message);
  });
  it("lists several problems at once, but not hundreds", () => {
    let e: Error | undefined;
    try { read([HEAD, ...Array.from({ length: 60 }, (_, i) => line({ 0: `N${i}`, 6: "?" }))]); } catch (x) { e = x as Error; }
    expect(e!.message.match(/row \d+/g)!.length).toBe(10);
    expect(e!.message).toMatch(/50 more/);
  });
});

describe("Google Sheets", () => {
  const LINK = "https://docs.google.com/spreadsheets/d/1AbC_d-9xyz0123456789/edit?gid=42#gid=42";
  const reply = (body: string, type = "text/csv", status = 200) => (async () => new Response(body, { status, headers: { "content-type": type } })) as typeof fetch;
  it("turns a share link into its CSV address, on the tab it points at", () => {
    expect(googleCsvUrl(LINK)).toBe("https://docs.google.com/spreadsheets/d/1AbC_d-9xyz0123456789/export?format=csv&gid=42");
    expect(googleCsvUrl("https://docs.google.com/spreadsheets/d/1AbC_d-9xyz0123456789/edit?usp=sharing")).toBe("https://docs.google.com/spreadsheets/d/1AbC_d-9xyz0123456789/export?format=csv");
  });
  it.each(["https://example.com/spreadsheets/d/1AbC_d-9xyz0123456789/edit", "http://docs.google.com/spreadsheets/d/1AbC_d-9xyz0123456789", "https://docs.google.com.evil.test/spreadsheets/d/1AbC_d-9xyz0123456789", "price-list.xlsx"])("isn't fooled by %s", (u) => {
    expect(googleCsvUrl(u)).toBeNull();
  });
  it("returns the sheet's bytes", async () => {
    expect((await fetchGoogleSheet(LINK, reply("a,b\n1,2\n"))).toString()).toBe("a,b\n1,2\n");
  });
  it("a private sheet answers with a sign-in page, and that is said plainly", async () => {
    await expect(fetchGoogleSheet(LINK, reply("<html>Sign in</html>", "text/html; charset=utf-8"))).rejects.toThrow(/anyone with the link/i);
    await expect(fetchGoogleSheet(LINK, reply("", "text/html", 404))).rejects.toThrow(/404/);
  });
});

describe("loading into the database", () => {
  let admin: pg.Client;
  beforeAll(async () => { admin = new pg.Client({ connectionString: ADMIN_URL.replace(/\/postgres$/, `/${TEST_DB}`) }); await admin.connect(); });
  afterAll(async () => { await admin.end(); await closePools(); });
  const source = { name: PRICE_FILES.a, kind: "Excel" };
  const rowsOf = async (tenant: string) => (await runGuarded(tenant, unguarded("select code, price from price_list order by code"))).rows;
  const want = (slot: "a" | "b") => PRICE_LIST[slot].map((p) => [p.code, p.price]).sort(([x], [y]) => (x! < y! ? -1 : 1));

  it("each company sees its own price list, whole", async () => {
    expect(await rowsOf(TENANT_A)).toEqual(want("a"));
    expect(await rowsOf(TENANT_B)).toEqual(want("b"));
  });
  it("a visitor's copy sees its own company's list without it being copied", async () => {
    const before = (await admin.query("select count(*)::int as n from fd.price_list")).rows[0].n;
    const made = (await getPools().app.query("select * from fd.create_sandbox('1 hour', 100000)")).rows;
    const of = (slot: string) => made.find((r) => r.tenant_slot === slot).tenant as string;
    expect(await rowsOf(of("a"))).toEqual(want("a"));
    expect(await rowsOf(of("b"))).toEqual(want("b"));
    expect((await admin.query("select count(*)::int as n from fd.price_list")).rows[0].n).toBe(before);
    await admin.query("delete from fd.tenants where id = any($1)", [[of("a"), of("b")]]);
  });
  it("without a valid scope there is nothing to see", async () => {
    expect(await rowsOf("c0000000-0000-4000-8000-000000000009")).toEqual([]);
    for (const pool of [getPools().app, getPools().query]) expect((await pool.query("select code from fd.price_list")).rows).toEqual([]);
  });
  it("neither login can change it", async () => {
    for (const pool of [getPools().app, getPools().query]) {
      for (const sql of ["update fd.price_list set price = 1", "delete from fd.price_list", "insert into fd.price_list (tenant_id, code) values (gen_random_uuid(), 'x')", "truncate fd.price_list", "delete from fd.source_imports"]) {
        const c = await pool.connect();
        try {
          await c.query("begin");
          await c.query("select set_config('app.scope', $1, true)", [signScope(TENANT_A, SCOPE_SECRET)]);
          await expect(c.query(sql), sql).rejects.toThrow(/permission denied/);
        } finally { await c.query("rollback"); c.release(); }
      }
    }
  });
  it("AI-written SQL can't see whose rows they are, or the import log", async () => {
    await expect(guard("select tenant_id from price_list")).rejects.toThrow();
    await expect(guard("select name from source_imports")).rejects.toThrow();
    await expect(runGuarded(TENANT_A, unguarded("select tenant_id::text from price_list"))).rejects.toThrow();
    await expect(runGuarded(TENANT_A, unguarded("select name from source_imports"))).rejects.toThrow();
  });
  it("an import replaces the old rows of that company only", async () => {
    await admin.query("begin");
    try {
      await importRows(admin, { slot: "a", map: PRICE_LIST_MAP, rows: PRICE_LIST.a.slice(0, 3), source });
      const n = await admin.query("select t.slot, count(*)::int as n from fd.price_list p join fd.tenants t on t.id = p.tenant_id group by 1 order by 1");
      expect(n.rows).toEqual([{ slot: "a", n: 3 }, { slot: "b", n: PRICE_LIST.b.length }]);
      expect((await admin.query("select i.name, i.kind, i.row_count from fd.source_imports i join fd.tenants t on t.id = i.tenant_id where t.slot = 'a'")).rows).toEqual([{ name: PRICE_FILES.a, kind: "Excel", row_count: 3 }]);
    } finally { await admin.query("rollback"); }
  });
  it("a failed import leaves the old rows in place", async () => {
    const broken = [PRICE_LIST.a[0]!, { ...PRICE_LIST.a[1]!, price: null }];
    await expect(importRows(admin, { slot: "a", map: PRICE_LIST_MAP, rows: broken as never, source, transaction: true })).rejects.toThrow();
    expect(await rowsOf(TENANT_A)).toEqual(want("a"));
  });
});
