// The first of four layers around AI-written SQL. Parses it with Postgres's own parser and accepts only
// what is listed here: every node type, every field on it, every function, type, table and column.
// Anything not listed is refused, including things nobody thought of.
//
// The other three layers (the fd_query login, the signed scope with row-level security, the read-only
// transaction) don't depend on this one, and are tested without it.
import { deparse } from "pgsql-parser";
import { loadModule, parseSync } from "libpg-query";
import { COLUMN_NAMES, TABLES } from "./schema";

declare const checked: unique symbol;
/** SQL that went through the guard. The runner takes nothing else. */
export type GuardedSql = { sql: string; tables: string[]; readonly [checked]: true };

/** scope: reached for another tenant or for internals. write: tried to change something. shape: anything else. */
export type Refusal = { kind: "scope" | "write" | "shape"; message: string };
export class GuardError extends Error {
  constructor(readonly refusal: Refusal) { super(refusal.message); }
}

const MAX_LENGTH = 4_000;
const MAX_NODES = 800;
const MAX_DEPTH = 40;
const MAX_FROM_ITEMS = 8; // joins multiply rows; run.ts also refuses on the planner's estimate
const MAX_COLUMNS = 20;
const MAX_JOINS_OF_TEXT = 8; // each || can double a string, and chained CTEs can double it again and again

const FUNCTIONS = new Set([
  "count", "sum", "avg", "min", "max", "percentile_cont", "percentile_disc",
  "round", "floor", "ceil", "ceiling", "abs", "lower", "upper", "trim", "btrim", "length", "left", "right", "concat",
  "date_trunc", "date_part", "to_char", "age", "initcap", "substr", "split_part", "char_length",
  "trunc", "mod", "sqrt", "stddev", "ntile", "bool_and", "bool_or", "row_number", "rank", "dense_rank", "lag", "lead",
]);
// What the parser writes for EXTRACT(...), TRIM(...), POSITION(...): pg_catalog.x, only in that SQL syntax
const SYNTAX_FUNCTIONS = new Set(["extract", "substring", "btrim", "ltrim", "rtrim", "position", "timezone"]);
const TYPES = new Set(["date", "timestamp", "timestamptz", "interval", "int4", "int8", "int", "integer", "bigint", "numeric", "float8", "text", "bool", "varchar"]);
const OPERATORS = new Set(["=", "<>", "!=", "<", ">", "<=", ">=", "+", "-", "*", "/", "%", "||", "~~", "~~*", "!~~", "!~~*",
  "BETWEEN", "NOT BETWEEN"]);
const EXPR_KINDS = new Set(["AEXPR_OP", "AEXPR_IN", "AEXPR_LIKE", "AEXPR_ILIKE", "AEXPR_BETWEEN", "AEXPR_NOT_BETWEEN", "AEXPR_NULLIF",
  "AEXPR_DISTINCT", "AEXPR_NOT_DISTINCT"]);

// For each node type: the fields it may have. "name" = plain value, checked below where it matters.
const FIELDS: Record<string, string[]> = {
  SelectStmt: ["distinctClause", "targetList", "fromClause", "whereClause", "groupClause", "groupDistinct", "havingClause", "windowClause",
    "sortClause", "limitCount", "limitOffset", "limitOption", "withClause", "op", "all", "larg", "rarg"],
  WithClause: ["ctes", "recursive", "location"],
  CommonTableExpr: ["ctename", "ctematerialized", "ctequery", "location", "cterefcount"],
  ResTarget: ["name", "val", "location"],
  RangeVar: ["relname", "inh", "relpersistence", "alias", "location"],
  RangeSubselect: ["lateral", "subquery", "alias"],
  JoinExpr: ["jointype", "isNatural", "larg", "rarg", "usingClause", "quals", "alias", "rtindex"],
  Alias: ["aliasname"],
  ColumnRef: ["fields", "location"],
  A_Const: ["ival", "fval", "sval", "boolval", "isnull", "location"],
  A_Expr: ["kind", "name", "lexpr", "rexpr", "location", "rexpr_list_start", "rexpr_list_end"],
  BoolExpr: ["boolop", "args", "location"],
  NullTest: ["arg", "nulltesttype", "argisrow", "location"],
  BooleanTest: ["arg", "booltesttype", "location"],
  CaseExpr: ["arg", "args", "defresult", "location"],
  CaseWhen: ["expr", "result", "location"],
  CoalesceExpr: ["args", "location"],
  MinMaxExpr: ["op", "args", "location"],
  FuncCall: ["funcname", "args", "agg_order", "agg_filter", "over", "agg_within_group", "agg_star", "agg_distinct", "funcformat", "location"],
  WindowDef: ["name", "refname", "partitionClause", "orderClause", "frameOptions", "startOffset", "endOffset", "location"],
  TypeCast: ["arg", "typeName", "location"],
  TypeName: ["names", "typmods", "typemod", "location"],
  SubLink: ["subLinkType", "testexpr", "operName", "subselect", "location"],
  SortBy: ["node", "sortby_dir", "sortby_nulls", "location"],
  List: ["items"],
  String: ["sval"],
  Integer: ["ival"],
};
// Fields whose value is a node without its {Type: ...} wrapper
const UNWRAPPED: Record<string, string> = {
  "SelectStmt.larg": "SelectStmt", "SelectStmt.rarg": "SelectStmt", "SelectStmt.withClause": "WithClause",
  "RangeVar.alias": "Alias", "RangeSubselect.alias": "Alias", "JoinExpr.alias": "Alias",
  "FuncCall.over": "WindowDef", "TypeCast.typeName": "TypeName",
};
// Constants: {ival: {ival: 1}}
const CONST_FIELDS = new Set(["ival", "fval", "sval", "boolval"]);

// Postgres reads these strings as moments in time
const DATE_WORDS = /^\s*(now|today|tomorrow|yesterday|epoch|[+-]?infinity|allballs)\s*(\s.*)?$/i;
// Real columns that are never available, whatever a query calls its own output
const NEVER = new Set(["tenant_id", "sandbox_id", "email", "phone", "body", "author_name", "token_hash", "actor", "detail", "version"]);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const shape = (message: string) => new GuardError({ kind: "shape", message });
const scope = (message: string) => new GuardError({ kind: "scope", message });

const WRITES = new Set(["InsertStmt", "UpdateStmt", "DeleteStmt", "MergeStmt", "TruncateStmt", "DropStmt", "AlterTableStmt", "CreateStmt",
  "CreateTableAsStmt", "GrantStmt", "GrantRoleStmt", "CopyStmt", "DoStmt", "CallStmt", "AlterRoleStmt", "CreateRoleStmt", "CreateFunctionStmt",
  "RenameStmt", "IndexStmt", "ViewStmt", "RefreshMatViewStmt", "DropRoleStmt"]);

class Checker {
  nodes = 0;
  fromItems = 0;
  textJoins = 0;
  readonly dateParts = new Set<unknown>(); // the 'epoch' in extract(epoch from x) is a unit, not a moment
  readonly tables = new Set<string>();
  readonly names = new Set<string>(); // output names this query defines itself
  readonly columns: { name: string; qualifier: string | null }[] = [];

  wrapped(v: unknown, depth: number, ctes: Set<string>) {
    if (Array.isArray(v)) { for (const x of v) this.wrapped(x, depth, ctes); return; }
    if (!isObj(v)) throw shape("This query has a part I can't check.");
    const keys = Object.keys(v);
    if (keys.length === 0) return; // an empty list element, e.g. the missing argument in DISTINCT
    if (keys.length !== 1) throw shape("This query has a part I can't check.");
    this.node(keys[0]!, v[keys[0]!], depth, ctes);
  }

  node(type: string, v: unknown, depth: number, ctes: Set<string>) {
    if (++this.nodes > MAX_NODES || depth > MAX_DEPTH) throw shape("This query is too complex. Ask for something smaller.");
    const fields = FIELDS[type];
    if (WRITES.has(type)) throw new GuardError({ kind: "write", message: "Queries here are read-only." });
    if (type === "A_Star") throw shape("List the columns instead of using *.");
    if (type === "SQLValueFunction") throw shape("Use the literal dates you were given instead of current_date or similar.");
    if (!fields || !isObj(v)) throw shape(`${type.replace(/Stmt$/, "")} is not available in queries here.`);
    for (const k of Object.keys(v)) {
      if (!fields.includes(k)) {
        if (type === "SelectStmt" && k === "lockingClause") throw new GuardError({ kind: "write", message: "Queries here are read-only." });
        if (type === "SelectStmt" && k === "intoClause") throw new GuardError({ kind: "write", message: "Queries here are read-only." });
        if (type === "RangeVar" && k === "schemaname" && v.schemaname === "public" && TABLES.has(String(v.relname))) throw shape("Write the table name without a schema.");
        if (type === "RangeVar" && (k === "schemaname" || k === "catalogname")) throw scope("Only the listed tables can be queried, without a schema name.");
        throw shape(`This form of ${type} is not available in queries here.`);
      }
    }
    switch (type) {
      case "SelectStmt": return this.select(v, depth, ctes);
      case "RangeVar": return this.table(v, ctes);
      case "ColumnRef": return this.column(v);
      case "FuncCall": this.func(v); break;
      case "TypeName": return this.typeName(v);
      case "A_Expr": this.operator(v); break;
      case "ResTarget": if (typeof v.name === "string") this.names.add(v.name); break;
      case "A_Const": return this.constant(v);
      case "JoinExpr": this.using(v); break;
      case "SubLink": this.sublinkOperator(v); if (!["EXISTS_SUBLINK", "ANY_SUBLINK", "EXPR_SUBLINK"].includes(String(v.subLinkType))) throw shape("This kind of subquery is not available.");
    }
    this.children(type, v, depth, ctes);
  }

  children(type: string, v: Obj, depth: number, ctes: Set<string>, skip: string[] = []) {
    for (const [k, child] of Object.entries(v)) {
      if (skip.includes(k) || child === null || typeof child !== "object") continue;
      if (type === "A_Expr" && k === "name") continue; // checked in operator()
      if (type === "FuncCall" && k === "funcname") continue; // checked in func()
      if (type === "SubLink" && k === "operName") continue;
      const inner = UNWRAPPED[`${type}.${k}`];
      if (inner) this.node(inner, child, depth + 1, ctes);
      else this.wrapped(child, depth + 1, ctes);
    }
  }

  select(v: Obj, depth: number, outer: Set<string>) {
    if (Array.isArray(v.targetList) && v.targetList.length > MAX_COLUMNS) throw shape(`Choose at most ${MAX_COLUMNS} columns.`);
    if (!v.targetList && v.op === "SETOP_NONE") throw shape("Choose at least one column.");
    const ctes = new Set(outer);
    if (v.withClause) {
      const w = v.withClause as Obj;
      if (w.recursive) throw shape("Recursive queries are not available.");
      for (const k of Object.keys(w)) if (!FIELDS.WithClause!.includes(k)) throw shape("This form of WITH is not available.");
      for (const item of (w.ctes as Obj[]) ?? []) {
        const cte = item.CommonTableExpr;
        if (!isObj(cte) || typeof cte.ctename !== "string") throw shape("This form of WITH is not available.");
        if (TABLES.has(cte.ctename)) throw shape("A WITH name can't be the name of a table.");
        for (const k of Object.keys(cte)) if (!FIELDS.CommonTableExpr!.includes(k)) throw shape("This form of WITH is not available.");
        const q = cte.ctequery;
        if (isObj(q) && Object.keys(q).some((k) => WRITES.has(k))) throw new GuardError({ kind: "write", message: "Queries here are read-only." });
        if (!isObj(q) || !isObj(q.SelectStmt)) throw shape("WITH may only contain a SELECT.");
        this.node("SelectStmt", q.SelectStmt, depth + 2, ctes);
        ctes.add(cte.ctename); // visible to later CTEs and the main query, not to itself
      }
    }
    this.children("SelectStmt", v, depth, ctes, ["withClause"]);
  }

  // x ~ ANY (select ...) keeps its operator here instead of in an A_Expr
  sublinkOperator(v: Obj) {
    if (v.operName === undefined) return;
    const parts = (v.operName as Obj[]).map((f) => String((f.String as Obj | undefined)?.sval));
    if (parts.length !== 1 || !OPERATORS.has(parts[0]!)) throw shape(`The operator ${parts.join(".").slice(0, 20)} is not available here.`);
  }

  using(v: Obj) {
    if (v.isNatural) throw shape("NATURAL JOIN is not available. Write the join condition.");
    for (const f of (v.usingClause as Obj[]) ?? []) {
      this.columns.push({ name: String((f.String as Obj | undefined)?.sval), qualifier: null });
    }
  }

  table(v: Obj, ctes: Set<string>) {
    if (++this.fromItems > MAX_FROM_ITEMS) throw shape("This query joins too many tables. Ask for something smaller.");
    const name = String(v.relname);
    if (v.inh !== true) throw shape("ONLY is not available.");
    if (isObj(v.alias)) for (const k of Object.keys(v.alias)) if (k !== "aliasname") throw shape("Column aliases on a table are not available.");
    if (TABLES.has(name)) { this.tables.add(name); return; }
    if (ctes.has(name)) return;
    throw scope(`There is no table "${name.slice(0, 40)}" you can query.`);
  }

  column(v: Obj) {
    const parts = ((v.fields as Obj[]) ?? []).map((f) => {
      if ("A_Star" in f) throw shape("List the columns instead of using *.");
      const s = (f.String as Obj | undefined)?.sval;
      if (typeof s !== "string") throw shape("This query has a part I can't check.");
      return s;
    });
    if (parts.length < 1 || parts.length > 2) throw scope("Only table.column or column can be used.");
    this.columns.push({ name: parts.at(-1)!, qualifier: parts.length === 2 ? parts[0]! : null });
  }

  func(v: Obj) {
    const parts = (v.funcname as Obj[]).map((f) => String((f.String as Obj | undefined)?.sval));
    const ok = parts.length === 1 ? FUNCTIONS.has(parts[0]!)
      : parts.length === 2 && parts[0] === "pg_catalog" && v.funcformat === "COERCE_SQL_SYNTAX" && SYNTAX_FUNCTIONS.has(parts[1]!);
    if (ok) {
      if (["extract", "date_part"].includes(parts.at(-1)!)) {
        this.dateParts.add(((v.args as { A_Const?: unknown }[]) ?? [])[0]?.A_Const);
      }
      // A format that is itself computed can grow the text every time it is applied
      if (parts[0] === "to_char" && !("A_Const" in ((v.args as Obj[])?.[1] ?? {}))) throw shape("to_char needs a fixed format.");
      if (parts[0] === "concat") this.joinsText(((v.args as unknown[]) ?? []).length - 1);
      return;
    }
    const name = parts.join(".").slice(0, 60);
    if (/^(now|clock_timestamp|statement_timestamp|transaction_timestamp|timeofday)$/.test(parts.at(-1)!)) {
      throw shape("Use the literal dates you were given instead of now().");
    }
    const internal = /set_config|current_setting|^pg_|\bpg_(?!catalog)|dblink|\blo_|query_to_xml|table_to_xml|scope_tenant|fd\./.test(name.replace(/^pg_catalog\./, ""));
    throw internal ? scope(`The function ${name} is not available here.`) : shape(`The function ${name} is not available here.`);
  }

  joinsText(n: number) {
    this.textJoins += n;
    if (this.textJoins > MAX_JOINS_OF_TEXT) throw shape("This query joins too much text together.");
  }

  typeName(v: Obj) {
    const parts = ((v.names as Obj[]) ?? []).map((f) => String((f.String as Obj | undefined)?.sval));
    const ok = (parts.length === 1 || (parts.length === 2 && parts[0] === "pg_catalog")) && TYPES.has(parts.at(-1)!);
    if (!ok) throw shape(`The type ${parts.join(".").slice(0, 40)} is not available here.`);
    for (const m of (v.typmods as Obj[]) ?? []) {
      if (!isObj(m) || !("A_Const" in m)) throw shape("This type is not available here.");
    }
  }

  operator(v: Obj) {
    if (!EXPR_KINDS.has(String(v.kind))) throw shape("This kind of comparison is not available here.");
    const parts = ((v.name as Obj[]) ?? []).map((f) => String((f.String as Obj | undefined)?.sval));
    if (parts.length !== 1 || !OPERATORS.has(parts[0]!)) throw shape(`The operator ${parts.join(".").slice(0, 20)} is not available here.`);
    if (parts[0] === "||") this.joinsText(1);
  }

  constant(v: Obj) {
    for (const [k, x] of Object.entries(v)) {
      if (k === "sval" && !this.dateParts.has(v) && DATE_WORDS.test(String((x as Obj).sval ?? ""))) throw shape("Use the literal dates you were given instead of words like 'now' or 'today'.");
      if (CONST_FIELDS.has(k) && (!isObj(x) || Object.values(x).some((y) => typeof y === "object"))) throw shape("This query has a part I can't check.");
    }
  }

  finish() {
    for (const { name } of this.columns) {
      if (/^(tenant|sandbox)_id$/i.test(name)) throw scope("Queries always see one company only, so there is no company column.");
      if (NEVER.has(name.toLowerCase())) throw shape(`The column "${name.slice(0, 40)}" is not available to queries.`);
      if (COLUMN_NAMES.has(name) || this.names.has(name)) continue;
      if (/tenant|sandbox/i.test(name)) throw scope("Queries always see one company only, so there is no company column.");
      throw shape(`There is no column "${name.slice(0, 40)}" you can query.`);
    }
  }
}

function checkTree(sql: string): { tree: unknown; tables: string[] } {
  let tree: { stmts?: { stmt?: Obj }[] };
  try {
    tree = parseSync(sql) as typeof tree;
  } catch (e) {
    throw shape(`That isn't valid SQL: ${(e as Error).message.slice(0, 160)}`);
  }
  if (tree.stmts?.length !== 1) throw shape("Send exactly one SELECT statement.");
  const stmt = tree.stmts[0]!.stmt ?? {};
  const type = Object.keys(stmt)[0] ?? "nothing";
  if (WRITES.has(type)) throw new GuardError({ kind: "write", message: "Queries here are read-only." });
  if (/^(VariableSet|VariableShow|Transaction|Explain|Prepare|Execute|Listen|Notify|Lock|Discard)/.test(type)) throw scope("Only SELECT is available here.");
  if (type !== "SelectStmt") throw shape("Send exactly one SELECT statement.");
  const c = new Checker();
  c.node("SelectStmt", stmt.SelectStmt, 0, new Set());
  c.finish();
  return { tree, tables: [...c.tables].sort() };
}

/** PostgreSQL puts missing values first when sorting from high to low, so "the highest" would be a row with no value. */
function missingLast(t: unknown): void {
  if (Array.isArray(t)) return t.forEach(missingLast);
  if (!t || typeof t !== "object") return;
  for (const [k, v] of Object.entries(t)) {
    if (k === "SortBy" && v.sortby_dir === "SORTBY_DESC" && v.sortby_nulls === "SORTBY_NULLS_DEFAULT") v.sortby_nulls = "SORTBY_NULLS_LAST";
    missingLast(v);
  }
}

// Everything but positions in the text: the deparser must not change what the query means.
const skeleton = (t: unknown) => JSON.stringify(t, (k, v) => (/^(location|rexpr_list_start|rexpr_list_end|stmt_len|stmt_location|version)$/.test(k) ? undefined : v));

const passed = new WeakSet<object>();
/** True only for objects guard() itself made. A cast can fool the compiler but not this. */
export const isGuarded = (q: object) => passed.has(q);
/** For tests of the layers behind the guard. Never works outside tests. */
export function unguardedForTests(sql: string): GuardedSql {
  if (process.env.NODE_ENV !== "test" || process.env.VERCEL) throw new Error("only in tests");
  const q = { sql, tables: [] } as unknown as GuardedSql;
  passed.add(q);
  return q;
}

/** Throws GuardError, or returns SQL rebuilt from the checked tree: never the text that came in. */
export async function guard(sql: string): Promise<GuardedSql> {
  if (typeof sql !== "string" || !sql.trim()) throw shape("The query is empty.");
  if (sql.length > MAX_LENGTH) throw shape(`The query is longer than ${MAX_LENGTH} characters.`);
  await loadModule();
  const first = checkTree(sql);
  missingLast(first.tree);
  // Models like to end with a semicolon; inside the runner's wrapper it would be a syntax error.
  const rebuilt = (await deparse(first.tree as Parameters<typeof deparse>[0])).replace(/[\s;]+$/, "");
  // The rebuilt text is what runs, so it has to pass too, in case the deparser ever gets something wrong.
  const second = checkTree(rebuilt);
  if (skeleton(first.tree) !== skeleton(second.tree)) throw shape("I couldn't rebuild this query exactly. Try writing it more simply.");
  const q = { sql: rebuilt, tables: second.tables } as unknown as GuardedSql;
  passed.add(q);
  return q;
}
