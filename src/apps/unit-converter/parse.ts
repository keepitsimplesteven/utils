import { ALIASES, CATEGORIES, CURRENCIES } from "./units.ts";

export type Parsed =
  | { kind: "empty" }
  | { kind: "partial" }
  | { kind: "error"; message: string }
  | { kind: "ok"; cat: string; from: string; to: string; amount?: number; price?: number; currency?: string };

const SYMBOLS: Record<string, string> = { "$": "USD", "€": "EUR", "£": "GBP", "¥": "JPY" };
const NUM = String.raw`(\d+(?:\.\d+)?|\.\d+)`;
const PRICE = new RegExp(String.raw`^([$€£¥])?\s*${NUM}\s*([A-Za-z]{3})?$`);
const QTY = new RegExp(String.raw`^${NUM}?\s*(.*)$`);

const catOf = (unitId: string) => CATEGORIES.find((c) => c.units.some((u) => u.id === unitId))?.id;
const norm = (s: string) => s.toLowerCase().replace(/[\s.]/g, "");

function splitTarget(t: string): [string, string] | null {
  const arrow = t.match(/^(.*?)\s*(?:->|→)\s*(.*)$/);
  if (arrow) return [arrow[1], arrow[2]];
  const to = t.match(/^(.*)\s+to\s+(.*)$/i) ?? t.match(/^(.*)\s+in\s+(.*)$/i);
  return to ? [to[1], to[2]] : null;
}

function parsePrice(s: string): { price: number; currency?: string } | null {
  const m = s.trim().match(PRICE);
  if (!m) return null;
  const code = m[3]?.toUpperCase();
  if (code && !CURRENCIES.includes(code)) return null;
  return { price: Number(m[2]), currency: (m[1] && SYMBOLS[m[1]]) || code };
}

// Turns text like "$5 for 12 oz in g" into the converter's inputs. Never throws.
export function parseEntry(text: string): Parsed {
  const t = text.trim();
  if (!t) return { kind: "empty" };
  const sides = splitTarget(t);
  if (!sides) return { kind: "partial" };
  const [left, right] = [sides[0].trim(), sides[1].trim()];
  if (!left || !right) return { kind: "partial" };

  let priced: { price: number; currency?: string } | null = null;
  let qty = left;
  const cut = left.match(/^(.*?)\s*(?:\bfor\b|\bper\b|\/)\s*(.*)$/i);
  if (cut) {
    priced = parsePrice(cut[1]);
    if (priced) qty = cut[2];
  }
  if (!priced) {
    // A lone price with a unit and no "for" or "per", like "5 USD", is not an entry.
    const q0 = qty.match(QTY)!;
    if (!q0[2].trim()) return { kind: "partial" };
  }
  const q = qty.match(QTY)!;
  const fromText = q[2].trim();
  if (!fromText) return { kind: "partial" };
  const amount = q[1] === undefined ? (priced ? 1 : undefined) : Number(q[1]);

  const F = ALIASES[norm(fromText)], T = ALIASES[norm(right)];
  if (!F) return { kind: "error", message: `Don't know '${fromText}'` };
  if (!T) return { kind: "error", message: `Don't know '${right}'` };
  for (const from of F) for (const to of T) {
    const cat = catOf(from);
    if (cat && cat === catOf(to)) {
      if (priced && cat === "temperature") return { kind: "error", message: "A price per degree makes no sense" };
      return { kind: "ok", cat, from, to, ...(amount === undefined ? {} : { amount }), ...(priced ?? {}) };
    }
  }
  return { kind: "error", message: `${fromText} and ${right} are different kinds` };
}
