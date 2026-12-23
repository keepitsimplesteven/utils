import { DurableObject } from "cloudflare:workers";

type Shares = Record<string, number>;
interface CleanExpense { desc: string; payer: string; amount: number; shares: Shares }
interface Expense extends CleanExpense { id: number; owner: string }
type Op =
  | { t: "addExp"; exp: Expense; idx: number }
  | { t: "delExp"; id: number }
  | { t: "putExp"; exp: Expense }
  | { t: "addPerson"; name: string; owner?: string }
  | { t: "delPerson"; name: string };
interface HistoryEntry { actor: string; label: string; undo: Op; redo: Op }
interface SplitState {
  id: string; hostToken: string; name: string; people: string[]; peopleOwner: Record<string, string>; expenses: Expense[];
  complete: boolean; next: number; undo: HistoryEntry[]; redo: HistoryEntry[]; expiresAt?: number;
}
type Body = Record<string, any>;
// wrangler types leaves the Durable Object namespaces untyped, so spell them out here.
export interface AppEnv { ASSETS: Fetcher; SPLIT: DurableObjectNamespace<Split>; REGISTRY: DurableObjectNamespace<Registry> }

const TTL_MS = 90 * 24 * 3600 * 1000; // a split is deleted after 90 days with no changes
const nameKey = (n: unknown) => String(n || "").trim().toLowerCase().replace(/\s+/g, " ");
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const rand = (n: number) => { const b = new Uint8Array(n); crypto.getRandomValues(b); return [...b].map(x => (x % 36).toString(36)).join(""); };

// Validate one expense against a list of people. Returns an error string or the clean expense.
function check(body: Body, people: string[]): string | CleanExpense {
  const desc = String(body.desc || "").trim().slice(0, 100);
  const amount = Number(body.amount);
  if (!desc) return "Description required.";
  if (!people.includes(body.payer)) return "Unknown payer.";
  if (!(amount >= 0.01 && amount <= 1e9)) return "Bad amount.";
  const shares: Shares = {}; let total = 0;
  for (const p of people) {
    const v = Number((body.shares || {})[p] || 0);
    if (!(v >= 0 && v <= 100)) return "Bad percent.";
    shares[p] = v; total += v;
  }
  if (Math.abs(total - 100) > 0.001) return `Percents add to ${total}, need 100.`;
  return { desc, payer: body.payer, amount, shares };
}

// One global instance maps split name -> split id so names stay unique.
export class Registry extends DurableObject<AppEnv> {
  async claim(key: string, id: string): Promise<string> { const cur = await this.ctx.storage.get<string>(key); if (cur) return cur; await this.ctx.storage.put(key, id); return id; }
  async replace(key: string, oldId: string, newId: string) { if ((await this.ctx.storage.get<string>(key)) === oldId) await this.ctx.storage.put(key, newId); }
  async release(key: string, id: string) { if ((await this.ctx.storage.get<string>(key)) === id) await this.ctx.storage.delete(key); }
}

export class Split extends DurableObject<AppEnv> {
  S: SplitState | null = null;

  constructor(ctx: DurableObjectState, env: AppEnv) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => { this.S = (await ctx.storage.get<SplitState>("s")) || null;
      if (this.S) { this.S.undo ??= []; this.S.redo ??= []; this.S.name ??= ""; this.S.peopleOwner ??= {}; } // splits made before history existed
    });
  }

  async save() {
    if (!this.S) return;
    this.S.expiresAt = Date.now() + TTL_MS;
    await this.ctx.storage.put("s", this.S);
    await this.ctx.storage.setAlarm(Date.now() + TTL_MS);
  }

  // Latest history entry the caller may use: their own, or any if they are the host.
  pick(stack: HistoryEntry[], client: string, isHost: boolean) {
    for (let i = stack.length - 1; i >= 0; i--) if (isHost || stack[i].actor === client) return i;
    return -1;
  }

  // Apply one history operation. Returns an error string if it no longer fits the current state.
  apply(op: Op): string | null {
    const S = this.S!;
    const fits = (e: Expense) => S.people.includes(e.payer) && Object.keys(e.shares).every(p => S.people.includes(p) || !e.shares[p]);
    const gone = "That change can't be applied any more; something it relied on was changed.";
    switch (op.t) {
      case "addExp":
        if (S.expenses.some(x => x.id === op.exp.id) || !fits(op.exp)) return gone;
        S.expenses.splice(Math.min(op.idx, S.expenses.length), 0, op.exp); return null;
      case "delExp": {
        const i = S.expenses.findIndex(x => x.id === op.id);
        if (i < 0) return gone; S.expenses.splice(i, 1); return null;
      }
      case "putExp": {
        const i = S.expenses.findIndex(x => x.id === op.exp.id);
        if (i < 0 || !fits(op.exp)) return gone; S.expenses[i] = op.exp; return null;
      }
      case "addPerson":
        if (S.people.includes(op.name)) return gone;
        S.people.push(op.name); if (op.owner) S.peopleOwner[op.name] = op.owner; return null;
      case "delPerson":
        if (!S.people.includes(op.name) || S.expenses.some(x => x.payer === op.name || x.shares[op.name])) return gone;
        S.people = S.people.filter(p => p !== op.name); delete S.peopleOwner[op.name]; return null;
    }
    return gone;
  }

  async alarm() {
    const S = this.S;
    if (S && S.name) await this.env.REGISTRY.getByName("registry").release(nameKey(S.name), S.id);
    await this.ctx.storage.deleteAll(); this.S = null;
  }

  async fetch(req: Request) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/api\/s\/[^/]+/, "") || "/";
    const body: Body = req.method === "GET" || req.method === "DELETE" ? {} : await req.json<Body>().catch((): Body => ({}));
    if (path === "/init" && req.method === "POST" && !this.S) {
      this.S = {
        id: url.pathname.split("/")[3], hostToken: rand(24), name: String(body.name || "").trim().slice(0, 60),
        people: [], peopleOwner: {}, expenses: [], complete: false, next: 1, undo: [], redo: [],
      };
      await this.save();
      return json({ hostToken: this.S.hostToken });
    }
    if (path === "/exists") return json({ exists: !!this.S });
    if (!this.S) return json({ error: "Split not found or expired." }, 404);

    const client = (req.headers.get("x-client") || "").slice(0, 64);
    const isHost = !!req.headers.get("x-host") && req.headers.get("x-host") === this.S.hostToken;
    const S = this.S;
    const bad = (m: string) => json({ error: m }, 400);
    const locked = () => json({ error: "Split is complete. Host must reopen it." }, 409);

    if (path === "/state" && req.method === "GET") {
      const next = (st: HistoryEntry[]) => { const i = this.pick(st, client, isHost); return i < 0 ? null : st[i].label; };
      return json({
        isHost, name: S.name, expiresAt: S.expiresAt, people: S.people, complete: S.complete,
        // Names the caller may remove: the host can remove anyone, others only people they added.
        peopleMine: S.people.filter(p => isHost || (!!client && S.peopleOwner[p] === client)),
        undo: next(S.undo), redo: next(S.redo),
        expenses: S.expenses.map(({ owner, ...e }) => ({ ...e, mine: isHost || (!!client && owner === client) })),
      });
    }

    if (path === "/extend" && req.method === "POST") {
      if (!isHost) return json({ error: "Host only." }, 403);
      await this.save(); return json({ ok: true, expiresAt: S.expiresAt });
    }

    if (path === "/destroy" && req.method === "POST") {
      if (!isHost) return json({ error: "Host only." }, 403);
      await this.ctx.storage.deleteAlarm(); await this.ctx.storage.deleteAll(); this.S = null;
      return json({ ok: true });
    }

    if (path === "/complete" && req.method === "POST") {
      if (!isHost) return json({ error: "Host only." }, 403);
      S.complete = !!body.complete; await this.save();
      return json({ ok: true });
    }

    if (S.complete) return locked();

    if (path === "/undo" || path === "/redo") {
      if (req.method !== "POST") return json({ error: "Not found." }, 404);
      const isUndo = path === "/undo";
      const from = isUndo ? S.undo : S.redo, to = isUndo ? S.redo : S.undo;
      const i = this.pick(from, client, isHost);
      if (i < 0) return json({ error: "Nothing to " + path.slice(1) + "." }, 409);
      const [e] = from.splice(i, 1);
      const err = this.apply(isUndo ? e.undo : e.redo);
      if (err) { await this.save(); return json({ error: err }, 409); }
      to.push(e); await this.save();
      return json({ ok: true });
    }

    // Record a change the caller just made so it can be undone. A new change drops that caller's redo entries.
    const log = (label: string, undo: Op, redo: Op) => {
      S.redo = S.redo.filter(e => e.actor !== client);
      S.undo.push({ actor: client, label, undo, redo });
      if (S.undo.length > 50) S.undo.shift();
    };

    if (path === "/import" && req.method === "POST") {
      if (!isHost) return json({ error: "Host only." }, 403);
      if (!Array.isArray(body.people) || !Array.isArray(body.expenses)) return bad("Bad file.");
      if (body.people.length > 30 || body.expenses.length > 500) return bad("Too many people or expenses.");
      const names: string[] = body.people.map((n: unknown) => String(n).trim().slice(0, 40));
      if (names.some(n => !n) || new Set(names).size !== names.length) return bad("People must have unique names.");
      const out: Expense[] = [];
      for (let i = 0; i < body.expenses.length; i++) {
        const v = check(body.expenses[i] || {}, names);
        if (typeof v === "string") return bad(`Expense ${i + 1}: ${v}`);
        out.push({ id: S.next++, owner: client, ...v });
      }
      S.people = names; S.peopleOwner = {}; S.expenses = out; S.undo = []; S.redo = [];
      await this.save();
      return json({ ok: true });
    }

    if (path === "/people" && req.method === "POST") {
      if (!client) return bad("Missing client id.");
      const name = String(body.name || "").trim().slice(0, 40);
      if (!name) return bad("Name required.");
      if (S.people.includes(name)) return bad("Name already added.");
      if (S.people.length >= 30) return bad("Too many people.");
      this.apply({ t: "addPerson", name, owner: client });
      log("add " + name, { t: "delPerson", name }, { t: "addPerson", name, owner: client });
      await this.save();
      return json({ ok: true });
    }

    const pm = path.match(/^\/people\/(.+)$/);
    if (pm && req.method === "DELETE") {
      const name = decodeURIComponent(pm[1]);
      if (!S.people.includes(name)) return json({ error: "Person not found." }, 404);
      const owner = S.peopleOwner[name];
      if (!isHost && (!client || owner !== client)) return json({ error: "Not your person." }, 403);
      if (S.expenses.some(x => x.payer === name || x.shares[name])) return bad("Delete their expenses first.");
      this.apply({ t: "delPerson", name });
      log("remove " + name, { t: "addPerson", name, owner }, { t: "delPerson", name });
      await this.save();
      return json({ ok: true });
    }

    const validate = () => check(body, S.people);

    if (path === "/expenses" && req.method === "POST") {
      if (!client) return bad("Missing client id.");
      if (S.expenses.length >= 500) return bad("Too many expenses.");
      const v = validate(); if (typeof v === "string") return bad(v);
      const exp: Expense = { id: S.next++, owner: client, ...v };
      this.apply({ t: "addExp", exp, idx: S.expenses.length });
      log("add " + exp.desc, { t: "delExp", id: exp.id }, { t: "addExp", exp, idx: S.expenses.length - 1 });
      await this.save();
      return json({ ok: true });
    }

    const em = path.match(/^\/expenses\/(\d+)$/);
    if (em) {
      const i = S.expenses.findIndex(x => x.id === +em[1]);
      if (i < 0) return json({ error: "Expense not found." }, 404);
      const old = S.expenses[i];
      if (!isHost && old.owner !== client) return json({ error: "Not your expense." }, 403);
      if (req.method === "DELETE") {
        this.apply({ t: "delExp", id: old.id });
        log("delete " + old.desc, { t: "addExp", exp: old, idx: i }, { t: "delExp", id: old.id });
        await this.save(); return json({ ok: true });
      }
      if (req.method === "PUT") {
        const v = validate(); if (typeof v === "string") return bad(v);
        const exp: Expense = { id: old.id, owner: old.owner, ...v };
        this.apply({ t: "putExp", exp });
        log("edit " + exp.desc, { t: "putExp", exp: old }, { t: "putExp", exp });
        await this.save(); return json({ ok: true });
      }
    }
    return json({ error: "Not found." }, 404);
  }
}

// Called by worker/index.js for /bill-splitter/api/*. The app's routes are written without the prefix.
export const PREFIX = "/bill-splitter";
export default {
  async fetch(req: Request, env: AppEnv) {
    let url = new URL(req.url);
    if (url.pathname.startsWith(PREFIX + "/")) {
      url.pathname = url.pathname.slice(PREFIX.length);
      req = new Request(url, req);
    }
    if (url.pathname === "/api/create" && req.method === "POST") {
      const { name = "", reset, hostToken } = await req.json<Body>().catch((): Body => ({}));
      const clean = String(name).trim().slice(0, 60), key = nameKey(clean);
      const id = rand(12);
      const reg = env.REGISTRY.getByName("registry");
      if (key) {
        const cur = await reg.claim(key, id);
        if (cur !== id) { // name already has an owner
          const old = env.SPLIT.getByName(cur);
          const alive = ((await (await old.fetch(new Request(`https://do/api/s/${cur}/exists`))).json()) as { exists: boolean }).exists;
          if (alive) {
            if (!reset) return json({ taken: true, id: cur, name: clean }, 409);
            const d = await old.fetch(new Request(`https://do/api/s/${cur}/destroy`, { method: "POST", headers: { "x-host": String(hostToken || "") } }));
            if (!d.ok) return json({ taken: true, id: cur, name: clean, error: "Only that split's host can reset it." }, 403);
          }
          await reg.replace(key, cur, id);
        }
      }
      const r = await env.SPLIT.getByName(id).fetch(new Request(`https://do/api/s/${id}/init`, { method: "POST", body: JSON.stringify({ name: clean }) }));
      const { hostToken: token } = await r.json<{ hostToken: string }>();
      return json({ id, hostToken: token });
    }
    const m = url.pathname.match(/^\/api\/s\/([a-z0-9]{12})(\/.*)?$/);
    if (m && m[2] === "/init") return json({ error: "Not found." }, 404);
    if (m) return env.SPLIT.getByName(m[1]).fetch(req);
    return json({ error: "Not found." }, 404);
  },
};
