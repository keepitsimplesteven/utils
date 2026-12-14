import { CATEGORIES, type Category, type System } from "./units.ts";

export function category(id: string): Category | undefined {
  return CATEGORIES.find((c) => c.id === id);
}

function factor(cat: Category, unitId: string, sys: System): number | undefined {
  const u = cat.units.find((x) => x.id === unitId);
  if (!u) return undefined;
  return typeof u.f === "number" ? u.f : u.f[sys];
}

// Returns null when the category or a unit is unknown, or the amount is not a finite number.
export function convert(catId: string, from: string, to: string, amount: number, sys: System = "us"): number | null {
  const cat = category(catId);
  if (!cat || !Number.isFinite(amount)) return null;
  if (cat.temperature) {
    const a = cat.temperature[from], b = cat.temperature[to];
    return a && b ? b.fromBase(a.toBase(amount)) : null;
  }
  const f = factor(cat, from, sys), t = factor(cat, to, sys);
  return f === undefined || t === undefined ? null : (amount * f) / t;
}

// Up to 6 significant digits, no trailing zeros. Very large or small values use scientific notation.
export function format(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "";
  if (n === 0) return "0";
  const abs = Math.abs(n);
  if (abs >= 1e9 || abs < 1e-6) return n.toExponential(5).replace(/\.?0+e/, "e");
  return String(Number(n.toPrecision(6)));
}

// Accepts "12", "-3.5", ".5". Returns NaN for empty or invalid text.
export function parseAmount(text: string): number {
  const t = text.trim();
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}

// Price per one `to` unit when `price` buys `amount` of `from`. Null for temperature, zero or negative amounts, or bad input.
export function pricePer(catId: string, from: string, to: string, amount: number, price: number, sys: System = "us"): number | null {
  const cat = category(catId);
  if (!cat || cat.temperature || !Number.isFinite(price) || !(amount > 0)) return null;
  const inTo = convert(catId, from, to, amount, sys);
  return inTo === null || inTo === 0 ? null : price / inTo;
}
