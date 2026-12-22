// The invented price lists, as plain rows. db/samples/make.ts writes them to a spreadsheet; the seed then reads
// the spreadsheet back through the importer. Tests and evals compare with these rows, never with SQL.
export type PriceRow = { code: string; item: string; category: string; kind: "part" | "labour"; unit: string; cost_price: number | null; price: number; price_updated_on: string };

const part = (code: string, item: string, category: string, cost_price: number, price: number, price_updated_on: string): PriceRow =>
  ({ code, item, category, kind: "part", unit: "each", cost_price, price, price_updated_on });
const labour = (code: string, category: string, price: number, price_updated_on: string): PriceRow =>
  ({ code, item: `${category} labour`, category, kind: "labour", unit: "hour", cost_price: null, price, price_updated_on });

export const PRICE_LIST: Record<"a" | "b", PriceRow[]> = {
  a: [
    part("DW-01", "Dishwasher door seal", "Dishwasher", 14.2, 32, "2026-02-10"),
    part("DW-02", "Dishwasher drain hose", "Dishwasher", 9.75, 24.5, "2026-02-10"),
    part("DW-03", "Dishwasher circulation pump", "Dishwasher", 88, 164, "2025-11-03"),
    labour("DW-L", "Dishwasher", 78, "2026-01-05"),
    part("WM-01", "Washing machine drive belt", "Washing machine", 7.4, 21, "2026-02-10"),
    part("WM-02", "Washing machine drain pump", "Washing machine", 31.6, 69.9, "2026-02-10"),
    part("WM-03", "Washing machine motor", "Washing machine", 118, 215, "2026-06-15"),
    labour("WM-L", "Washing machine", 82, "2026-01-05"),
    part("RF-01", "Refrigerator fan motor", "Refrigerator", 27.3, 58, "2026-03-20"),
    part("RF-02", "Refrigerator start relay", "Refrigerator", 8.9, 26, "2026-03-20"),
    part("RF-03", "Refrigerator compressor", "Refrigerator", 196, 348.5, "2026-06-15"),
    part("RF-04", "Refrigerator door gasket", "Refrigerator", 22, 49, "2025-09-18"),
    labour("RF-L", "Refrigerator", 95, "2026-01-05"),
    part("WH-01", "Water heater thermocouple", "Water heater", 6.8, 22, "2026-03-20"),
    part("WH-02", "Water heater heating element", "Water heater", 24.4, 57.25, "2026-03-20"),
    part("WH-03", "Water heater gas valve", "Water heater", 92.5, 178, "2025-10-07"),
    labour("WH-L", "Water heater", 98, "2026-01-05"),
    part("DR-01", "Drain trap", "Drains", 5.1, 18, "2026-02-10"),
    part("DR-02", "Drain inlet valve", "Drains", 11.3, 29.5, "2026-02-10"),
    labour("DR-L", "Drains", 88, "2026-01-05"),
    part("OV-01", "Oven bake element", "Oven", 23.7, 54, "2026-03-20"),
    part("OV-02", "Oven temperature sensor", "Oven", 12.6, 34.75, "2026-03-20"),
    part("OV-03", "Oven control board", "Oven", 134, 239, "2026-06-15"),
    labour("OV-L", "Oven", 84, "2026-01-05"),
  ],
  b: [
    part("AC-01", "Air conditioning capacitor", "Air conditioning", 11, 39, "2026-04-02"),
    part("AC-02", "Air conditioning compressor", "Air conditioning", 612, 989, "2026-04-02"),
    labour("AC-L", "Air conditioning", 125, "2026-01-12"),
    part("FN-01", "Furnace igniter", "Furnace", 19.5, 61, "2026-04-02"),
    part("FN-02", "Furnace flame sensor", "Furnace", 8.25, 33, "2025-12-01"),
    labour("FN-L", "Furnace", 118, "2026-01-12"),
    part("HP-01", "Heat pump defrost board", "Heat pump", 97, 186, "2026-04-02"),
    labour("HP-L", "Heat pump", 132, "2026-01-12"),
    part("TH-01", "Thermostat, smart", "Thermostat", 74, 149, "2026-04-02"),
    labour("TH-L", "Thermostat", 92, "2026-01-12"),
    part("VN-01", "Extractor fan motor", "Ventilation", 41, 88, "2026-04-02"),
    labour("VN-L", "Ventilation", 96, "2026-01-12"),
  ],
};
export const PRICE_FILES = { a: "price-list.xlsx", b: "price-list-2.csv" } as const;
