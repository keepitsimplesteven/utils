import { balances, centsFromPercents, percentsFromCents, position, settle, toCsv, toBackup, parseBackup, type ExpenseInput, type Shares } from "./logic.ts";

interface Expense extends ExpenseInput { id: number; mine: boolean }
// What GET /state returns. undo and redo are the label of the next step, or null.
interface State {
  isHost: boolean; name: string; expiresAt: number; people: string[]; peopleMine: string[]; complete: boolean;
  undo: string | null; redo: string | null; expenses: Expense[];
}
type Json = Record<string, any>;

const BASE = '/bill-splitter';
// Every id used here is in index.astro. Elements are typed as inputs, which covers the fields used.
const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
const money = (c: number) => '$' + (c / 100).toFixed(2);
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'} as Record<string, string>)[c]);
const m = location.pathname.match(/^\/bill-splitter\/s\/([a-z0-9]{12})$/);

if (!m) {
  $('landing').hidden = false;
  async function create(reset?: { id: string; token: string }) {
    const name = $('sname').value.trim();
    $('cerr').textContent = ''; $('taken').hidden = true;
    try {
      const r0 = await fetch(BASE + '/api/create', { method: 'POST', body: JSON.stringify({ name, reset: reset ? reset.id : undefined, hostToken: reset ? reset.token : undefined }) });
      const r: Json = await r0.json();
      if (r.taken) {
        const mine = localStorage.getItem('bs-host-' + r.id);
        $('taken').innerHTML = `<b>"${esc(r.name)}" is already taken.</b><div class="row"><a href="${BASE}/s/${r.id}">Go to that split</a>` +
          (mine ? '<button id="resetBtn">Reset it and create a new one</button>' : '') + '</div>' +
          (mine ? '<div>Reset deletes its people and expenses.</div>' : '<div>Only that split\'s host can reset it. Pick another name, or go to it.</div>');
        $('taken').hidden = false;
        if (mine) $('resetBtn').onclick = () => { if (confirm('Delete "' + r.name + '" and everything in it, then start a new one?')) create({ id: r.id, token: mine }); };
        return;
      }
      if (!r0.ok) throw 0;
      localStorage.setItem('bs-host-' + r.id, r.hostToken);
      location.href = BASE + '/s/' + r.id;
    } catch { $('cerr').textContent = 'Could not create. Try again.'; }
  }
  $('createForm').onsubmit = e => { e.preventDefault(); create(); };
} else {
  const ID = m[1];
  $('app').hidden = false;

  // Host link carries ?host=TOKEN. Remember it, then hide it from the address bar.
  const q = new URLSearchParams(location.search);
  const hostParam = q.get('host');
  if (hostParam) { localStorage.setItem('bs-host-' + ID, hostParam); history.replaceState(null, '', BASE + '/s/' + ID); }
  const HOST = localStorage.getItem('bs-host-' + ID) || '';
  const CLIENT = localStorage.getItem('bs-client-' + ID) || crypto.randomUUID();
  localStorage.setItem('bs-client-' + ID, CLIENT);

  // S is set by the first refresh, before anything reads it.
  let S = null as unknown as State, lastJson = '', peopleKey: string | null = null, editing: number | null = null;
  const api = async (method: string, path: string, body?: unknown): Promise<Json> => {
    const r = await fetch(BASE + '/api/s/' + ID + path, {
      method, body: body ? JSON.stringify(body) : undefined,
      headers: { 'x-client': CLIENT, 'x-host': HOST, 'content-type': 'application/json' },
    });
    const j = await r.json().catch(() => ({})) as Json;
    if (!r.ok) throw new Error(j.error || 'Error ' + r.status);
    return j;
  };
  const errMsg = (e: unknown) => e instanceof Error ? e.message : String(e);
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); $('err').textContent = ''; await refresh(true); } catch (e) { $('err').textContent = errMsg(e); } };

  async function refresh(force = false) {
    try {
      S = await api('GET', '/state') as State;
      const t = JSON.stringify(S);
      $('fatal').textContent = '';
      if (force || t !== lastJson) { lastJson = t; render(); }
    } catch (e) { $('fatal').textContent = errMsg(e); }
  }

  // Action bar: Add person opens a small dialog. Add expense shows the expense tile.
  const personDlg = document.getElementById('personDlg') as HTMLDialogElement;
  $('openPerson').onclick = () => { $('pname').value = ''; personDlg.showModal(); $('pname').focus(); };
  $('cancelPerson').onclick = () => personDlg.close();
  $('addPerson').onsubmit = e => {
    e.preventDefault();
    const n = $('pname').value.trim(); $('pname').value = '';
    personDlg.close();
    if (n) act(() => api('POST', '/people', { name: n }));
  };
  const expTile = document.getElementById('expTile') as HTMLElement;
  function setExpOpen(open: boolean) {
    expTile.hidden = !open;
    $('openExp').textContent = open ? 'Close expense form' : 'Add expense';
    if (open) { expTile.scrollIntoView({ behavior: 'smooth', block: 'start' }); $('desc').focus({ preventScroll: true }); }
  }
  $('openExp').onclick = () => { if (expTile.hidden) setExpOpen(true); else { stopEdit(); setExpOpen(false); } };

  // --- share inputs -------------------------------------------------
  // Percent math is done in hundredths so the total is always exactly 100.
    let touched = new Set<number>(); // indexes the user typed into by hand
  // In % mode a unit is a hundredth of a percent (total 10000). In $ mode a unit is a cent (total = the amount in cents).
  let mode: '%' | '$' = '%';
  const amountCents = () => Math.round((+$('amount').value || 0) * 100);
  const totalUnits = () => (mode === '%' ? 10000 : amountCents());
  const fmt = (h: number) => String(h / 100);
  function spread(total: number, idxs: number[]) { // split `total` hundredths over idxs; last one takes the leftover
    const base = Math.floor(total / idxs.length);
    idxs.forEach((i, k) => { $('sh' + i).value = fmt(k === idxs.length - 1 ? total - base * (idxs.length - 1) : base); $('sh' + i).classList.remove('auto'); });
  }
  function evenSplit() { touched = new Set(); if (S.people.length) spread(totalUnits(), S.people.map((_, i) => i)); showLeft(); }
  function remainderSplit() {
    const idxs = S.people.map((_, i) => i), manual = idxs.filter(i => touched.has(i)), rest = idxs.filter(i => !touched.has(i));
    if (!rest.length) { $('err').textContent = 'Every person has a number already.'; return; }
    if (mode === '$' && !totalUnits()) { $('err').textContent = 'Enter the amount first.'; return; }
    const left = totalUnits() - manual.reduce((t, i) => t + Math.round((+$('sh' + i).value || 0) * 100), 0);
    if (left < 0) { $('err').textContent = mode === '%' ? 'Typed percents are over 100.' : 'Typed dollars are over the amount.'; return; }
    $('err').textContent = ''; spread(left, rest); showLeft();
  }
  // Shows how much of the total is still unassigned, in the current mode.
  function showLeft() {
    const typed = S.people.reduce((t, _, i) => t + Math.round((+$('sh' + i)?.value || 0) * 100), 0);
    const left = totalUnits() - typed;
    $('left').hidden = !S.people.length;
    $('left').textContent = left === 0 ? 'All assigned.' : (mode === '%' ? `Left to assign: ${left / 100}%` : `Left to assign: ${money(left)}`);
  }
  // Switch units. Typed numbers are converted so the same split shows in the new unit.
  function setMode(next: '%' | '$') {
    if (next === mode) return;
    const idxs = S.people.map((_, i) => i), vals = idxs.map(i => +$('sh' + i).value || 0);
    const total = amountCents();
    let out: number[] | null = null;
    if (next === '$' && total > 0 && Math.abs(vals.reduce((a, b) => a + b, 0) - 100) < 0.01) out = centsFromPercents(vals, total).map(c => c / 100);
    if (next === '%' && total > 0 && Math.round(vals.reduce((a, b) => a + b, 0) * 100) === total) out = percentsFromCents(vals.map(v => Math.round(v * 100)), total).map(p => +p.toFixed(4));
    mode = next;
    $('modePct').setAttribute('aria-pressed', String(mode === '%')); $('modeUsd').setAttribute('aria-pressed', String(mode === '$'));
    $('sharesLabel').textContent = mode === '%' ? 'Who owes it (% each, must total 100):' : 'Who owes it ($ each, must add up to the amount):';
    $('err').textContent = '';
    if (out) { idxs.forEach(i => { $('sh' + i).value = String(out![i]); $('sh' + i).classList.remove('auto'); }); showLeft(); } else evenSplit();
  }
  $('modePct').onclick = () => setMode('%');
  $('modeUsd').onclick = () => setMode('$');
  $('amount').addEventListener('input', () => { if (mode === '$') { if (!touched.size) evenSplit(); else showLeft(); } });

  function wireShares() {
    S.people.forEach((p, i) => {
      const el = $('sh' + i);
      el.oninput = () => { touched.add(i); showLeft(); };
      el.onfocus = () => { // clear the untouched others so it is clear they will be split after
        if (editing) return;
        S.people.forEach((q, j) => { if (j !== i && !touched.has(j)) { $('sh' + j).value = ''; $('sh' + j).classList.add('auto'); } });
        el.select();
      };
    });
  }
  $('evenBtn').onclick = () => { $('err').textContent = ''; evenSplit(); };
  $('remBtn').onclick = remainderSplit;

  $('addExp').onsubmit = e => {
    e.preventDefault();
    const shares: Shares = {};
    const typed = S.people.map((_, i) => +$('sh' + i).value || 0);
    if (mode === '$') {
      const total = amountCents(), cents = typed.map(v => Math.round(v * 100));
      const sum = cents.reduce((a, b) => a + b, 0);
      if (sum !== total) { $('err').textContent = `Shares add to ${money(sum)}, need ${money(total)}.`; return; }
      percentsFromCents(cents, total).forEach((pct, i) => { shares[S.people[i]] = pct; });
    } else S.people.forEach((p, i) => { shares[p] = typed[i]; });
    const body = { desc: $('desc').value.trim(), payer: $('payer').value, amount: +$('amount').value, shares };
    const id = editing;
    act(async () => {
      await (id ? api('PUT', '/expenses/' + id, body) : api('POST', '/expenses', body));
      stopEdit(); $('desc').value = ''; $('amount').value = ''; evenSplit(); setExpOpen(false);
    });
  };

  const stopEdit = () => { editing = null; $('submitExp').textContent = 'Add expense'; $('expTitle').textContent = 'New expense'; $('cancelEdit').hidden = true; };
  $('cancelEdit').onclick = () => { stopEdit(); $('desc').value = ''; $('amount').value = ''; evenSplit(); setExpOpen(false); };

  $('complete').onclick = () => act(() => api('POST', '/complete', { complete: !S.complete }));
  $('undo').onclick = () => act(() => api('POST', '/undo'));
  $('redo').onclick = () => act(() => api('POST', '/redo'));

  function startEdit(x: Expense) {
    editing = x.id;
    $('desc').value = x.desc; $('amount').value = String(x.amount); $('payer').value = x.payer;
    touched = new Set(S.people.map((_, i) => i));
    const pcts = S.people.map(p => x.shares[p] || 0);
    const shown = mode === '$' ? centsFromPercents(pcts, Math.round(x.amount * 100)).map(c => c / 100) : pcts.map(v => +v.toFixed(6));
    S.people.forEach((p, i) => { $('sh' + i).value = String(shown[i]); $('sh' + i).classList.remove('auto'); });
    showLeft();
    $('submitExp').textContent = 'Save changes'; $('expTitle').textContent = 'Edit expense'; $('cancelEdit').hidden = false;
    setExpOpen(true);
  }

  let openPop: number | null = null;
  document.addEventListener('click', e => { if (openPop !== null && !(e.target as Element).closest('.t')) { openPop = null; render(); } });

  let toastT: ReturnType<typeof setTimeout> | undefined;
  const toast = (msg: string) => { $('toast').textContent = msg; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; }, 1500); };
  const copy = (text: string, msg: string) => navigator.clipboard.writeText(text).then(() => toast(msg), () => prompt('Copy this link:', text));

  // Header tools: wired once, they read the current state when clicked.
  $('tools').hidden = false;
  const closeMenu = () => { $('menu').hidden = true; $('more').setAttribute('aria-expanded', 'false'); };
  $('more').onclick = e => { e.stopPropagation(); const open = $('menu').hidden; $('menu').hidden = !open; $('more').setAttribute('aria-expanded', String(open)); };
  document.addEventListener('click', e => { if (!(e.target as Element).closest('.menuwrap')) closeMenu(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
  const download = (text: string, type: string, ext: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = ((S.name || 'bill-split').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'bill-split') + '-' + new Date().toISOString().slice(0, 10) + '.' + ext;
    a.click(); URL.revokeObjectURL(a.href);
  };
  $('cs').onclick = () => copy(location.origin + BASE + '/s/' + ID, 'Share link copied');
  $('csv').onclick = () => { closeMenu(); download(toCsv(S.people, S.expenses, S.complete), 'text/csv', 'csv'); };
  $('json').onclick = () => { closeMenu(); download(toBackup(S.name, S.people, S.expenses, S.complete), 'application/json', 'json'); };
  $('ch').onclick = () => { closeMenu(); copy(location.origin + BASE + '/s/' + ID + '?host=' + HOST, 'Host link copied. Keep it private.'); };
  $('imp').onclick = () => { closeMenu(); if (S.complete) { alert('Reopen the split before importing.'); return; } $('impFile').click(); };
  $('impFile').onchange = async () => {
    const input = $('impFile'), f = input.files?.[0]; input.value = '';
    if (!f) return;
    try {
      const d = parseBackup(await f.text());
      if (!confirm(`Replace everything in this split with ${d.people.length} people and ${d.expenses.length} expenses from ${f.name}? Undo history is cleared.`)) return;
      await api('POST', '/import', d); await refresh(true);
    } catch (err) { alert(errMsg(err)); }
  };

  function popHtml(x: Expense) {
    const rows = S.people.filter(p => x.shares[p] > 0).map(p => `<div>${esc(p)}: ${+x.shares[p].toFixed(2)}% ($${(x.amount * x.shares[p] / 100).toFixed(2)})</div>`).join('');
    return `<div class="pop">${rows}</div>`;
  }

  // The summary is live: it updates with every change. Marking the split complete only locks edits.
  let me = localStorage.getItem('bs-me-' + ID) || '';
  function renderSummary() {
    if (!S.people.includes(me)) me = '';
    const bal = balances(S.people, S.expenses), pay = settle(bal);
    const mine = me ? position(bal[me]) : null;
    const row = (p: string) => { const x = position(bal[p]); return `<li class="${x.cents > 0 ? 'pos' : x.cents < 0 ? 'neg' : ''}">${esc(p)} ${x.text}</li>`; };
    $('result').innerHTML = `<div class="done">` +
      `<div><label>Who are you? <select id="me"><option value="">(pick your name)</option>${S.people.map(p => `<option value="${esc(p)}"${p === me ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select></label></div>` +
      (mine ? `<div class="me">You ${mine.text}</div>` : '') +
      `<ul>${S.people.map(row).join('')}</ul>` +
      `<b>Who pays whom</b><ul>${pay.map(t => `<li>${esc(t.from)} pays ${esc(t.to)} ${money(t.cents)}</li>`).join('') || '<li>Nobody owes anything.</li>'}</ul>` +
      `<div class="note">${S.complete ? 'Final. The host marked this split complete, so nothing can change.' : 'So far. This updates as people add expenses.'}</div></div>`;
    $('me').onchange = () => { me = $('me').value; localStorage.setItem('bs-me-' + ID, me); renderSummary(); };
  }

  function render() {
    const locked = S.complete;
    $('title').textContent = S.name || 'Bill Splitter'; document.title = S.name || 'Bill Splitter';
    const days = Math.ceil((S.expiresAt - Date.now()) / 864e5);
    $('expiry').hidden = days > 14;
    if (days <= 14) {
      $('expiry').innerHTML = `This split will be deleted on ${new Date(S.expiresAt).toLocaleDateString()} (${Math.max(days, 0)} days) unless someone changes it.` +
        (S.isHost ? ' <button id="keep">Keep for 90 more days</button> Or download a backup from the ⋮ menu.' : ' Ask the host to keep it.');
      if (S.isHost) $('keep').onclick = () => act(() => api('POST', '/extend'));
    }
    $('role').textContent = S.isHost ? 'You are the host. You can edit or delete any expense.' : 'You can add people and expenses, and edit or delete the ones you added.';
    document.querySelectorAll<HTMLElement>('.hostOnly').forEach(el => { el.hidden = !S.isHost; });

    $('people').innerHTML = S.people.map((p, i) =>
      `<span>${esc(p)} ${locked || !S.peopleMine.includes(p) ? '' : `<button data-rp="${i}">x</button>`}</span>`).join('') || 'Add some people first.';

    // Rebuild the form inputs only when the people list changes, so typing is not wiped by polling.
    const key = JSON.stringify(S.people);
    if (key !== peopleKey) {
      const keepPayer = $('payer').value;
      peopleKey = key;
      $('payer').innerHTML = S.people.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
      if (S.people.includes(keepPayer)) $('payer').value = keepPayer;
      $('shares').innerHTML = S.people.map((p, i) =>
        `<label>${esc(p)} <input id="sh${i}" type="number" inputmode="decimal" step="0.01" min="0" placeholder="auto" style="width:5rem"></label>`).join('');
      wireShares(); editing = null; stopEdit(); evenSplit();
    }
    $('remBtn').hidden = S.people.length <= 2;
    $('evenBtn').hidden = !S.people.length;
    $('openPerson').hidden = $('openExp').hidden = locked;
    if (locked) { stopEdit(); setExpOpen(false); personDlg.close(); }
    $('hist').style.display = locked ? 'none' : '';
    $('undo').disabled = !S.undo; $('redo').disabled = !S.redo;
    $('undo').textContent = S.undo ? 'Undo ' + S.undo : 'Undo'; $('redo').textContent = S.redo ? 'Redo ' + S.redo : 'Redo';
    $('exps').innerHTML = '<tr><th>What</th><th>Paid by</th><th>Amount</th><th></th></tr>' +
      S.expenses.map(x => `<tr><td class="t"><button class="title" data-pv="${x.id}">${esc(x.desc)}</button>${openPop === x.id ? popHtml(x) : ''}</td><td>${esc(x.payer)}</td><td>$${x.amount.toFixed(2)}</td>
        <td>${locked || !x.mine ? '' : `<button data-ex="${x.id}">edit</button> <button data-rx="${x.id}">delete</button>`}</td></tr>`).join('');
    $('complete').hidden = !S.isHost;
    $('complete').textContent = locked ? 'Reopen split' : 'Mark complete';
    renderSummary();

    document.querySelectorAll<HTMLElement>('[data-pv]').forEach(b => { b.onclick = e => { e.stopPropagation(); const id = Number(b.dataset.pv); openPop = openPop === id ? null : id; render(); }; });
    document.querySelectorAll<HTMLElement>('[data-rp]').forEach(b => { b.onclick = () => act(() => api('DELETE', '/people/' + encodeURIComponent(S.people[Number(b.dataset.rp)]))); });
    document.querySelectorAll<HTMLElement>('[data-rx]').forEach(b => { b.onclick = () => act(() => api('DELETE', '/expenses/' + b.dataset.rx)); });
    document.querySelectorAll<HTMLElement>('[data-ex]').forEach(b => { b.onclick = () => { const x = S.expenses.find(x => x.id === Number(b.dataset.ex)); if (x) startEdit(x); }; });
  }

  refresh(true);
  setInterval(() => { if (!document.hidden) refresh(); }, 3000);
}
