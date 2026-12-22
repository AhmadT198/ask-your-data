// Which column of a spreadsheet goes where. To bring in another sheet: add its table in a migration, its columns
// in src/core/sql/schema.ts, and a mapping here.
import type { Mapping } from "./spreadsheet";

const MONEY = 99_999_999.99; // numeric(10, 2)
export const PRICE_LIST_MAP: Mapping = {
  table: "price_list", key: "code", maxRows: 20_000,
  fields: [
    { from: "Code", to: "code", type: "text" },
    { from: "Item", to: "item", type: "text" },
    { from: "Category", to: "category", type: "text" },
    { from: "Type", to: "kind", type: "text", oneOf: ["part", "labour"] },
    { from: "Unit", to: "unit", type: "text" },
    { from: "Cost (USD)", to: "cost_price", type: "number", optional: true, max: MONEY },
    { from: "Price (USD)", to: "price", type: "number", max: MONEY },
    { from: "Price updated", to: "price_updated_on", type: "date" },
  ],
};
export const MAPPINGS: Record<string, Mapping> = { price_list: PRICE_LIST_MAP };
