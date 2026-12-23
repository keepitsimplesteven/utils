// Money is in integer cents. shares = {name: percent}.
export type Shares = Record<string, number>;
export interface ExpenseInput { desc: string; payer: string; amount: number; shares: Shares }
export interface Transfer { from: string; to: string; cents: number }
export type Balances = Record<string, number>;

export function balances(people: string[], expenses: ExpenseInput[]): Balances {
  const bal: Balances = Object.fromEntries(people.map(p => [p, 0]));
  for (const e of expenses) {
    const cents = Math.round(e.amount * 100);
    bal[e.payer] += cents;
    let given = 0;
    const owers = people.filter(p => (e.shares[p] || 0) > 0);
    owers.forEach((p, i) => {
      // last person takes the rounding remainder so the total always matches
      const part = i === owers.length - 1 ? cents - given : Math.round(cents * e.shares[p] / 100);
      given += part;
      bal[p] -= part;
    });
  }
  return bal;
}

// Dollar shares to percents and back. A dollar share is stored as a percent of the amount, so the server needs no change.
export function percentsFromCents(cents: number[], totalCents: number): number[] {
  return cents.map(c => (totalCents > 0 ? (c * 100) / totalCents : 0));
}
// Rounds each percent to cents. Any rounding drift goes to the last person with a share, so the cents add up to the total.
export function centsFromPercents(pcts: number[], totalCents: number): number[] {
  const c = pcts.map(p => Math.round((p * totalCents) / 100));
  const drift = totalCents - c.reduce((a, b) => a + b, 0);
  if (drift && c.length) {
    let k = c.length - 1;
    while (k > 0 && c[k] === 0) k--;
    c[k] += drift;
  }
  return c;
}

// One person's position in words, from their balance in cents. Positive means they are owed money.
export function position(cents: number): { text: string; cents: number } {
  const abs = Math.abs(cents), m = "$" + (abs / 100).toFixed(2);
  return cents > 0 ? { text: "is owed " + m, cents } : cents < 0 ? { text: "owes " + m, cents } : { text: "is settled up", cents };
}

// Greedy: biggest debtor pays biggest creditor. Returns [{from, to, cents}].
export function settle(bal: Balances): Transfer[] {
  const d = Object.entries(bal).filter(([, v]) => v < 0).map(([n, v]): [string, number] => [n, -v]).sort((a, b) => b[1] - a[1]);
  const c = Object.entries(bal).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const out: Transfer[] = [];
  while (d.length && c.length) {
    const x = Math.min(d[0][1], c[0][1]);
    out.push({ from: d[0][0], to: c[0][0], cents: x });
    d[0][1] -= x; c[0][1] -= x;
    if (!d[0][1]) d.shift();
    if (!c[0][1]) c.shift();
    d.sort((a, b) => b[1] - a[1]); c.sort((a, b) => b[1] - a[1]);
  }
  return out;
}

// CSV backup: one row per expense, a percent column per person, then who-pays-whom when complete.
export function toCsv(people: string[], expenses: ExpenseInput[], complete: boolean): string {
  // Quote every field; prefix formula characters so spreadsheets don't run them.
  const f = (x: unknown) => { let v = String(x); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  const row = (a: unknown[]) => a.map(f).join(",");
  const lines = [row(["Description", "Paid by", "Amount", ...people.map(p => p + " %")])];
  for (const e of expenses) lines.push(row([e.desc, e.payer, e.amount.toFixed(2), ...people.map(p => e.shares[p] || 0)]));
  if (complete) {
    lines.push("", row(["Who pays whom"]), row(["From", "To", "Amount"]));
    for (const t of settle(balances(people, expenses))) lines.push(row([t.from, t.to, (t.cents / 100).toFixed(2)]));
  }
  return "\ufeff" + lines.join("\r\n") + "\r\n";
}

// JSON backup: everything needed to rebuild the split.
export function toBackup(name: string, people: string[], expenses: ExpenseInput[], complete: boolean): string {
  return JSON.stringify({ app: "bill-splitter", version: 1, name, complete, people,
    expenses: expenses.map(({ desc, payer, amount, shares }) => ({ desc, payer, amount, shares })) }, null, 2);
}

// Parse a CSV made by toCsv (or a JSON backup) into { people, expenses }. Throws Error with a readable message.
export function parseBackup(input: string): { people: string[]; expenses: ExpenseInput[] } {
  const text = String(input).replace(/^\ufeff/, "");
  if (text.trim()[0] === "{") {
    let j; try { j = JSON.parse(text); } catch { throw new Error("That JSON file is not valid."); }
    if (!Array.isArray(j.people) || !Array.isArray(j.expenses)) throw new Error("That JSON file is not a bill-splitter backup.");
    return { people: j.people, expenses: j.expenses };
  }
  // CSV, with quoted fields
  const rows: string[][] = []; let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const un = (v: string) => /^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v;
  const head = (rows[0] || []).map(un);
  if (head[0] !== "Description" || head[1] !== "Paid by" || head[2] !== "Amount" || head.length < 4)
    throw new Error("That CSV does not look like a bill-splitter export.");
  const people = head.slice(3).map(h => h.replace(/ %$/, ""));
  const expenses: ExpenseInput[] = [];
  for (let r = 1; r < rows.length; r++) {
    const c = rows[r].map(un);
    if (c.every(x => x === "")) break; // blank line: the who-pays-whom part follows, skip it
    const shares: Shares = {};
    people.forEach((p, i) => { shares[p] = c[3 + i] === "" || c[3 + i] === undefined ? 0 : Number(c[3 + i]); });
    const amount = Number(c[2]);
    if (isNaN(amount) || Object.values(shares).some(isNaN)) throw new Error(`Row ${r}: a number is not valid.`);
    expenses.push({ desc: c[0], payer: c[1], amount, shares });
  }
  return { people, expenses };
}

