// Accounting engine. No browser code here, so it can be tested with Node.
// Amounts are whole shillings. In journal lines, + is a debit and - is a credit.
// The journal is always derived from the saved documents, never stored, so the two cannot disagree.

export const TYPES = {
  cash: 'Cash account', income: 'Income', service: 'Service income', cogs: 'Cost of sales', expense: 'Expense',
  equity: 'Equity', receivable: 'Receivable', payable: 'Payable',
};

const A = (id, name, type, system = false) => ({ id, name, type, system });

export function newState() {
  return {
    version: 1,
    business: { name: 'Bwizy Bites', address: '', phone: '', email: '', footer: '' },
    nextNumber: 1001,
    accounts: [
      A('cash', 'Business Cash', 'cash'),
      A('momo', 'MTN MoMo', 'cash'),
      A('airtel', 'Airtel Money', 'cash'),
      A('ar', 'Customers owe us', 'receivable', true),
      A('ap', 'We owe suppliers', 'payable', true),
      A('capital', "Owner's capital", 'equity', true),
      A('drawings', "Owner's drawings", 'equity', true),
      A('opening', 'Opening balances', 'equity', true),
      A('cake-sales', 'Cake Sales', 'income'),
      A('cookie-sales', 'Cookie Sales', 'income'),
      A('discounts', 'Discounts given', 'income', true),
      A('shipping', 'Shipping Income', 'income', true),
      A('ingredients', 'Ingredients', 'cogs'),
      A('packaging', 'Packaging Materials', 'cogs'),
      A('production', 'Production Supplies', 'cogs'),
      A('dues', 'Dues and subscriptions', 'expense'),
      A('electricity', 'Electricity', 'expense'),
      A('shopping-transport', 'Ingredient Shopping Transport', 'expense'),
      A('kitchen', 'Kitchen Supplies', 'expense'),
      A('momo-fees', 'Mobile Money Fees', 'expense', true),
    ],
    products: [
      { id: 'buttercream', name: 'Buttercream Cake', accountId: 'cake-sales', rate: 0 },
      { id: 'fondant', name: 'Fondant Cake', accountId: 'cake-sales', rate: 0 },
      { id: 'cookies', name: 'Cookies', accountId: 'cookie-sales', rate: 0 },
    ],
    contacts: [], hidden: [], quotes: [], sales: [], expenses: [], transfers: [], imports: [],
    lastBackup: null,
  };
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const sum = (xs, f = x => x) => xs.reduce((t, x) => t + f(x), 0);
export const account = (s, id) => s.accounts.find(a => a.id === id);
export const isDate = d => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return false;
  const t = new Date(d + 'T00:00:00Z');
  return !isNaN(t) && t.toISOString().slice(0, 10) === d;
};
export function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const need = (ok, msg) => { if (!ok) throw new Error(msg); };
const whole = n => Number.isSafeInteger(n);
const needCash = (s, id) => need(account(s, id)?.type === 'cash', 'Choose a cash account.');

// ---------- Totals ----------
export const lineAmount = l => Math.round(l.qty * l.rate);
// Optional lines on a quotation are shown to the customer but are not in its total.
export const subtotal = d => sum(d.items.filter(l => !l.optional), lineAmount);
export const optionalTotal = d => sum(d.items.filter(l => l.optional), lineAmount);
// Services, such as setting up this app for another bakery, are kept apart from baking:
// they have their own income accounts and their own numbers, and no cost of sales.
export const isService = d => d.line === 'service';
const sameLine = d => x => isService(x) === isService(d);
export const saleTotal = d => subtotal(d) - (d.discount || 0) + (d.shipping || 0);
export const expenseTotal = e => sum(e.lines, l => l.amount);
export const paid = d => sum(d.payments, p => p.amount);
export const saleBalance = d => (d.void ? 0 : saleTotal(d) - paid(d));
export const expenseBalance = e => (e.void ? 0 : expenseTotal(e) - paid(e));

// Payments in date order, each with a name for the customer. Worked out from the payments
// themselves, so the names stay right when one is removed or the invoice total changes.
export function paymentList(d) {
  const list = [...d.payments].sort((a, b) => a.date.localeCompare(b.date));
  const settled = saleTotal(d) === paid(d);
  return list.map((p, i) => ({ ...p, label:
    settled && i === list.length - 1 ? (i ? 'Final payment' : 'Full payment') : i ? `Installment ${i + 1}` : 'Deposit' }));
}

// Invoices that still have a balance tell the customer how to pay.
export const needsPaying = d => d.type === 'invoice' && saleBalance(d) > 0;
export function saleStatus(d, today) {
  if (d.void) return 'Void';
  const b = saleBalance(d);
  if (b <= 0) return 'Paid';
  if (d.due && d.due < today) return 'Overdue';
  return paid(d) > 0 ? 'Part paid' : 'Unpaid';
}

// ---------- Saving ----------
function upsert(list, item) {
  const i = list.findIndex(x => x.id === item.id);
  if (i < 0) list.push(item); else list[i] = item;
}

function checkPayments(s, doc, total) {
  for (const p of doc.payments) {
    need(whole(p.amount) && p.amount > 0, 'Payments must be more than zero.');
    // QuickBooks lists do not say which account the money went into.
    if (!doc.historical || p.counted === false) needCash(s, p.accountId);
    need(isDate(p.date) || doc.historical, 'Enter a payment date.');
  }
  need(paid(doc) <= total, 'Payments come to more than the total.');
}

// Checks shared by quotations, invoices and receipts.
function checkItems(s, d) {
  need(isDate(d.date), 'Enter a valid date.');
  need(s.contacts.some(c => c.id === d.customerId), 'Choose a customer.');
  need(d.items.length, 'Add at least one item.');
  for (const l of d.items) {
    need(l.service, 'Every line needs an item.');
    need(l.qty > 0 && Number.isFinite(l.qty), 'Quantities must be more than zero.');
    need(whole(l.rate) && l.rate >= 0, 'Prices must be whole shillings.');
    need(account(s, l.accountId)?.type === (isService(d) ? 'service' : 'income') || (d.historical && !l.accountId), 'Each item needs an income account.');
  }
  d.discount ||= 0; d.shipping ||= 0;
  need(whole(d.discount) && d.discount >= 0 && whole(d.shipping) && d.shipping >= 0, 'Discount and delivery must be whole shillings.');
  need(!isService(d) || !d.shipping, 'Services have no delivery charge.');
  need(d.discount <= subtotal(d), 'The discount is more than the items.');
  need(saleTotal(d) > 0, 'The total must be more than zero.');
}

// A quotation is only an offer. It is kept apart from sales, so it never reaches the journal,
// the reports or what customers owe. It has its own numbers, which leaves no gaps in the invoices.
export const saleNumber = d => (d.type === 'quotation' || isService(d) ? `${isService(d) ? 'S' : ''}${d.type === 'quotation' ? 'Q' : ''}-${String(d.number).padStart(3, '0')}` : String(d.number));
export const quoteInvoice = (s, q) => s.sales.find(d => d.quoteId === q.id && !d.void);
export function quoteStatus(s, q, today) {
  if (quoteInvoice(s, q)) return 'Accepted';
  if (q.declined) return 'Declined';
  return q.due && q.due < today ? 'Expired' : 'Waiting';
}
export function saveQuote(s, input) {
  const q = { ...structuredClone(input), type: 'quotation', payments: [], historical: false };
  checkItems(s, q);
  need(!q.due || isDate(q.due) && q.due >= q.date, 'The quotation must be valid until its date or later.');
  if (!q.id) q.id = uid();
  need(!quoteInvoice(s, q), 'This quotation already has an invoice.');
  q.number = s.quotes.find(x => x.id === q.id)?.number ?? Math.max(0, ...s.quotes.filter(sameLine(q)).map(x => x.number)) + 1;
  upsert(s.quotes, q);
  return q;
}

// Invoices and receipts share one number sequence, as QuickBooks did.
export function saveSale(s, input) {
  const d = structuredClone(input);
  need(d.type === 'invoice' || d.type === 'receipt', 'Choose invoice or receipt.');
  for (const l of d.items) delete l.optional; // whatever is on an invoice was accepted
  checkItems(s, d);
  d.payments ||= [];
  const total = saleTotal(d);
  if (d.quoteId) need(!s.sales.some(x => x.quoteId === d.quoteId && !x.void && x.id !== d.id), 'This quotation already has an invoice.');
  if (d.type === 'receipt') {
    if (!d.historical) needCash(s, d.payments[0]?.accountId);
    d.payments = [{ id: d.payments[0].id || uid(), date: d.date, accountId: d.payments[0].accountId, amount: total, note: 'Payment' }];
  }
  checkPayments(s, d, total);
  if (d.historical) need(paid(d) === total || d.items.every(l => l.accountId), 'Choose an item for every line, because part of this sale is still unpaid.');
  if (!d.id) d.id = uid();
  const old = s.sales.find(x => x.id === d.id);
  if (old) d.number = old.number;
  else if (d.number == null && isService(d)) d.number = Math.max(0, ...s.sales.filter(isService).map(x => x.number)) + 1;
  else if (d.number == null) {
    const used = new Set(s.sales.filter(sameLine(d)).map(x => x.number));
    let n = s.nextNumber;
    while (used.has(n)) n++;
    d.number = n;
    s.nextNumber = n + 1;
  }
  need(!s.sales.filter(sameLine(d)).some(x => x.number === d.number && x.id !== d.id), `Number ${saleNumber(d)} is already used.`);
  upsert(s.sales, d);
  return d;
}

export function saveExpense(s, input) {
  const e = structuredClone(input);
  need(isDate(e.date), 'Enter a valid date.');
  need(!e.supplierId || s.contacts.some(c => c.id === e.supplierId), 'Choose a supplier.');
  need(e.lines.length, 'Add at least one line.');
  for (const l of e.lines) {
    need(['cogs', 'expense'].includes(account(s, l.accountId)?.type) || (e.historical && !l.accountId && l.description), 'Choose a category for every line.');
    need(whole(l.amount) && l.amount > 0, 'Amounts must be whole shillings, more than zero.');
  }
  e.payments ||= [];
  const total = expenseTotal(e);
  checkPayments(s, e, total);
  need(paid(e) === total || e.supplierId, 'Choose the supplier you owe.');
  if (e.historical) need(paid(e) === total, 'Only fully paid expenses can be marked as already in QuickBooks.');
  if (!e.id) e.id = uid();
  upsert(s.expenses, e);
  return e;
}

export function addPayment(s, kind, id, payment) {
  const doc = s[kind].find(x => x.id === id);
  need(doc && !doc.void && (!doc.historical || kind === 'sales'), 'This document cannot take payments.');
  const next = structuredClone(doc);
  need(isDate(payment.date), 'Enter a payment date.');
  next.payments.push({ id: uid(), note: 'Payment', ...payment, ...(doc.historical && { counted: false }) });
  checkPayments(s, next, kind === 'sales' ? saleTotal(next) : expenseTotal(next));
  upsert(s[kind], next);
}

export function saveTransfer(s, t) {
  need(isDate(t.date), 'Enter a valid date.');
  const from = account(s, t.from), to = account(s, t.to);
  const ok = a => a && (a.type === 'cash' || a.type === 'equity');
  need(ok(from) && ok(to) && from.id !== to.id, 'Choose two different accounts.');
  need(from.type === 'cash' || to.type === 'cash', 'One side must be a cash account.');
  need(whole(t.amount) && t.amount > 0, 'Enter an amount more than zero.');
  need(whole(t.fee || 0) && (t.fee || 0) >= 0, 'The fee must be whole shillings.');
  need(!t.fee || from.type === 'cash', 'A fee needs a cash account to come out of.');
  upsert(s.transfers, { ...t, fee: t.fee || 0, id: t.id || uid() });
}

// ---------- Journal ----------
// Splits a document across its payments for cash basis. Works from running
// totals so rounding never drifts, and every entry balances exactly.
function cashEntries(doc, parts, total, direction, base) {
  const out = [];
  let cum = 0;
  let prev = parts.map(() => 0);
  for (const p of [...doc.payments].sort((a, b) => a.date.localeCompare(b.date))) {
    cum += p.amount;
    const now = parts.map(x => Math.round((x.amount * cum) / total));
    now[now.length - 1] = -direction * cum - sum(now.slice(0, -1));
    out.push({
      ...base, date: p.date, payment: p,
      lines: [{ accountId: p.accountId, amount: direction * p.amount },
        ...parts.map((x, i) => ({ accountId: x.accountId, amount: now[i] - prev[i] }))],
    });
    prev = now;
  }
  return out;
}

export function journal(s, basis = 'accrual') {
  const out = [];
  const who = id => s.contacts.find(c => c.id === id)?.name || '';
  const post = (doc, parts, total, direction, control, base) => {
    if (basis === 'cash') return out.push(...cashEntries(doc, parts, total, direction, base));
    out.push({ ...base, date: doc.date, lines: [{ accountId: control, amount: direction * total }, ...parts] });
    for (const p of doc.payments) {
      out.push({ ...base, date: p.date, lines: [
        { accountId: p.accountId, amount: direction * p.amount }, { accountId: control, amount: -direction * p.amount }] });
    }
  };
  for (const d of s.sales) {
    if (d.void) continue;
    const parts = d.items.map(l => ({ accountId: l.accountId, amount: -lineAmount(l) }));
    if (d.shipping) parts.push({ accountId: 'shipping', amount: -d.shipping });
    if (d.discount) parts.push({ accountId: isService(d) ? d.items[0].accountId : 'discounts', amount: d.discount });
    const base = { kind: 'sales', id: d.id, memo: `${d.type === 'invoice' ? 'Invoice' : 'Receipt'} ${saleNumber(d)} · ${who(d.customerId)}` };
    if (!d.historical) { post(d, parts, saleTotal(d), 1, 'ar', base); continue; }
    // The QuickBooks totals already hold what was paid. Only the balance is still to come:
    // it is owed from the start, and becomes income when it is paid.
    const owedThen = saleTotal(d) - sum(d.payments.filter(p => p.counted !== false), p => p.amount);
    if (!owedThen) continue;
    const accrual = basis === 'accrual';
    if (accrual) out.push({ ...base, date: d.date, lines: [{ accountId: 'ar', amount: owedThen }, { accountId: 'opening', amount: -owedThen }] });
    for (const e of cashEntries(d, parts, saleTotal(d), 1, base)) {
      if (e.payment.counted !== false) continue;
      out.push(accrual ? { ...e, lines: [...e.lines, { accountId: 'ar', amount: -e.payment.amount }, { accountId: 'opening', amount: e.payment.amount }] } : e);
    }
  }
  for (const e of s.expenses) {
    if (e.void || e.historical) continue;
    const parts = e.lines.map(l => ({ accountId: l.accountId, amount: l.amount }));
    const names = [...new Set(e.lines.map(l => account(s, l.accountId).name))].join(', ');
    post(e, parts, expenseTotal(e), -1, 'ap', {
      kind: 'expenses', id: e.id, memo: names + (e.supplierId ? ` · ${who(e.supplierId)}` : '') });
  }
  for (const t of s.transfers) {
    const lines = [{ accountId: t.to, amount: t.amount }, { accountId: t.from, amount: -t.amount - t.fee }];
    if (t.fee) lines.push({ accountId: 'momo-fees', amount: t.fee });
    out.push({ kind: 'transfers', id: t.id, date: t.date, lines,
      memo: `${account(s, t.from).name} → ${account(s, t.to).name}${t.note ? ' · ' + t.note : ''}` });
  }
  for (const m of s.imports) {
    const lines = m.lines.map(l => ({
      accountId: l.accountId, amount: account(s, l.accountId).type === 'income' ? -l.amount : l.amount }));
    lines.push({ accountId: 'opening', amount: -sum(lines, l => l.amount) });
    out.push({ kind: 'imports', id: m.id, date: m.to, from: m.from, to: m.to, memo: 'QuickBooks totals', lines });
  }
  return out;
}

// ---------- Reports ----------
export function profitAndLoss(s, from, to, basis = 'cash', entries = journal(s, basis)) {
  const totals = new Map();
  const excluded = [];
  for (const e of entries) {
    if (e.kind === 'imports') {
      // Imported totals cover a whole period and cannot be split into months.
      if (!(from <= e.from && e.to <= to)) {
        if (e.from <= to && e.to >= from) excluded.push({ from: e.from, to: e.to });
        continue;
      }
    } else if (e.date < from || e.date > to) continue;
    for (const l of e.lines) totals.set(l.accountId, (totals.get(l.accountId) || 0) + l.amount);
  }
  const section = type => {
    const rows = s.accounts.filter(a => a.type === type && totals.get(a.id))
      .map(a => ({ id: a.id, name: a.name, amount: totals.get(a.id) * (type === 'income' || type === 'service' ? -1 : 1) }));
    return { rows, total: sum(rows, r => r.amount) };
  };
  const income = section('income'), services = section('service'), cogs = section('cogs'), expenses = section('expense');
  const gross = income.total - cogs.total;
  return { income, services, cogs, expenses, gross, net: gross + services.total - expenses.total, excluded };
}

// Splits a date range into calendar months or years, clipped to the range.
export function periods(from, to, unit) {
  const out = [];
  for (let start = from; start <= to;) {
    const y = start.slice(0, 4), m = start.slice(0, 7);
    const last = unit === 'year' ? `${y}-12-31` : monthEnd(m);
    out.push({ label: unit === 'year' ? y : m, from: start, to: last < to ? last : to });
    start = addDays(last, 1);
  }
  return out;
}
export const monthEnd = ym => addDays(addDays(`${ym}-01`, 31).slice(0, 8) + '01', -1);
export const firstDate = s => journal(s).reduce((d, e) => { const x = e.from || e.date; return !d || (x && x < d) ? x : d; }, '');

// Profit and loss with one column per month or year, and a total.
export function profitAndLossBy(s, from, to, unit, basis = 'cash') {
  const entries = journal(s, basis), cols = periods(from, to, unit);
  return { cols, parts: cols.map(p => profitAndLoss(s, p.from, p.to, basis, entries)) };
}

export function balances(s, asOf = '9999-12-31', entries = journal(s)) {
  const b = Object.fromEntries(s.accounts.map(a => [a.id, 0]));
  for (const e of entries) if (e.date <= asOf) for (const l of e.lines) b[l.accountId] += l.amount;
  return b;
}

export function balanceSheet(s, asOf) {
  // QuickBooks totals say nothing about cash held, so they belong in profit reports only.
  const b = balances(s, asOf, journal(s).filter(e => e.kind !== 'imports'));
  const rows = (types, sign) => s.accounts.filter(a => types.includes(a.type) && b[a.id])
    .map(a => ({ id: a.id, name: a.name, amount: b[a.id] * sign }));
  const assets = rows(['cash', 'receivable'], 1);
  const liabilities = rows(['payable'], -1);
  const equity = rows(['equity'], -1);
  const earnings = -sum(s.accounts.filter(a => ['income', 'service', 'cogs', 'expense'].includes(a.type)), a => b[a.id]);
  if (earnings) equity.push({ id: 'earnings', name: 'Profit since starting this app', amount: earnings });
  return { assets, liabilities, equity,
    totalAssets: sum(assets, r => r.amount), totalLiabilities: sum(liabilities, r => r.amount), totalEquity: sum(equity, r => r.amount) };
}

export function register(s, accountId) {
  let balance = 0;
  return journal(s)
    .map(e => ({ ...e, amount: sum(e.lines.filter(l => l.accountId === accountId), l => l.amount) }))
    .filter(e => e.amount)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(e => ({ ...e, balance: (balance += e.amount) }));
}

// ---------- QuickBooks import ----------
export function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function parseMoney(text) {
  const c = parseCents(text);
  return c === null ? null : Math.round(c / 100) || 0;
}
// QuickBooks can hold cents. Totals are checked to the cent, then stored as whole shillings.
function parseCents(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || t.includes('-');
  const digits = t.replace(/^\(|\)$/g, '').replace(/ush|ugx|[,\s-]/gi, '');
  if (!/^\d+(\.\d+)?$/.test(digits)) return null;
  const n = Math.round(Number(digits) * 100);
  return neg && n ? -n : n;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function parsePeriod(text) {
  const halves = String(text).split(/\s*[-–—]\s*/);
  if (halves.length !== 2) return null;
  const read = h => {
    const month = MONTHS.indexOf((h.match(/[a-z]{3,}/i)?.[0] || '').slice(0, 3).toLowerCase());
    return { month, year: h.match(/\b\d{4}\b/)?.[0], day: h.match(/\b\d{1,2}\b/)?.[0] };
  };
  const [a, b] = halves.map(read);
  if (b.month < 0) return null;
  const year = b.year || a.year;
  if (!year || a.month < 0) return null;
  const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const last = new Date(Date.UTC(+year, b.month + 1, 0)).getUTCDate();
  return { from: iso(a.year || year, a.month, a.day || 1), to: iso(year, b.month, b.day || last) };
}

const SECTIONS = [
  [/^(other )?income$|^revenue$/i, 'income'],
  [/^cost of (sales|goods sold)$/i, 'cogs'],
  [/^(other )?expenses?$/i, 'expense'],
];

// Reads one amount column: the lines, and a check of every total printed in the file.
function readColumn(rows, col) {
  const lines = [], stated = {};
  let type = null;
  for (const r of rows) {
    const name = (r[0] || '').trim();
    const amount = parseCents(r[col]);
    if (!name) continue;
    if (/^gross profit$/i.test(name)) { stated.gross = amount; continue; }
    if (/^net (earnings|income|profit)$/i.test(name)) { stated.net = amount; continue; }
    const total = name.match(/^total (?:for )?(.+)$/i);
    if (total) {
      const t = SECTIONS.find(([re]) => re.test(total[1]))?.[1];
      if (t && amount !== null) stated[t] = (stated[t] || 0) + amount;
      continue; // other "Total ..." rows are sub-totals of lines already read
    }
    const section = SECTIONS.find(([re]) => re.test(name));
    if (section && amount === null) { type = section[1]; continue; }
    if (type && amount) lines.push({ name, type, cents: amount });
  }
  const by = t => sum(lines.filter(l => l.type === t), l => l.cents);
  const got = { income: by('income'), cogs: by('cogs'), expense: by('expense') };
  got.gross = got.income - got.cogs;
  got.net = got.gross - got.expense;
  const checks = ['income', 'cogs', 'gross', 'expense', 'net'].filter(k => stated[k] != null)
    .map(k => ({ key: k, stated: Math.round(stated[k] / 100), got: Math.round(got[k] / 100), ok: stated[k] === got[k] }));
  return { lines, checks, net: Math.round(got.net / 100) };
}
const whole100 = lines => lines.map(l => ({ name: l.name, type: l.type, amount: Math.round(l.cents / 100) }));

// Accepts a report with one Total column, or one column per month and a Total.
export function parseQuickBooksPL(text) {
  const rows = parseCSV(text);
  need(rows.slice(0, 6).some(r => /profit and loss/i.test(r[0] || '')), 'This is not a QuickBooks Profit and Loss CSV.');
  const header = rows.find(r => !(r[0] || '').trim() && r.some(c => /^total$/i.test(c.trim())));
  const totalCol = header ? header.findIndex(c => /^total$/i.test(c.trim())) : 1;
  const total = readColumn(rows, totalCol);
  need(total.lines.length, 'No amounts were found in this file.');
  const out = { lines: whole100(total.lines), checks: total.checks, net: total.net, months: null };
  if (totalCol === 1) {
    need(!rows.some(r => r.filter(c => parseCents(c) !== null).length > 1), 'This report has several amount columns. Export it by month, or with a single Total column.');
    return { ...out, ...(rows.slice(0, 6).map(r => parsePeriod(r[0] || '')).find(Boolean) || { from: '', to: '' }) };
  }
  const run = rows.map(r => (r[0] || '').match(/basis .*?(\d{1,2}) ([a-z]+) (\d{4})/i)).find(Boolean);
  const runDate = run && `${run[3]}-${String(MONTHS.indexOf(run[2].slice(0, 3).toLowerCase()) + 1).padStart(2, '0')}-${run[1].padStart(2, '0')}`;
  out.months = header.slice(1, totalCol).map((label, i) => {
    const m = MONTHS.indexOf(label.match(/[a-z]{3,}/i)?.[0].slice(0, 3).toLowerCase()), year = label.match(/\b\d{4}\b/)?.[0];
    need(m >= 0 && year, 'This report has several amount columns. Export it by month, or with a single Total column.');
    const ym = `${year}-${String(m + 1).padStart(2, '0')}`, end = monthEnd(ym), c = readColumn(rows, i + 1);
    // The month the report was run in is not finished yet, so it only covers up to that day.
    return { from: `${ym}-01`, to: isDate(runDate) && runDate.startsWith(ym) ? runDate : end, cents: c.lines, lines: whole100(c.lines), checks: c.checks, net: c.net };
  });
  need(out.months.every((m, i, all) => !i || m.from > all[i - 1].to), 'The months are not in order.');
  // Every account must also add up across the months.
  for (const l of total.lines) {
    const across = sum(out.months, m => sum(m.cents.filter(x => x.name === l.name && x.type === l.type), x => x.cents));
    need(across === l.cents, `${l.name} does not add up across the months.`);
  }
  for (const m of out.months) delete m.cents;
  return { ...out, from: out.months[0].from, to: out.months.at(-1).to };
}

export function importQuickBooks(s, parsed) {
  need(isDate(parsed.from) && isDate(parsed.to) && parsed.from <= parsed.to, 'Enter the period this report covers.');
  const blocks = parsed.months || [parsed];
  need([parsed, ...blocks].every(b => b.checks.some(c => c.key === 'net') && b.checks.every(c => c.ok)), 'The lines do not add up to the totals in the file.');
  // A newer report for an overlapping period replaces the old one, so nothing is counted twice.
  s.imports = s.imports.filter(m => m.to < parsed.from || m.from > parsed.to);
  for (const b of blocks) {
    // Months with nothing in them are kept too: they are known to be empty.
    const lines = b.lines.map(l => {
      let a = s.accounts.find(x => x.type === l.type && x.name.toLowerCase() === l.name.toLowerCase());
      if (!a) s.accounts.push(a = A(uid(), l.name, l.type));
      return { accountId: a.id, amount: l.amount };
    });
    s.imports.push({ id: uid(), from: b.from, to: b.to, lines });
  }
}

export const coveredByImport = (s, date) => s.imports.some(m => m.from <= date && date <= m.to);

export function checkBackup(data) {
  if (data && typeof data === 'object') for (const k of ['quotes', 'hidden']) data[k] ??= []; // lists that older backups do not have
  const lists = ['quotes', 'hidden', 'accounts', 'products', 'contacts', 'sales', 'expenses', 'transfers', 'imports'];
  need(data?.version === 1 && data.business && whole(data.nextNumber) && lists.every(k => Array.isArray(data[k])),
    'This is not a Bwizy Bites backup file.');
  const ids = new Set(data.accounts.map(a => a.id));
  need(['ar', 'ap', 'opening', 'capital', 'drawings', 'discounts', 'shipping', 'momo-fees'].every(id => ids.has(id)), 'The backup is missing accounts.');
  try {
    for (const basis of ['accrual', 'cash']) for (const e of journal(data, basis)) {
      need(sum(e.lines, l => l.amount) === 0 && e.lines.every(l => ids.has(l.accountId)), 'unbalanced');
    }
  } catch { throw new Error('The backup file is damaged.'); }
  return data;
}

// ---------- Database records ----------
const LISTS = ['accounts', 'products', 'contacts', 'hidden', 'quotes', 'sales', 'expenses', 'transfers', 'imports'];
// Same text for the same data, whatever order the fields come in.
export const canon = v => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x));

export function toRecords(s) {
  const out = new Map([['meta', { version: 1, business: s.business, nextNumber: s.nextNumber, lastBackup: s.lastBackup }]]);
  for (const kind of LISTS) s[kind].forEach((item, pos) => out.set(`${kind}:${encodeURIComponent(item.id)}`, { kind, pos, item }));
  return out;
}
export function fromRecords(docs) {
  const { version, business, nextNumber, lastBackup } = docs.get('meta');
  const s = { version, business, nextNumber, lastBackup };
  for (const kind of LISTS) s[kind] = [];
  for (const d of [...docs.values()].filter(d => LISTS.includes(d.kind)).sort((a, b) => a.pos - b.pos)) s[d.kind].push(d.item);
  return s;
}
// Position only orders the lists, so a changed position alone is not worth a write.
export function changes(before, after) {
  const set = [...after].filter(([id, d]) => { const b = before.get(id); return !b || canon(b.item ?? b) !== canon(d.item ?? d); });
  return { set, remove: [...before.keys()].filter(id => !after.has(id)) };
}
export function mustMatch(latest, opened) {
  need(!opened || canon(latest) === canon(opened), 'Someone else changed this while you had it open. Go back and open it again.');
}

// ---------- Reminders ----------
// Birthdays and anniversaries are kept as MM-DD, because the year is usually not known.
export const isMonthDay = v => /^\d{2}-\d{2}$/.test(v || '') && isDate('2024-' + v);
export function nextDate(monthDay, today) {
  const on = y => (isDate(`${y}-${monthDay}`) ? `${y}-${monthDay}` : `${y}-02-28`); // 29 Feb in other years
  const y = +today.slice(0, 4);
  return on(y) >= today ? on(y) : on(y + 1);
}
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
export const celebrations = (s, today) => s.contacts.filter(c => !c.archived).flatMap(c => ['birthday', 'anniversary'].filter(k => isMonthDay(c[k]))
  .map(kind => ({ kind, contactId: c.id, date: nextDate(c[kind], today) }))).sort((a, b) => a.date.localeCompare(b.date));

// Worked out from the books each time, so a paid invoice or a changed date clears itself.
export function reminders(s, today, ahead = 14) {
  const near = (date, days) => date && date <= addDays(today, days);
  const list = celebrations(s, today).filter(x => near(x.date, ahead)).map(x => ({ ...x, key: `${x.kind}-${x.contactId}`, until: x.date }));
  const later = addDays(today, 2); // money reminders come back after three days
  for (const d of s.sales) {
    if (d.void) continue;
    const base = { docId: d.id, contactId: d.customerId };
    // Same-day sales are handed over on the spot, so only later deliveries are worth a reminder.
    if (!d.historical && d.shipDate > d.date && d.shipDate >= today && near(d.shipDate, 2)) list.push({ ...base, kind: 'delivery', key: `delivery-${d.id}`, date: d.shipDate, until: d.shipDate });
    if (saleBalance(d) > 0 && near(d.due || d.date, 3)) list.push({ ...base, kind: 'invoice', key: `invoice-${d.id}`, date: d.due || d.date, until: later });
  }
  for (const q of s.quotes) {
    if (quoteStatus(s, q, today) === 'Waiting' && near(q.due, 3)) list.push({ kind: 'quote', key: `quote-${q.id}`, docId: q.id, contactId: q.customerId, date: q.due, until: later });
  }
  for (const e of s.expenses) {
    if (!e.historical && expenseBalance(e) > 0 && near(e.date, -14)) list.push({ kind: 'bill', key: `bill-${e.id}`, docId: e.id, contactId: e.supplierId, date: e.date, until: later });
  }
  const off = new Map(s.hidden.map(h => [h.id, h.until]));
  return list.filter(x => !(off.get(x.key) >= today)).map(x => ({ ...x, days: daysBetween(today, x.date) })).sort((a, b) => a.date.localeCompare(b.date));
}
// Shared by everyone, so two people do not message the same customer.
export function hideReminder(s, key, until, today) {
  s.hidden = s.hidden.filter(h => h.id !== key && h.until >= today);
  s.hidden.push({ id: key, until });
}

// Money received from each customer, or spent with each supplier, in a period.
export function byContact(s, kind, from, to) {
  const rows = new Map();
  for (const d of s[kind]) {
    if (d.void) continue;
    const id = (kind === 'sales' ? d.customerId : d.supplierId) || '';
    const amount = sum(d.payments.filter(p => p.date >= from && p.date <= to), p => p.amount);
    const made = d.date >= from && d.date <= to ? 1 : 0;
    if (!amount && !made) continue;
    const x = rows.get(id) || { id, name: s.contacts.find(c => c.id === id)?.name || 'No name', count: 0, amount: 0 };
    x.count += made; x.amount += amount;
    rows.set(id, x);
  }
  return [...rows.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}

export const hasRecords = (s, id) => [...s.sales, ...s.quotes, ...s.expenses].some(d => d.customerId === id || d.supplierId === id);
// Someone with sales or purchases is only taken off the lists, so old documents keep their name.
export function deletePerson(s, id) {
  const c = s.contacts.find(x => x.id === id);
  need(c, 'This person was already deleted.');
  if (hasRecords(s, id)) c.archived = true;
  else s.contacts = s.contacts.filter(x => x !== c);
}

// Spending by category, with a budget for one month at the sales you expect.
// Costs of sales follow what you sell. Other expenses follow their monthly average.
export function spending(s, from, to, today, expected) {
  const entries = journal(s, 'accrual'), all = profitAndLoss(s, from, to, 'accrual', entries), first = firstDate(s);
  const start = first > from ? first : from, end = to < monthEnd(today.slice(0, 7)) ? to : monthEnd(today.slice(0, 7));
  const months = periods(start, end, 'month').map(m => ({ ...m, pl: profitAndLoss(s, m.from, m.to, 'accrual', entries) }));
  const n = months.length || 1, sales = all.income.total, up = x => Math.ceil(x / 1000 - 1e-9) * 1000;
  expected ??= Math.max(0, up(sales / n));
  const section = key => all[key].rows.map(r => {
    const each = months.map(m => m.pl[key].rows.find(x => x.id === r.id)?.amount || 0), average = r.amount / n;
    const share = sales > 0 ? r.amount / sales : 0;
    return { ...r, each, average: Math.round(average), highest: Math.max(0, ...each), per: Math.round(share * 100000),
      budget: Math.max(0, up(key === 'cogs' && share ? share * expected : average)) };
  }).sort((a, b) => b.amount - a.amount);
  return { months, sales, expected, cogs: section('cogs'), expenses: section('expenses'), excluded: all.excluded };
}

// The purchases behind one category, grouped by the item name typed on each line and by supplier.
export function purchases(s, accountId, from, to) {
  const list = [], items = new Map(), suppliers = new Map();
  const add = (map, key, name, l, date) => {
    const x = map.get(key) || { name, count: 0, amount: 0, last: '' };
    x.count++; x.amount += l.amount; if (date > x.last) x.last = date;
    map.set(key, x);
  };
  for (const e of s.expenses) {
    if (e.void || e.date < from || e.date > to) continue;
    for (const l of e.lines) {
      if (l.accountId !== accountId) continue;
      const item = (l.description || '').trim().replace(/\s+/g, ' '), supplier = s.contacts.find(c => c.id === e.supplierId)?.name || 'No supplier';
      list.push({ id: e.id, date: e.date, item, supplier, amount: l.amount });
      add(items, item.toLowerCase(), item || 'No item name', l, e.date);
      add(suppliers, e.supplierId || '', supplier, l, e.date);
    }
  }
  const sorted = m => [...m.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  return { list: list.sort((a, b) => b.date.localeCompare(a.date)), items: sorted(items), suppliers: sorted(suppliers) };
}

// Fills the amounts into a standard note: {total} is the total and {20%} is that share of it.
// Shares are rounded as a running total, so a plan that adds up to 100% adds up to the total.
export function fillNote(text, total) {
  const money = n => 'Ush ' + n.toLocaleString('en-US'), at = p => Math.round(total * p / 100);
  let done = 0;
  return (text || '').replace(/\{total\}|\{(\d+(?:\.\d+)?)%\}/g, (all, p) => (p ? money(at(done += Number(p)) - at(done - Number(p))) : money(total)));
}
