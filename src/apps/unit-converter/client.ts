import { CATEGORIES, type System } from "./units.ts";
import { category, convert, format, parseAmount } from "./logic.ts";

// Every id used here is in index.astro. Elements are typed as inputs, which covers the fields used (value, hidden).
const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
const amount = $("amount"), result = $("result");
const fromSel = $("from"), toSel = $("to");
const sysSel = $("sys"), sysWrap = $("sysWrap"), toast = $("toast");
const tabs = [...document.querySelectorAll<HTMLButtonElement>("#tabs button")];

const KEY = "unit-converter";
interface Saved { cat?: string; sys?: System; units?: Record<string, [string, string]> }
let saved: Saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { /* ignore a corrupt value */ }
saved.units ??= {};

let cat = CATEGORIES[0].id;
let sys: System = "us";

function persist() {
  saved.cat = cat; saved.sys = sys;
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* storage may be blocked */ }
}

function updateUrl() {
  const p = new URLSearchParams({ c: cat, from: fromSel.value, to: toSel.value, v: amount.value });
  if (cat === "volume") p.set("sys", sys);
  history.replaceState(null, "", "?" + p);
}

function recalc() {
  result.value = format(convert(cat, fromSel.value, toSel.value, parseAmount(amount.value), sys));
  saved.units![cat] = [fromSel.value, toSel.value];
  persist();
  updateUrl();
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
  recalc();
}

function say(msg: string) {
  toast.textContent = msg;
  toast.hidden = false;
  setTimeout(() => (toast.hidden = true), 1500);
}

tabs.forEach((b) => b.addEventListener("click", () => setCategory(b.dataset.cat!)));
amount.addEventListener("input", recalc);
fromSel.addEventListener("change", recalc);
toSel.addEventListener("change", recalc);
sysSel.addEventListener("change", () => { sys = sysSel.value as System; recalc(); });
$("swap").addEventListener("click", () => {
  const out = result.value;
  [fromSel.value, toSel.value] = [toSel.value, fromSel.value];
  if (out) amount.value = out;
  recalc();
});
$("copy").addEventListener("click", async () => {
  if (!result.value) return;
  try { await navigator.clipboard.writeText(result.value); say("Copied"); } catch { say("Copy failed"); }
});

// The URL wins over saved choices, so shared links open as sent.
const q = new URLSearchParams(location.search);
sys = q.get("sys") === "imp" ? "imp" : q.get("sys") === "us" ? "us" : saved.sys === "imp" ? "imp" : "us";
sysSel.value = sys;
if (q.has("v")) amount.value = q.get("v")!;
setCategory(q.get("c") || saved.cat || CATEGORIES[0].id, q.get("from") ?? undefined, q.get("to") ?? undefined);
