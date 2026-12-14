import { CATEGORIES, CURRENCIES, type System } from "./units.ts";
import { parseEntry } from "./parse.ts";
import { category, convert, format, parseAmount, pricePer } from "./logic.ts";

// Every id used here is in index.astro. Elements are typed as inputs, which covers the fields used (value, hidden).
const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
const amount = $("amount"), result = $("result");
const fromSel = $("from"), toSel = $("to");
const sysSel = $("sys"), sysWrap = $("sysWrap"), toast = $("toast");
const priceMode = $("priceMode"), priceWrap = $("priceWrap"), price = $("price"), cur = $("cur"), note = $("unitNote"), noteText = $("unitNoteText");
let perRaw = "";
const SYMBOLS: Record<string, string> = { USD: "$", EUR: "€", GBP: "£", CAD: "$", AUD: "$", JPY: "¥" };
// Shown to 2 decimals, or 3 significant digits when under 0.1. The copy button keeps the full number.
const shown = (n: number) => (Math.abs(n) >= 0.1 ? n.toFixed(2) : String(Number(n.toPrecision(3))));
const tabs = [...document.querySelectorAll<HTMLButtonElement>("#tabs button")];

const KEY = "unit-converter";
interface Saved { price?: boolean; cur?: string; cat?: string; sys?: System; units?: Record<string, [string, string]> }
let saved: Saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { /* ignore a corrupt value */ }
saved.units ??= {};

let cat = CATEGORIES[0].id;
let sys: System = "us";

function persist() {
  saved.cat = cat; saved.sys = sys; saved.price = priceMode.checked; saved.cur = cur.value;
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* storage may be blocked */ }
}

function updateUrl() {
  const p = new URLSearchParams({ c: cat, from: fromSel.value, to: toSel.value, v: amount.value });
  if (cat === "volume") p.set("sys", sys);
  if (priceMode.checked) { p.set("p", price.value); p.set("cur", cur.value); }
  history.replaceState(null, "", "?" + p);
}

function recalc() {
  const a = parseAmount(amount.value);
  result.value = format(convert(cat, fromSel.value, toSel.value, a, sys));
  const r = priceMode.checked ? pricePer(cat, fromSel.value, toSel.value, a, parseAmount(price.value), sys) : null;
  perRaw = r === null ? "" : String(r);
  note.hidden = r === null;
  noteText.textContent = r === null ? "" : `${SYMBOLS[cur.value] ?? ""}${shown(r)} ${cur.value} per ${toSel.value}`;
  saved.units![cat] = [fromSel.value, toSel.value];
  persist();
  updateUrl();
}

// Price mode has no temperature: a price per degree makes no sense.
function applyMode() {
  priceWrap.hidden = !priceMode.checked;
  for (const b of tabs) if (b.dataset.cat === "temperature") b.hidden = priceMode.checked;
}

function setCategory(id: string, from?: string, to?: string) {
  const c = category(id) ?? CATEGORIES[0];
  cat = c.id;
  const [f0, t0] = saved.units![cat] ?? c.defaults;
  const ids = c.units.map((u) => u.id);
  const pick = (want: string | undefined, fallback: string) => (want && ids.includes(want) ? want : fallback);
  for (const sel of [fromSel, toSel]) {
    sel.replaceChildren(...c.units.map((u) => new Option(u.label, u.id)));
  }
  fromSel.value = pick(from, pick(f0, c.defaults[0]));
  toSel.value = pick(to, pick(t0, c.defaults[1]));
  tabs.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.cat === cat)));
  sysWrap.hidden = cat !== "volume";
  applyMode();
  recalc();
}

function say(msg: string) {
  toast.textContent = msg;
  toast.hidden = false;
  setTimeout(() => (toast.hidden = true), 1500);
}

tabs.forEach((b) => b.addEventListener("click", () => setCategory(b.dataset.cat!)));
amount.addEventListener("input", recalc);
price.addEventListener("input", recalc);
cur.addEventListener("change", recalc);
priceMode.addEventListener("change", () => {
  if (priceMode.checked && cat === "temperature") setCategory("length"); else { applyMode(); recalc(); }
});
fromSel.addEventListener("change", recalc);
toSel.addEventListener("change", recalc);
sysSel.addEventListener("change", () => { sys = sysSel.value as System; recalc(); });
$("swap").addEventListener("click", () => {
  const out = result.value;
  [fromSel.value, toSel.value] = [toSel.value, fromSel.value];
  if (out && !priceMode.checked) amount.value = out;
  recalc();
});
$("copyPer").addEventListener("click", async () => {
  if (!perRaw) return;
  try { await navigator.clipboard.writeText(perRaw); say("Copied"); } catch { say("Copy failed"); }
});
$("copy").addEventListener("click", async () => {
  if (!result.value) return;
  try { await navigator.clipboard.writeText(result.value); say("Copied"); } catch { say("Copy failed"); }
});

// A full entry replaces the inputs. Partial text and errors leave them alone.
const nl = $("nl"), nlMsg = $("nlMsg");
nl.addEventListener("input", () => {
  const r = parseEntry(nl.value);
  nlMsg.textContent = r.kind === "error" ? r.message : "";
  if (r.kind !== "ok") return;
  priceMode.checked = r.price !== undefined;
  if (r.price !== undefined) price.value = String(r.price);
  if (r.currency) cur.value = r.currency;
  if (r.amount !== undefined) amount.value = String(r.amount);
  setCategory(r.cat, r.from, r.to);
});

// The URL wins over saved choices, so shared links open as sent.
const q = new URLSearchParams(location.search);
sys = q.get("sys") === "imp" ? "imp" : q.get("sys") === "us" ? "us" : saved.sys === "imp" ? "imp" : "us";
sysSel.value = sys;
if (q.has("v")) amount.value = q.get("v")!;
priceMode.checked = q.has("p") || (!q.has("c") && !!saved.price);
if (q.has("p")) price.value = q.get("p")!;
const curWant = q.get("cur") || saved.cur;
if (curWant && CURRENCIES.includes(curWant)) cur.value = curWant;
const c0 = q.get("c") || saved.cat || CATEGORIES[0].id;
setCategory(priceMode.checked && c0 === "temperature" ? "length" : c0, q.get("from") ?? undefined, q.get("to") ?? undefined);
