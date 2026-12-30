import * as C from './core.js';
import * as DB from './cloud.js';
import { salePdf } from './pdf.js';

const $ = (q, el = document) => el.querySelector(q);
const $$ = (q, el = document) => [...el.querySelectorAll(q)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = n => Number(n).toLocaleString('en-US');
const ush = n => (n < 0 ? '-' : '') + 'Ush ' + num(Math.abs(n));
const day = d => (C.isDate(d) ? d.split('-').reverse().join('/') : '');
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-'); };
const main = $('#main'), dialog = $('#dialog');

// ---------- Books ----------
let S = C.newState();
let status = 'loading', info = {};
// All changes go through here. The change runs on a copy, and only a finished save is shown.
async function commit(change) {
  const out = await DB.commit(change);
  S = out.state;
  return out.result;
}
const OLD = 'bwizybites.books.v1'; // where this app kept its books before the database
function oldBooks() {
  try { return C.checkBackup(JSON.parse(localStorage.getItem(OLD))); } catch { return null; }
}
const retireOld = () => { localStorage.setItem(OLD + '.moved', localStorage.getItem(OLD)); localStorage.removeItem(OLD); };

// ---------- Helpers ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3500);
}
const go = h => { if (location.hash === h) render(); else location.hash = h; };
const contact = id => S.contacts.find(c => c.id === id);
const saleDoc = id => S.sales.find(x => x.id === id) || S.quotes.find(x => x.id === id);
const acct = id => C.account(S, id);
const ofType = (...t) => S.accounts.filter(a => t.includes(a.type) && !a.archived);
const opt = (v, label, sel) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(label)}</option>`;
const opts = (list, sel) => list.map(x => opt(x.id, x.name, sel)).join('');
// Keeps an archived account selectable on records that already use it.
const acctOpts = (sel, ...types) => {
  const list = ofType(...types), cur = sel && acct(sel);
  if (cur && !list.includes(cur)) list.push(cur);
  return opts(list, sel);
};
// Records brought in from QuickBooks do not say which account was used.
const UNKNOWN = '?', unknownOpt = d => d?.historical && d.payments[0] && !d.payments[0].accountId ? opt(UNKNOWN, 'Not known', UNKNOWN) : '';
// Someone deleted stays selectable on records that already use them.
const people = (kind, sel) => S.contacts.filter(c => c.kind === kind && (!c.archived || c.id === sel)).sort((a, b) => a.name.localeCompare(b.name));
const field = (label, name, value = '', attrs = '') => `<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const money = (label, name, value = '', attrs = '') => field(label, name, value || '', `inputmode="numeric" autocomplete="off" ${attrs}`);
const pick = (label, name, options, attrs = '') => `<label>${label}<select name="${name}" ${attrs}>${options}</select></label>`;
function readMoney(v, label = 'Amount') {
  const t = String(v || '').replace(/[,\s]/g, '');
  if (!t) return 0;
  if (!/^\d+$/.test(t)) throw new Error(`${label} must be whole shillings, for example 150,000.`);
  return Number(t);
}
const quiet = v => { try { return readMoney(v); } catch { return 0; } };
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
// Blocks a second tap while a save is on its way.
async function submitting(form, fn, done = () => {}) {
  if (form.dataset.busy) return;
  form.dataset.busy = '1';
  const btn = $('button:not([type=button])', form), label = btn.textContent, err = $('.err', form);
  err.textContent = ''; btn.disabled = true; btn.textContent = 'Saving';
  try { await fn(new FormData(form)); done(); } catch (e) { err.textContent = e.message; }
  delete form.dataset.busy; btn.disabled = false; btn.textContent = label;
}
function modal(title, body, submit, onSubmit, cls = 'primary') {
  dialog.innerHTML = `<form><h2>${esc(title)}</h2>${body}<p class="err" role="alert"></p>
    <div class="row"><button class="${cls}">${esc(submit)}</button><button type="button" class="x" data-close>Cancel</button></div></form>`;
  $('[data-close]', dialog).onclick = () => dialog.close();
  $('form', dialog).onsubmit = e => {
    e.preventDefault();
    submitting(e.target, onSubmit, () => dialog.close());
  };
  dialog.showModal();
}
function onForm(form, fn) {
  form.onsubmit = e => {
    e.preventDefault();
    submitting(form, fn);
  };
}
const saved = msg => { toast(msg); render(); };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = n => String(n).padStart(2, '0');
const dayMonth = md => (C.isMonthDay(md) ? `${+md.slice(3)} ${MONTHS[+md.slice(0, 2) - 1]}` : '');
const dayMonthField = (label, name, v = '') => `<fieldset class="dm"><legend>${label}</legend>
  <select name="${name}-d" aria-label="${label}, day">${opt('', 'Day', '')}${Array.from({ length: 31 }, (_, i) => opt(two(i + 1), i + 1, v.slice(3))).join('')}</select>
  <select name="${name}-m" aria-label="${label}, month">${opt('', 'Month', '')}${MONTHS.map((m, i) => opt(two(i + 1), m, v.slice(0, 2))).join('')}</select></fieldset>`;
const dateFields = c => `<div class="grid">${dayMonthField('Birthday', 'birthday', c.birthday)}${dayMonthField('Wedding anniversary', 'anniversary', c.anniversary)}</div>`;
function readDates(f, item) {
  for (const k of ['birthday', 'anniversary']) {
    const d = f.get(k + '-d'), m = f.get(k + '-m');
    if (d || m) { if (!C.isMonthDay(`${m}-${d}`)) throw new Error(`Choose a real day and month for the ${k}.`); item[k] = `${m}-${d}`; } else delete item[k];
  }
}
// Adds or changes the dates of one customer. Dates already saved are filled in when the customer is chosen.
function celebrationDialog() {
  modal('Add a celebration', `${pick('Customer', 'who', `<option value="">Choose</option><option value="+">+ New customer</option>${opts(people('customer'))}`, 'required')}<div id="dates" style="margin-top:14px">${dateFields({})}</div>`, 'Save', async f => {
    const c = contact(f.get('who')), item = { ...c };
    readDates(f, item);
    if (!item.birthday && !item.anniversary && !c.birthday && !c.anniversary) throw new Error('Choose a birthday or a wedding anniversary.');
    await commit(s => { const i = s.contacts.findIndex(x => x.id === c.id); C.mustMatch(s.contacts[i], c); s.contacts[i] = item; });
    saved('Saved');
  });
  $('[name=who]', dialog).onchange = e => {
    if (e.target.value === '+') { dialog.close(); contactDialog('customer', null, () => saved('Saved')); return; }
    $('#dates', dialog).innerHTML = dateFields(contact(e.target.value) || {});
  };
}
function contactDialog(kind, id, done) {
  const c = contact(id) || { kind };
  modal(`${id ? 'Edit' : 'New'} ${kind}`,
    `${field('Name', 'name', c.name, 'required maxlength="120"')}<div class="grid" style="margin-top:14px">${field('Phone', 'phone', c.phone, 'type="tel"')}${field('Email', 'email', c.email, 'type="email"')}</div>
     ${kind === 'customer' ? dateFields(c) : ''}
     <label>Address<textarea name="address" rows="2">${esc(c.address)}</textarea></label>`, 'Save', async f => {
      const item = { ...c, id: id || C.uid(), kind, ...Object.fromEntries(['name', 'phone', 'email', 'address'].map(k => [k, f.get(k).trim()])) };
      if (!item.name) throw new Error('Enter a name.');
      if (kind === 'customer') readDates(f, item);
      await commit(s => { const i = s.contacts.findIndex(x => x.id === item.id); C.mustMatch(s.contacts[i], id ? c : null); if (i < 0) s.contacts.push(item); else s.contacts[i] = item; });
      done(item);
    });
}
// A people dropdown whose last option creates a new one without leaving the form.
function wirePeople(select, kind) {
  let last = select.value;
  select.onchange = () => {
    if (select.value !== '+') { last = select.value; return; }
    select.value = last;
    contactDialog(kind, null, c => {
      select.insertBefore(new Option(c.name, c.id), select.lastElementChild);
      select.value = last = c.id;
    });
  };
}
const historicalBox = (checked, what) => `<label class="check" id="hist" hidden><input type="checkbox" name="historical" ${checked ? 'checked' : ''}>
  <span>This ${what} is already counted in the QuickBooks totals. Keep it as a record only, and do not count it again.</span></label>`;
function wireHistorical(form, isNew) {
  const box = $('#hist', form);
  const update = () => {
    const covered = C.coveredByImport(S, form.elements.date.value);
    // Sales on the last imported day are usually new ones, so only earlier dates are ticked for you.
    if (covered && isNew) form.elements.historical.checked = S.imports.some(m => form.elements.date.value < m.to);
    if (!covered) form.elements.historical.checked = false;
    box.hidden = !covered;
  };
  form.elements.date.addEventListener('change', update);
  update();
}

// ---------- Pages ----------
const NAV = [['#/', 'Home'], ['#/sales', 'Sales'], ['#/expenses', 'Expenses'], ['#/money', 'Money'], ['#/people', 'People'], ['#/reports', 'Reports'], ['#/settings', 'Settings']];
const ahead = () => S.business.remindDays || 14;
const bell = () => {
  const n = C.reminders(S, today(), ahead()).length;
  return `<a class="bell noprint" href="#/reminders" aria-label="Reminders: ${n}"><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" d="M6 10a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7M10 20.500a2.200 2.200 0 0 0 4 0"/></svg>${n ? `<b>${n}</b>` : ''}</a>`;
};
const head = (title, actions = '') => `<div class="head"><div class="row"><h1>${esc(title)}</h1>${bell()}</div><div class="row noprint">${actions}</div></div>`;
const cashTiles = b => `<div class="cash">${S.accounts.filter(a => a.type === 'cash' && (!a.archived || b[a.id])).map(a =>
  `<a href="#/money/${esc(a.id)}">${esc(a.name)}<b class="${b[a.id] < 0 ? 'neg' : ''}"><small>${b[a.id] < 0 ? '-' : ''}Ush</small> ${num(Math.abs(b[a.id]))}</b></a>`).join('')}</div>`;

const oldEntries = () => { const o = oldBooks(); return o && (o.transfers.length || o.expenses.length || o.sales.some(d => !d.historical)); };
// ---------- Reminders ----------
const when = n => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 0 ? `in ${n} days` : n === -1 ? '1 day ago' : `${-n} days ago`);
const its = name => `${name}'s`;
function describe(x) {
  const c = contact(x.contactId) || {}, d = x.docId && (saleDoc(x.docId) || S.expenses.find(e => e.id === x.docId)), from = S.business.name;
  const on = x.date.slice(5), money = d && x.kind !== 'bill' && x.kind !== 'quote' ? ush(C.saleBalance(d)) : '';
  switch (x.kind) {
    case 'birthday': case 'anniversary': {
      const what = x.kind === 'birthday' ? 'birthday' : 'wedding anniversary';
      return { title: `${its(c.name)} ${what}`, text: `${dayMonth(on)}, ${when(x.days)}`, done: 'Done', contact: c, text2: x.days === 0
        ? `Hello from ${from}! Happy ${what} to ${c.name}! We hope the day is a sweet one.`
        : `Hello from ${from}! ${its(c.name)} ${what} is coming up on ${dayMonth(on)}. Would you like us to bake something special for the day?` };
    }
    case 'delivery': return { title: `Deliver to ${c.name}`, text: `${day(x.date)}, ${when(x.days)}: ${d.items.map(l => `${l.qty} x ${l.service}`).join(', ')}`, href: '#/doc/' + d.id, done: 'Done' };
    case 'invoice': return { title: `${c.name} owes ${money}`, text: `Invoice ${C.saleNumber(d)} was due ${when(x.days)}`.replace(/was due (in|today|tomorrow)/, 'is due $1'), late: x.days < 0, href: '#/doc/' + d.id, contact: c,
      text2: `Hello ${c.name}, this is a reminder from ${from}. Invoice ${C.saleNumber(d)} has a balance of ${money}, due ${day(x.date)}. Thank you!` };
    case 'quote': return { title: `Follow up with ${c.name}`, text: `Quotation ${C.saleNumber(d)} for ${ush(C.saleTotal(d))} ends ${when(x.days)}`, href: '#/doc/' + d.id, contact: c,
      text2: `Hello ${c.name}, this is ${from}. Quotation ${C.saleNumber(d)} for ${ush(C.saleTotal(d))} is valid until ${day(x.date)}. Would you like to go ahead?` };
    case 'bill': return { title: `Pay ${c.name}: ${ush(C.expenseBalance(d))}`, text: `Unpaid since ${day(x.date)}`, late: true, href: '#/expense/' + d.id };
  }
}
const reminderList = list => `<ul class="reminders">${list.map(x => { const r = describe(x); return `<li><div><b class="${r.late ? 'neg' : ''}">${r.href ? `<a href="${esc(r.href)}">${esc(r.title)}</a>` : esc(r.title)}</b><span class="${x.days === 0 ? 'now' : 'mute'}">${esc(r.text)}</span></div>
  <div class="row">${r.contact ? (r.contact.phone ? `<button data-act="remind-wa" data-key="${esc(x.key)}">WhatsApp</button>` : `<button data-act="contact" data-kind="customer" data-id="${esc(r.contact.id)}">Add phone</button>`) : ''}
  <button data-act="hide" data-key="${esc(x.key)}">${r.done || 'Later'}</button></div></li>`; }).join('')}</ul>`;
function remindersPage() {
  const t = today(), list = C.reminders(S, t, ahead()), all = C.celebrations(S, t);
  return head('Reminders', '<button class="primary" data-act="celebration">Add celebration</button>') + (list.length ? reminderList(list) : '<p class="mute">Nothing needs attention right now.</p>') +
    `<p class="small mute">Celebrations show ${ahead()} days ahead. You can change this in <a href="#/settings">Settings</a>. Done hides a celebration until next year. Later hides a reminder for three days. Both apply for everyone.</p>
    <h2>All birthdays and anniversaries</h2>${all.length ? `${search}<table><thead><tr><th>Date</th><th>Customer</th><th>Occasion</th><th class="opt">Phone</th></tr></thead><tbody>${all.map(x => { const c = contact(x.contactId); return `<tr><td>${dayMonth(c[x.kind])}</td>
      <td><button class="link" data-act="contact" data-kind="customer" data-id="${esc(c.id)}">${esc(c.name)}</button></td><td>${x.kind === 'birthday' ? 'Birthday' : 'Anniversary'}</td><td class="opt">${esc(c.phone)}</td></tr>`; }).join('')}</tbody></table>`
      : '<p class="mute">No dates yet. Use Add celebration to save the first one.</p>'}`;
}

function home() {
  const t = today(), b = C.balances(S, t), year = t.slice(0, 4);
  const p = C.profitAndLoss(S, `${year}-01-01`, `${year}-12-31`, 'cash');
  const owed = S.sales.filter(d => C.saleBalance(d) > 0).sort((x, y) => (x.due || x.date).localeCompare(y.due || y.date));
  const empty = !S.sales.length && !S.expenses.length && !S.imports.length && !S.transfers.length;
  const due = C.reminders(S, t, ahead());
  const stale = !empty && (!S.lastBackup || C.addDays(S.lastBackup, 30) <= t);
  return head('Bwizy Bites', `<a class="btn primary" href="#/sale/receipt">New receipt</a><a class="btn" href="#/sale/invoice">New invoice</a><a class="btn" href="#/sale/quotation">New quotation</a><a class="btn" href="#/expense">New expense</a>`) +
    (empty ? `<div class="note"><p><b>Set up your books.</b> Restore a backup, or import a QuickBooks Profit and Loss CSV.</p>
      <div class="row"><a class="btn primary" href="#/settings">Go to Settings</a></div></div>` : '') +
    (oldEntries() ? '<div class="note"><p><b>This device has older entries that are not in the shared books.</b> Download them, then enter anything missing.</p><div class="row"><button data-act="save-old">Download old entries</button></div></div>' : '') +
    (stale ? `<div class="note"><p><b>Back up your books.</b> Keep a copy of your own. ${S.lastBackup ? 'Last backup: ' + day(S.lastBackup) + '.' : 'You have not made a backup yet.'}</p>
      <div class="row"><button data-act="backup">Download backup</button></div></div>` : '') +
    (!empty && !S.transfers.some(x => x.from === 'opening') ? `<div class="note"><p><b>Enter how much money you have now.</b> The QuickBooks report does not say what is in Business Cash, MTN MoMo and Airtel Money.</p><div class="row"><a class="btn" href="#/money">Set opening balances</a></div></div>` : '') +
    (due.length ? `<h2 style="margin-top:0">Reminders</h2>${reminderList(due.slice(0, 4))}<p class="small"><a href="#/reminders">${due.length > 4 ? `See all ${due.length} reminders` : 'All reminders and celebration dates'}</a></p>` : '') +
    cashTiles(b) +
    `<h2>Profit in ${year}</h2><table class="report"><tbody>
      ${[['Income', p.income.total], ['Cost of sales', -p.cogs.total], ...(p.services.total ? [['Service income', p.services.total]] : []), ['Expenses', -p.expenses.total]].map(([k, v]) => `<tr><td>${k}</td><td class="n">${ush(v)}</td></tr>`).join('')}
      <tr class="net"><td>Net profit</td><td class="n">${ush(p.net)}</td></tr></tbody></table>
      <p class="small mute">Cash basis: counts money when it is received or paid. <a href="#/reports">See the full report</a></p>
    <h2>Waiting for payment</h2>${owed.length ? salesTable(owed) : '<p class="mute">No customer owes you money.</p>'}`;
}

const salesTable = list => `<div class="scroll"><table><thead><tr><th>No.</th><th>Customer</th><th class="opt">Date</th><th class="opt">Type</th><th>Status</th><th class="n">Total</th></tr></thead><tbody>
  ${list.map(d => `<tr class="${d.void ? 'void' : ''}"><td class="no"><a href="#/doc/${esc(d.id)}">${esc(C.saleNumber(d))}</a></td><td>${esc(contact(d.customerId)?.name)}</td><td class="opt">${day(d.date)}</td><td class="opt">${d.type === 'invoice' ? 'Invoice' : 'Receipt'}</td>
  <td><span class="tag ${C.saleStatus(d, today())}">${C.saleStatus(d, today())}</span></td><td class="n">${num(C.saleTotal(d))}${C.paid(d) && C.saleBalance(d) > 0 ? `<div class="small mute">owes ${num(C.saleBalance(d))}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>`;

const search = `<label class="noprint" style="max-width:360px;margin-bottom:12px">Search<input type="search" id="search" autocomplete="off"></label>`;
const emptyBox = (text, link, label) => `<div class="empty"><p>${text}</p><a class="btn primary" href="${link}">${label}</a></div>`;
const salesHead = (page, actions) => head('Sales', actions) + `<div class="tabs noprint">${[['sales', 'Invoices and receipts'], ['quotes', 'Quotations'], ['services', 'Services']].map(([p, n]) =>
  `<a href="#/${p}" ${p === page ? 'aria-current="page"' : ''}>${n}</a>`).join('')}</div>`;
function sales() {
  const list = S.sales.filter(d => !C.isService(d)).sort((a, b) => b.number - a.number);
  return salesHead('sales', `<a class="btn primary" href="#/sale/receipt">New receipt</a><a class="btn" href="#/sale/invoice">New invoice</a>`) +
    (list.length ? search + salesTable(list) : emptyBox('Use a receipt when the customer pays in full now. Use an invoice for a deposit or later payment.', '#/sale/receipt', 'New receipt'));
}
const quoteTable = list => `<div class="scroll"><table><thead><tr><th>No.</th><th>Customer</th><th class="opt">Date</th><th class="opt">Valid until</th><th>Status</th><th class="n">Total</th></tr></thead><tbody>
    ${list.map(q => { const st = C.quoteStatus(S, q, today()); return `<tr><td class="no"><a href="#/doc/${esc(q.id)}">${esc(C.saleNumber(q))}</a></td><td>${esc(contact(q.customerId)?.name)}</td><td class="opt">${day(q.date)}</td><td class="opt">${day(q.due)}</td>
      <td><span class="tag ${st}">${st}</span></td><td class="n">${num(C.saleTotal(q))}</td></tr>`; }).join('')}</tbody></table></div>`;
function quotes() {
  const list = S.quotes.filter(d => !C.isService(d)).sort((a, b) => b.number - a.number);
  return salesHead('quotes', `<a class="btn primary" href="#/sale/quotation">New quotation</a>`) +
    (list.length ? search + quoteTable(list)
    : emptyBox('Send a price before the customer decides. A quotation is not counted as income or as money owed. When they accept, turn it into an invoice.', '#/sale/quotation', 'New quotation'));
}

const productKey = l => S.products.find(p => p.name === l.service && p.accountId === l.accountId)?.id;
function saleLine(l = {}, service = false, quote = false) {
  const key = l.service ? productKey(l) : '';
  return `<div class="line s">
    ${pick('Item', 'product', `<option value="">Choose</option>${opts(S.products.filter(p => (!p.archived && (acct(p.accountId)?.type === 'service') === service) || p.id === key), key)}${l.service && !key ? `<option value="keep" selected>${esc(l.service)}</option>` : ''}`,
      `data-service="${esc(l.service)}" data-account="${esc(l.accountId)}"`)}
    ${field('Description', 'description', l.description)}${field('Qty', 'qty', l.qty ?? 1, 'inputmode="decimal"')}${money('Price', 'rate', l.rate)}
    <output>0</output><button type="button" class="x" data-remove aria-label="Remove line">×</button>
    ${quote ? `<label class="check wide"><input type="checkbox" name="optional" ${l.optional ? 'checked' : ''}><span>Optional: show the price, but leave it out of the total</span></label>` : ''}</div>`;
}
// Every new service quotation starts with the items marked for it under Settings.
const startItems = () => S.products.filter(p => !p.archived && p.onQuote && acct(p.accountId)?.type === 'service')
  .map(p => ({ service: p.name, accountId: p.accountId, description: p.description || '', qty: 1, rate: p.rate, ...(p.onQuote === 'optional' && { optional: true }) }));
const standardNote = service => S.business[service ? 'serviceNote' : 'quoteNote'] || '';
function saleForm(kind, id, quoteId) {
  const isNewService = /^service-/.test(kind || '');
  kind = kind?.replace('service-', '');
  const d = id ? saleDoc(id) : null, q = quoteId ? S.quotes.find(x => x.id === quoteId) : null;
  const type = d ? d.type : ['invoice', 'quotation'].includes(kind) ? kind : 'receipt';
  if ((id && !d) || d?.void || (quoteId && (!q || C.quoteInvoice(S, q))) || (type === 'quotation' && d && C.quoteInvoice(S, d))) return missing();
  const inv = type === 'invoice', quote = type === 'quotation';
  const service = isNewService || C.isService(d || q || {}), home = service ? '#/services' : quote ? '#/quotes' : '#/sales';
  const start = service && quote && !d ? startItems() : [];
  // Lines saved with no description get the item's usual one when a service quotation is opened to edit.
  const from = service && quote && d ? { ...d, items: d.items.map(l => ({ ...l, description: l.description || S.products.find(p => p.id === productKey(l))?.description || '' })) } : d || q; // a new invoice can start as a copy of an accepted quotation
  const date = d?.date || today();
  queueMicrotask(() => wireSale(type, d, q, service));
  return head(`${d ? 'Edit' : 'New'} ${service ? 'service ' : ''}${type} ${d ? C.saleNumber(d) : ''}`) + (q ? `<p class="note">From quotation ${esc(C.saleNumber(q))}. Check the details, then add a deposit if one was paid.${q.items.some(l => l.optional) ? ' <b>Remove the optional lines the customer did not choose.</b>' : ''}</p>` : '') + `<form autocomplete="off">
    <div class="grid">${pick('Customer', 'customerId', `<option value="">Choose</option>${opts(people('customer', from?.customerId), from?.customerId)}<option value="+">+ New customer</option>`)}
    ${field('Date', 'date', date, 'type="date" required')}${service ? '' : field('Delivery date', 'shipDate', from ? from.shipDate : quote ? '' : date, 'type="date"')}
    ${quote ? field('Valid until', 'due', d ? d.due : C.addDays(date, 14), 'type="date"') : inv ? field('Payment due', 'due', d ? d.due : C.addDays(date, 30), 'type="date"') : pick('Paid into', 'accountId', unknownOpt(d) + acctOpts(d?.payments[0].accountId, 'cash'))}</div>
    <div class="lines">${(from?.items || (start.length ? start : [{}])).map(l => saleLine(l, service, quote)).join('')}</div><button type="button" data-add>Add item</button>
    <div class="sums">${money('Discount', 'discount', from?.discount)}${service ? '' : money('Delivery charge', 'shipping', from?.shipping)}
      <div class="total"><span>Total</span><span id="total"></span></div>
      ${inv && !d ? pick('Payment now', 'payNow', opt('none', 'No payment yet') + opt('deposit', 'Deposit') + opt('full', 'Full payment'))
        + `<div id="dep" hidden>${money('Deposit amount', 'deposit')}</div><div id="into" hidden>${pick('Paid into', 'accountId', acctOpts('', 'cash'))}</div>` : ''}</div>
    <label>Note on the ${type}<textarea name="notes" rows="${quote ? Math.min(22, Math.max(2, (from?.notes || standardNote(service)).split('\n').length + 1)) : 2}">${esc(from?.notes)}</textarea></label>
    ${quote && standardNote(service) ? '<p class="small mute"><span id="note-help"></span> <button type="button" class="link" id="note-reset">Use the standard note again</button></p>' : ''}
    ${quote || service ? '' : historicalBox(d?.historical, 'sale')}<p class="err" role="alert"></p>
    <div class="row"><button class="primary">Save ${type}</button><a class="btn x" href="${from ? '#/doc/' + esc(from.id) : home}">Cancel</a></div></form>`;
}
function wireLines(form, make, recalc) {
  const box = $('.lines', form);
  $('[data-add]', form).onclick = () => { box.insertAdjacentHTML('beforeend', make()); $('.line:last-child select', box).focus(); recalc(); };
  box.addEventListener('click', e => { if (e.target.closest('[data-remove]') && $$('.line', box).length > 1) { e.target.closest('.line').remove(); recalc(); } });
  form.addEventListener('input', recalc);
}
const val = (row, name) => $(`[name=${name}]`, row).value.trim();
function wireSale(type, d, q, service) {
  const form = $('form', main);
  if (!form) return;
  wirePeople(form.elements.customerId, 'customer');
  if (type !== 'quotation' && !service) wireHistorical(form, !d);
  const f = n => form.elements[n], note = type === 'quotation' ? standardNote(service) : '';
  let auto = null;
  if (note) {
    f('notes').addEventListener('input', () => { auto = false; });
    $('#note-reset').onclick = () => { auto = true; recalc(); };
  }
  const recalc = () => {
    let t = 0;
    for (const r of $$('.line', form)) {
      const a = Math.round((Number(val(r, 'qty')) || 0) * quiet(val(r, 'rate')));
      $('output', r).textContent = num(a); if (!$('[name=optional]', r)?.checked) t += a;
    }
    t += quiet(f('shipping')?.value) - quiet(f('discount').value);
    $('#total').textContent = ush(t);
    if (!note) return;
    // The amounts follow the total until someone changes the note by hand.
    const next = C.fillNote(note, Math.max(0, t));
    if (auto === null) auto = !d || (service && !d.notes) || f('notes').value === next;
    if (auto) f('notes').value = next;
    $('#note-reset').hidden = auto;
    $('#note-help').textContent = auto ? (next === note ? 'You can change this note.' : 'You can change this note. Its amounts follow the total until you do.') : 'You changed this note, so check that its amounts match the total.';
  };
  form.addEventListener('change', e => {
    if (e.target.name !== 'product') return;
    const p = S.products.find(x => x.id === e.target.value), rate = $('[name=rate]', e.target.closest('.line'));
    if (p?.rate && !rate.value) rate.value = p.rate;
    // The item's usual description, unless someone has typed their own.
    const text = $('[name=description]', e.target.closest('.line'));
    if (!text.value.trim() || S.products.some(x => x.description === text.value.trim())) text.value = p?.description || '';
    recalc();
  });
  wireLines(form, () => saleLine({}, service, type === 'quotation'), recalc); recalc();
  f('payNow')?.addEventListener('change', () => {
    $('#dep').hidden = f('payNow').value !== 'deposit'; $('#into').hidden = f('payNow').value === 'none';
  });
  onForm(form, async fd => {
    const items = $$('.line', form).map(r => {
      const sel = $('[name=product]', r), p = S.products.find(x => x.id === sel.value);
      return { service: sel.value === 'keep' ? sel.dataset.service : p?.name, accountId: sel.value === 'keep' ? sel.dataset.account : p?.accountId,
        description: val(r, 'description'), qty: Number(val(r, 'qty')), rate: readMoney(val(r, 'rate'), 'Price'), ...($('[name=optional]', r)?.checked && { optional: true }) };
    });
    const doc = { ...d, type, ...(service && { line: 'service' }), customerId: fd.get('customerId'), date: fd.get('date'), shipDate: fd.get('shipDate') || '', due: fd.get('due') || '', items,
      discount: readMoney(fd.get('discount'), 'Discount'), shipping: readMoney(fd.get('shipping'), 'Delivery'), notes: fd.get('notes').trim(),
      historical: !!fd.get('historical'), payments: d?.payments || [] };
    if (type === 'quotation') {
      const out = await commit(s => { C.mustMatch(s.quotes.find(x => x.id === d?.id), d); return C.saveQuote(s, doc); });
      toast(`Saved quotation ${C.saleNumber(out)}`); return go('#/doc/' + out.id);
    }
    if (q) doc.quoteId = q.id;
    if (type === 'receipt') doc.payments = [{ accountId: fd.get('accountId').replace(UNKNOWN, '') }];
    else if (!d) {
      const now = fd.get('payNow'), dep = now === 'deposit' ? readMoney(fd.get('deposit'), 'Deposit') : now === 'full' ? C.saleTotal(doc) : 0;
      if (now === 'deposit' && !dep) throw new Error('Enter the deposit amount.');
      if (dep) doc.payments = [{ id: C.uid(), date: doc.date, accountId: fd.get('accountId'), amount: dep, note: now === 'full' ? 'Payment' : 'Deposit' }];
    }
    const out = await commit(s => { C.mustMatch(s.sales.find(x => x.id === d?.id), d); if (q) C.mustMatch(s.quotes.find(x => x.id === q.id), q); return C.saveSale(s, doc); });
    toast(`Saved ${type} ${C.saleNumber(out)}`); go('#/doc/' + out.id);
  });
}

const missing = () => head('Not found') + '<p>This record does not exist, or it was voided. <a href="#/">Go home</a></p>';
// Phones only allow sharing straight after a tap, so the PDF is made while the page is open.
let ready = {};
function preparePdf(d) {
  const customer = contact(d.customerId) || {}, methods = [...new Set(d.payments.map(p => acct(p.accountId)?.name).filter(Boolean))].join(', ');
  const key = C.canon([d, customer, methods, S.business]);
  if (ready.key !== key) {
    const mine = ready = { key, file: null };
    mine.work = salePdf(d, { business: S.business, customer, methods }).then(f => (mine.file = f));
    mine.work.catch(() => { if (ready === mine) ready = {}; });
  }
  return ready;
}
// Work that is not baking, such as setting up this app for another bakery.
function services() {
  const sold = S.sales.filter(C.isService).sort((a, b) => b.number - a.number), quoted = S.quotes.filter(C.isService).sort((a, b) => b.number - a.number);
  return salesHead('services', `<a class="btn primary" href="#/sale/service-quotation">New quotation</a><a class="btn" href="#/sale/service-invoice">New invoice</a><a class="btn" href="#/sale/service-receipt">New receipt</a>`) +
    `<p class="mute">Services have their own numbers and their own income account, apart from your baking. Change what you offer under <a href="#/settings">Settings</a>, Items you sell.</p>
    <h2>Quotations</h2>${quoted.length ? quoteTable(quoted) : '<p class="mute">No service quotations yet.</p>'}<h2>Invoices and receipts</h2>${sold.length ? salesTable(sold) : '<p class="mute">No service invoices or receipts yet.</p>'}`;
}
function docPage(id) {
  const d = saleDoc(id);
  if (!d) return missing();
  preparePdf(d);
  const c = contact(d.customerId) || {}, b = S.business, inv = d.type === 'invoice', quote = d.type === 'quotation', bal = C.saleBalance(d), service = C.isService(d), extra = d.items.filter(l => l.optional);
  const row = l => `<tr><td>${esc(l.service)}</td><td>${esc(l.description)}</td><td class="n">${esc(l.qty)}</td><td class="n">${num(l.rate)}</td><td class="n">${num(C.lineAmount(l))}</td></tr>`;
  const who = `<b>${esc(c.name)}</b><div class="pre">${esc(c.address)}</div>`;
  const methods = [...new Set(d.payments.map(p => acct(p.accountId)?.name).filter(Boolean))].join(', ');
  const r = (k, v) => `<tr><td class="k">${k}</td><td class="n">${num(v)}</td></tr>`;
  const st = quote && C.quoteStatus(S, d, today()), made = quote && C.quoteInvoice(S, d), source = d.quoteId && S.quotes.find(x => x.id === d.quoteId);
  const title = quote ? 'Quotation' : inv ? 'Invoice' : 'Receipt';
  return `<div class="head noprint"><a href="#/${service ? 'services' : quote ? 'quotes' : 'sales'}">Back to ${service ? 'services' : quote ? 'quotations' : 'sales'}</a><div class="row">
      ${quote && !made && !d.declined ? `<a class="btn primary" href="#/sale/invoice/${esc(d.id)}">Accepted: make invoice</a>` : ''}
      ${!quote && !d.void && bal > 0 ? `<button class="primary" data-act="pay-sale" data-id="${esc(d.id)}">Record payment</button>` : ''}
      <button data-act="print">Print or save PDF</button><button data-act="whatsapp" data-id="${esc(d.id)}">WhatsApp PDF</button>
      ${quote ? (made ? '' : `<a class="btn" href="#/edit/${esc(d.id)}">Edit</a><button data-act="decline" data-id="${esc(d.id)}">${d.declined ? 'Reopen' : 'Mark declined'}</button>`) : d.void ? '' : `<a class="btn" href="#/edit/${esc(d.id)}">Edit</a><button class="danger" data-act="void-sale" data-id="${esc(d.id)}">Void</button>`}</div></div>
    ${d.historical ? `<p class="note noprint">Record only. ${bal > 0 ? 'What was paid before is already counted in the QuickBooks totals. The balance will count as income when it is paid.' : 'This sale is already counted in the QuickBooks totals.'}</p>` : ''}
    ${quote ? `<p class="note noprint"><b>${st}.</b> ${made ? `See <a href="#/doc/${esc(made.id)}">invoice ${esc(C.saleNumber(made))}</a>.` : 'This is an offer. It is not counted as income or as money owed.'}</p>` : ''}
    ${source ? `<p class="noprint">From <a href="#/doc/${esc(source.id)}">quotation ${esc(C.saleNumber(source))}</a></p>` : ''}
    <article class="doc"><div class="top"><div><b style="font-size:19px">${esc(b.name)}</b><div class="pre small">${esc([b.address, b.phone, b.email].filter(Boolean).join('\n'))}</div></div><img src="logo-round.png" alt="Bwizy Bites logo"></div>
    <h1>${title === 'Receipt' ? 'Sales receipt' : title}</h1>
    <div class="meta"><div><div class="k">${quote ? 'Quotation for' : 'Bill to'}</div>${who}</div><div>${quote || service ? '' : `<div class="k">Ship to</div>${who}`}</div>
      <dl><dt>${title} no.</dt><dd>${esc(C.saleNumber(d))}</dd><dt>Date</dt><dd>${day(d.date)}</dd>${d.shipDate ? `<dt>${quote ? 'Delivery date' : 'Ship date'}</dt><dd>${day(d.shipDate)}</dd>` : ''}${d.due ? `<dt>${quote ? 'Valid until' : 'Due date'}</dt><dd>${day(d.due)}</dd>` : ''}${methods ? `<dt>Payment method</dt><dd>${esc(methods)}</dd>` : ''}</dl></div>
    <table><thead><tr><th>Item</th><th>Description</th><th class="n">Qty</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>
      ${d.items.filter(l => !l.optional).map(row).join('')}</tbody></table>
    <table class="sum"><tbody>${d.discount || d.shipping ? r('Subtotal', C.subtotal(d)) : ''}${d.discount ? r('Discount', -d.discount) : ''}${d.shipping ? r('Delivery', d.shipping) : ''}
      ${quote ? '' : r('Total', C.saleTotal(d)) + (inv ? C.paymentList(d).map(p => r(p.label + (p.date ? `, ${day(p.date)}` : ''), p.amount)).join('') : r('Amount received', C.paid(d)))}
      <tr class="due"><td>${quote ? 'Total' : 'Balance due'}</td><td class="n">${ush(bal)}</td></tr></tbody></table>
    ${extra.length ? `<h3>Optional, not in the total above</h3><table><tbody>${extra.map(row).join('')}<tr><td colspan="4"><b>Total with the optional items</b></td><td class="n"><b>${num(C.saleTotal(d) + C.optionalTotal(d))}</b></td></tr></tbody></table>` : ''}
    ${d.void ? '<div class="stamp v">VOID</div>' : !quote && bal === 0 ? '<div class="stamp">PAID</div>' : ''}
    ${b.payDetails && C.needsPaying(d) ? `<h3>How to pay</h3><p class="pre">${esc(b.payDetails)}</p>` : ''}
    ${d.notes ? `<p class="pre">${esc(d.notes)}</p>` : ''}${b.footer ? `<p class="small mute pre">${esc(b.footer)}</p>` : ''}</article>
    ${inv && d.payments.length ? `<div class="noprint"><h2>Payments</h2>${paymentsTable('sales', d)}</div>` : ''}`;
}
const paymentsTable = (kind, d) => `<table><tbody>${(kind === 'sales' ? C.paymentList(d) : d.payments).map(p => `<tr><td>${day(p.date)}</td><td>${esc(p.label || p.note)}</td><td>${esc(acct(p.accountId)?.name)}</td><td class="n">${num(p.amount)}</td>
  <td class="n">${d.void || (d.historical && p.counted !== false) ? '' : `<button class="link" data-act="unpay" data-kind="${kind}" data-id="${esc(d.id)}" data-pay="${esc(p.id)}">Remove</button>`}</td></tr>`).join('')}</tbody></table>`;

const expenseTable = list => `<div class="scroll"><table><thead><tr><th>Date</th><th>Category</th><th class="opt">Supplier</th><th class="opt">Paid from</th><th class="n">Amount</th></tr></thead><tbody>
    ${list.map(e => `<tr class="${e.void ? 'void' : ''}"><td><a href="#/expense/${esc(e.id)}">${day(e.date)}</a></td>
      <td>${esc([...new Set(e.lines.map(l => acct(l.accountId)?.name || l.description))].join(', '))}${e.historical ? '<div class="small mute">Record only</div>' : ''}</td><td class="opt">${esc(contact(e.supplierId)?.name)}</td>
      <td class="opt">${C.expenseBalance(e) > 0 ? `<span class="tag Unpaid">Owed ${num(C.expenseBalance(e))}</span>` : esc([...new Set(e.payments.map(p => acct(p.accountId)?.name))].join(', '))}</td><td class="n">${num(C.expenseTotal(e))}</td></tr>`).join('')}</tbody></table></div>`;
function expenses() {
  const list = [...S.expenses].sort((a, b) => b.date.localeCompare(a.date));
  return head('Expenses', `<a class="btn primary" href="#/expense">New expense</a><button data-act="budget">Spending and budget</button>`) + (list.length ? search + expenseTable(list)
    : emptyBox('Record what you spend. Ingredients and packaging count as cost of sales. Electricity and similar costs count as expenses.', '#/expense', 'New expense'));
}
const expenseLine = (l = {}) => `<div class="line e">${pick('Category', 'accountId', `<option value="">Choose</option><optgroup label="Cost of sales">${acctOptsIf(l.accountId, 'cogs')}</optgroup><optgroup label="Expenses">${acctOptsIf(l.accountId, 'expense')}</optgroup>`)}
  ${field('What you bought', 'description', l.description, 'list="bought" placeholder="For example flour" autocomplete="off"')}${money('Amount', 'amount', l.amount)}<button type="button" class="x" data-remove aria-label="Remove line">×</button></div>`;
const acctOptsIf = (sel, type) => acctOpts(acct(sel)?.type === type ? sel : '', type);
function expenseForm(id) {
  const e = id ? S.expenses.find(x => x.id === id) : null;
  if (id && !e) return missing();
  const single = !e || (e.payments.length === 1 && C.expenseBalance({ ...e, void: false }) === 0);
  if (!e?.void) queueMicrotask(() => wireExpense(e, single));
  const owing = e ? C.expenseBalance(e) : 0;
  return head(e ? 'Expense' : 'New expense', e && !e.void ? `${owing > 0 ? `<button class="primary" data-act="pay-expense" data-id="${esc(e.id)}">Pay supplier</button>` : ''}<button class="danger" data-act="void-expense" data-id="${esc(e.id)}">Void</button>` : '') +
    (e?.void ? '<p class="note">This expense is void and is not counted.</p>' : '') +
    `<form autocomplete="off"><fieldset ${e?.void ? 'disabled' : ''} style="border:0;padding:0;margin:0"><div class="grid">${field('Date', 'date', e?.date || today(), 'type="date" required')}
    ${pick('Supplier', 'supplierId', `<option value="">None</option>${opts(people('supplier', e?.supplierId), e?.supplierId)}<option value="+">+ New supplier</option>`)}
    ${single ? pick('Paid from', 'payFrom', unknownOpt(e) + acctOpts(e?.payments[0].accountId, 'cash') + '<option value="">Not paid yet</option>') : ''}
    ${field("Supplier's receipt no.", 'ref', e?.ref)}</div>
    <div class="lines">${(e?.lines || [{}]).map(expenseLine).join('')}</div><datalist id="bought">${[...new Set(S.expenses.filter(x => !x.historical).flatMap(x => x.lines.map(l => l.description)).filter(Boolean))].sort().map(n => `<option value="${esc(n)}">`).join('')}</datalist><button type="button" data-add>Add line</button>
    <div class="sums"><div class="total"><span>Total</span><span id="total"></span></div></div>
    ${historicalBox(e?.historical, 'expense')}<p class="err" role="alert"></p>
    <div class="row"><button class="primary">Save expense</button><a class="btn x" href="#/expenses">Cancel</a></div></fieldset></form>
    ${e && !single && e.payments.length ? `<h2>Payments</h2>${paymentsTable('expenses', e)}` : ''}`;
}
function wireExpense(e, single) {
  const form = $('form', main);
  if (!form) return;
  wirePeople(form.elements.supplierId, 'supplier'); wireHistorical(form, !e);
  const recalc = () => { $('#total').textContent = ush(C.sum($$('.line', form), r => quiet(val(r, 'amount')))); };
  wireLines(form, expenseLine, recalc); recalc();
  onForm(form, async fd => {
    const lines = $$('.line', form).map(r => ({ accountId: val(r, 'accountId'), description: val(r, 'description'), amount: readMoney(val(r, 'amount')) }));
    const doc = { ...e, date: fd.get('date'), supplierId: fd.get('supplierId'), ref: fd.get('ref').trim(), lines, historical: !!fd.get('historical'), payments: e?.payments || [] };
    if (single) doc.payments = fd.get('payFrom') ? [{ id: C.uid(), date: doc.date, accountId: fd.get('payFrom').replace(UNKNOWN, ''), amount: C.sum(lines, l => l.amount), note: 'Payment' }] : [];
    await commit(s => { C.mustMatch(s.expenses.find(x => x.id === e?.id), e); return C.saveExpense(s, doc); });
    toast('Expense saved'); go('#/expenses');
  });
}

function moneyPage(id) {
  const cash = S.accounts.filter(a => a.type === 'cash'), a = cash.find(x => x.id === id) || cash[0];
  const rows = C.register(S, a.id).reverse();
  const href = e => (e.kind === 'sales' ? '#/doc/' + e.id : '#/expense/' + e.id);
  return head('Money', `<button class="primary" data-act="transfer">Move money</button><button data-act="opening">Set opening balance</button>`) + cashTiles(C.balances(S)) +
    `<h2>${esc(a.name)}</h2>` + (rows.length ? `<div class="scroll"><table><thead><tr><th>Date</th><th>Details</th><th class="n">In / out</th><th class="n">Balance</th></tr></thead><tbody>
    ${rows.map(e => `<tr><td>${day(e.date)}</td><td>${e.kind === 'transfers' ? `<button class="link" data-act="transfer" data-id="${esc(e.id)}">${esc(e.memo)}</button>` : `<a href="${esc(href(e))}">${esc(e.memo)}</a>`}</td>
      <td class="n ${e.amount < 0 ? 'neg' : ''}">${num(e.amount)}</td><td class="n">${num(e.balance)}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="mute">Nothing recorded yet. Start with "Set opening balance" to enter what is in this account now.</p>');
}
function transferDialog(id, opening) {
  const t = S.transfers.find(x => x.id === id) || { date: today(), from: opening ? 'opening' : 'momo', to: 'cash' };
  const list = sel => acctOpts(sel, 'cash', 'equity');
  modal(id ? 'Edit money movement' : opening ? 'Set opening balance' : 'Move money',
    `<p class="small mute">${opening ? 'Enter what was in the account when you started using this app.' : "Use Owner's capital for money you put in, and Owner's drawings for money you take out."}</p>
    <div class="grid">${field('Date', 'date', t.date, 'type="date" required')}${opening ? '' : pick('From', 'from', list(t.from))}${pick(opening ? 'Account' : 'To', 'to', opening ? acctOpts(t.to, 'cash') : list(t.to))}
    ${money('Amount', 'amount', t.amount)}${opening ? '' : money('Mobile money fee', 'fee', t.fee)}</div>${field('Note', 'note', t.note)}
    ${id ? '<label class="check"><input type="checkbox" name="remove"><span>Delete this movement</span></label>' : ''}`, 'Save', async f => {
      if (f.get('remove')) await commit(s => { s.transfers = s.transfers.filter(x => x.id !== id); });
      else await commit(s => { if (id) C.mustMatch(s.transfers.find(x => x.id === id), t); C.saveTransfer(s, { id, date: f.get('date'), from: opening ? 'opening' : f.get('from'), to: f.get('to'), amount: readMoney(f.get('amount')), fee: readMoney(f.get('fee'), 'Fee'), note: f.get('note').trim() }); });
      saved('Money updated');
    });
}

function peoplePage() {
  const owe = {}, gone = S.contacts.filter(c => c.archived).sort((a, b) => a.name.localeCompare(b.name));
  for (const d of S.sales) owe[d.customerId] = (owe[d.customerId] || 0) + C.saleBalance(d);
  for (const e of S.expenses) if (e.supplierId) owe[e.supplierId] = (owe[e.supplierId] || 0) + C.expenseBalance(e);
  const table = (kind, col) => {
    const list = people(kind);
    return list.length ? `<table><thead><tr><th>Name</th><th>Phone</th><th class="opt">Address</th><th class="n">${col}</th></tr></thead><tbody>${list.map(c =>
      `<tr><td><a href="#/person/${esc(c.id)}">${esc(c.name)}</a>${c.birthday ? `<div class="small mute">Birthday ${dayMonth(c.birthday)}</div>` : ''}${c.anniversary ? `<div class="small mute">Anniversary ${dayMonth(c.anniversary)}</div>` : ''}</td><td>${esc(c.phone)}</td><td class="opt">${esc(c.address)}</td><td class="n">${num(owe[c.id] || 0)}</td></tr>`).join('')}</tbody></table>`
      : `<p class="mute">No ${kind}s yet.</p>`;
  };
  return head('People', `<button class="primary" data-act="contact" data-kind="customer">New customer</button><button data-act="contact" data-kind="supplier">New supplier</button>`) +
    `${S.contacts.length ? search : ''}<h2>Customers</h2>${table('customer', 'Owes you')}<h2>Suppliers</h2>${table('supplier', 'You owe')}${gone.length ? `<h2>Deleted</h2><p class="mute">These people have past records, so their names are kept here.</p><table><tbody>${gone.map(c => `<tr><td><a href="#/person/${esc(c.id)}">${esc(c.name)}</a></td><td class="n"><button class="link" data-act="restore-person" data-id="${esc(c.id)}">Restore</button></td></tr>`).join('')}</tbody></table>` : ''}`;
}

function personPage(id) {
  const c = contact(id);
  if (!c) return missing();
  const sold = S.sales.filter(d => d.customerId === id).sort((a, b) => b.date.localeCompare(a.date) || b.number - a.number), live = sold.filter(d => !d.void);
  const bought = S.expenses.filter(e => e.supplierId === id).sort((a, b) => b.date.localeCompare(a.date)), quoted = S.quotes.filter(q => q.customerId === id);
  const tile = (k, v) => `<div>${k}<b>${v}</b></div>`;
  return head(c.name, `<button data-act="contact" data-kind="${esc(c.kind)}" data-id="${esc(c.id)}">Edit details</button>${c.archived ? `<button data-act="restore-person" data-id="${esc(c.id)}">Restore</button>` : `<button class="danger" data-act="delete-person" data-id="${esc(c.id)}">Delete</button>`}`) +
    (c.archived ? '<p class="note">Deleted. This person no longer shows in your lists or birthday reminders. Their past records are kept.</p>' : '') +
    `<p>${[c.phone, c.email, c.address?.replace(/\n/g, ', '), c.birthday && `Birthday ${dayMonth(c.birthday)}`, c.anniversary && `Anniversary ${dayMonth(c.anniversary)}`].filter(Boolean).map(esc).join('<br>') || '<span class="mute">No contact details yet.</span>'}</p>` +
    (sold.length || c.kind === 'customer' ? `<div class="cash">${tile('Paid you', '<small>Ush</small> ' + num(C.sum(live, C.paid)))}${tile('Owes you', '<small>Ush</small> ' + num(C.sum(live, C.saleBalance)))}${tile('Sales', live.length)}${live.length ? tile('Last sale', day(live[0].date)) : ''}</div>
      <h2>Sales</h2>${sold.length ? salesTable(sold) : '<p class="mute">No sales yet.</p>'}` : '') +
    (quoted.length ? `<h2>Quotations</h2>${quoteTable(quoted)}` : '') +
    (bought.length || c.kind === 'supplier' ? `<h2>Bought from them</h2>${bought.length ? `<p>${ush(C.sum(bought.filter(e => !e.void), C.paid))} in ${bought.filter(e => !e.void).length} purchases</p>${expenseTable(bought)}` : '<p class="mute">Nothing recorded yet.</p>'}` : '');
}

// ---------- Reports ----------
const R = { kind: 'pl', basis: 'cash', cols: 'total', from: today().slice(0, 4) + '-01-01', to: today().slice(0, 4) + '-12-31' };
const KINDS = { pl: 'Profit and loss', budget: 'Spending and budget', sales: 'Sales by customer', expenses: 'Spending by supplier', bs: 'Balance sheet' };
// Whole months only, because the current month is not finished.
function lastMonths(n) {
  const end = C.addDays(today().slice(0, 8) + '01', -1), k = +end.slice(0, 4) * 12 + +end.slice(5, 7) - n;
  return [`Last ${n} months`, `${Math.floor(k / 12)}-${two(k % 12 + 1)}-01`, end];
}
const showBudget = () => { R.kind = 'budget'; R.cols = 'total'; [, R.from, R.to] = lastMonths(6); };
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const colLabel = l => (l.length === 7 ? `${MONTH[+l.slice(5) - 1]} ${l.slice(0, 4)}` : l);
function presets() {
  const t = today(), y = +t.slice(0, 4), first = C.firstDate(S) || t, start = Math.min(+first.slice(0, 4), y);
  const lastMonth = C.addDays(t.slice(0, 8) + '01', -1).slice(0, 7), year = n => [String(n), `${n}-01-01`, `${n}-12-31`];
  return [['This month', t.slice(0, 8) + '01', C.monthEnd(t.slice(0, 7))], ['Last month', lastMonth + '-01', C.monthEnd(lastMonth)], lastMonths(6), lastMonths(12),
    ...Array.from({ length: Math.min(y - start + 1, 12) }, (_, i) => year(y - i)), ['All dates', first.slice(0, 8) + '01', `${y}-12-31`]];
}
// Rows are [style, name, values], with one value for each column.
function reportRows() {
  const sec = (title, x, total) => [['sec', title, []], ...x.rows.map(r => ['', r.name, r.amounts || [r.amount]]), ['tot', total, [x.total].flat()]];
  if (R.kind === 'pl') {
    const all = C.profitAndLoss(S, R.from, R.to, R.basis);
    const by = R.cols === 'total' ? { cols: [], parts: [] } : C.profitAndLossBy(S, R.from, R.to, R.cols, R.basis);
    const parts = [...by.parts, all], line = f => parts.map(f);
    const join = key => ({ total: line(p => p[key].total),
      rows: S.accounts.filter(a => parts.some(p => p[key].rows.some(r => r.id === a.id)))
        .map(a => ({ name: a.name, amounts: line(p => p[key].rows.find(r => r.id === a.id)?.amount || 0) })) });
    return { columns: by.cols.length ? [...by.cols.map(c => colLabel(c.label)), 'Total'] : [], excluded: all.excluded,
      rows: [...sec('Income', join('income'), 'Total income'), ...sec('Cost of sales', join('cogs'), 'Total cost of sales'), ['tot', 'Gross profit', line(p => p.gross)],
        ...(join('services').rows.length ? sec('Service income', join('services'), 'Total service income') : []),
        ...sec('Expenses', join('expenses'), 'Total expenses'), ['net', 'Net profit', line(p => p.net)]] };
  }
  if (R.kind === 'budget') {
    const x = C.spending(S, R.from, R.to, today(), R.expect), by = R.cols === 'total' ? null : C.profitAndLossBy(S, R.from, R.to, R.cols, 'accrual');
    const cells = (row, key) => by ? [...by.parts.map(p => p[key].rows.find(y => y.id === row.id)?.amount || 0), row.amount] : [row.budget, row.average, row.highest, row.per, row.amount];
    const total = rows => rows.reduce((t, r) => t.map((v, i) => v + r[2][i]), cells({}, 'cogs').map(() => 0)).map((v, i) => (!by && i === 2 ? '' : v));
    const part = (title, key, label) => { const rows = x[key].map(y => ['', y.name, cells(y, key), '#/spend/' + y.id]); return [rows, rows.length ? [['sec', title, []], ...rows, ['tot', label, total(rows)]] : []]; };
    const [a, cogs] = part('Cost of sales', 'cogs', 'Total cost of sales'), [b, other] = part('Expenses', 'expenses', 'Total expenses');
    return { columns: by ? [...by.cols.map(c => colLabel(c.label)), 'Total'] : ['Budget for a month', 'Average a month', 'Highest month', 'Per 100,000 sold', 'Total spent'], excluded: x.excluded,
      rows: [...cogs, ...other, ['net', 'Total spending', total([...a, ...b])]], plan: x };
  }
  if (R.kind === 'sales' || R.kind === 'expenses') {
    const list = C.byContact(S, R.kind, R.from, R.to);
    return { columns: [R.kind === 'sales' ? 'Sales' : 'Purchases', R.kind === 'sales' ? 'Received' : 'Paid'], excluded: [], rows: [...list.map(x => ['', x.name, [x.count, x.amount], '#/person/' + x.id]), ['net', 'Total', [C.sum(list, x => x.count), C.sum(list, x => x.amount)]]] };
  }
  const b = C.balanceSheet(S, R.to), x = (rows, total) => ({ rows, total });
  return { columns: [], excluded: [], rows: [...sec('What the business has', x(b.assets, b.totalAssets), 'Total assets'), ...sec('What it owes', x(b.liabilities, b.totalLiabilities), 'Total liabilities'),
    ...sec("Owner's share", x(b.equity, b.totalEquity), 'Total equity'), ['net', 'Liabilities plus equity', [b.totalLiabilities + b.totalEquity]]] };
}
const budgetHelp = x => `<p>Sales in this period were ${ush(x.sales)}, about ${ush(Math.round(x.sales / (x.months.length || 1)))} a month over ${x.months.length} month${x.months.length === 1 ? '' : 's'}.
  <span class="noprint">Cost of sales grows when you sell more, so its budget follows the sales you expect. Other expenses use their monthly average. Some come only now and then, so keep what you do not spend in quiet months for the big ones. Budgets are rounded up to the next 1,000. Click a name to see its months, items and suppliers.</span></p>`;
function spendPage(id) {
  const a = acct(id);
  if (!a || !['cogs', 'expense'].includes(a.type)) return missing();
  if (!C.isDate(R.from) || !C.isDate(R.to) || R.from > R.to) showBudget();
  R.kind = 'budget';
  const x = C.spending(S, R.from, R.to, today(), R.expect), row = [...x.cogs, ...x.expenses].find(r => r.id === id), p = C.purchases(S, id, R.from, R.to);
  const table = (col, list) => `<table><thead><tr><th>${col}</th><th class="n">Times</th><th class="n opt">Average each time</th><th class="opt">Last bought</th><th class="n">Total</th></tr></thead><tbody>${list.map(y => `<tr><td>${esc(y.name)}</td><td class="n">${y.count}</td><td class="n opt">${num(Math.round(y.amount / y.count))}</td><td class="opt">${day(y.last)}</td><td class="n">${num(y.amount)}</td></tr>`).join('')}</tbody></table>`;
  const tile = (k, v) => `<div>${k}<b><small>Ush</small> ${num(v)}</b></div>`, listed = C.sum(p.list, y => y.amount), named = p.items.some(y => y.name !== 'No item name');
  return `<div class="noprint"><a href="#/reports">Back to spending and budget</a></div>` + head(a.name) + `<p class="mute">${day(R.from)} to ${day(R.to)}${row && a.type === 'cogs' ? `. The budget is for sales of ${ush(x.expected)} a month` : ''}.</p>` +
    (row ? `<div class="cash">${tile('Budget for a month', row.budget)}${tile('Average a month', row.average)}${tile('Highest month', row.highest)}${tile('Total spent', row.amount)}</div>
      <h2>Month by month</h2><table class="bars"><tbody>${x.months.map((m, i) => `<tr><td>${colLabel(m.label)}</td><td><span style="width:${row.highest ? Math.max(0, row.each[i]) / row.highest * 100 : 0}%"></span></td><td class="n">${row.each[i] ? num(row.each[i]) : '-'}</td></tr>`).join('')}</tbody></table>` : '<p>Nothing was spent on this in these dates.</p>') +
    (row && listed !== row.amount ? `<p class="note" style="margin-top:16px">The purchases below add up to ${ush(listed)}, not ${ush(row.amount)}. The QuickBooks file does not split its mixed purchases into categories, so those cannot be listed here. The monthly amounts above are complete.</p>` : '') +
    `<h2>Items</h2>${named ? table('Item', p.items) : '<p class="mute">No item names yet. When you record an expense, type what you bought, for example flour, and use one line for each item. Each item then shows here with its own total.</p>'}` +
    (p.list.length ? `<h2>Suppliers</h2>${table('Supplier', p.suppliers)}<h2>Purchases</h2><table><thead><tr><th>Date</th><th>Item</th><th class="opt">Supplier</th><th class="n">Amount</th></tr></thead><tbody>${p.list.map(y => `<tr><td><a href="#/expense/${esc(y.id)}">${day(y.date)}</a></td><td>${esc(y.item)}</td><td class="opt">${esc(y.supplier)}</td><td class="n">${num(y.amount)}</td></tr>`).join('')}</tbody></table>` : '');
}
function reports() {
  const pl = R.kind === 'pl', ranged = R.kind !== 'bs', valid = C.isDate(R.to) && (!ranged || (C.isDate(R.from) && R.from <= R.to && +R.to.slice(0, 4) - +R.from.slice(0, 4) < 20));
  const { rows, excluded, columns, plan } = valid ? reportRows() : { rows: [], excluded: [], columns: [] }, budget = R.kind === 'budget', table = columns.length > 0, wide = (pl || budget) && table;
  const title = KINDS[R.kind].toLowerCase();
  return head('Reports', `<button data-act="print">Print or save PDF</button><button data-act="report-csv">Download CSV</button>`) +
    `<div class="noprint"><div class="grid">${pick('Report', 'r-kind', Object.entries(KINDS).map(([k, n]) => opt(k, n, R.kind)).join(''))}
      ${pl || budget ? pick('Show', 'r-cols', opt('total', budget ? 'Averages and budget' : 'One total', R.cols) + opt('month', 'Month by month', R.cols) + opt('year', 'Year by year', R.cols)) : ''}${budget && R.cols === 'total' ? money('Expected monthly sales', 'r-expect', plan ? num(plan.expected) : '') : ''}
        ${pl ? pick('Counting', 'r-basis', opt('cash', 'Cash basis, when money moves', R.basis) + opt('accrual', 'Accrual, when invoiced or billed', R.basis)) : ''}${ranged ? field('From', 'r-from', R.from, 'type="date"') : ''}
      ${field(ranged ? 'To' : 'As of', 'r-to', R.to, 'type="date"')}</div>
      ${ranged ? `<div class="row" style="margin-bottom:18px">${presets().map(([n, f, t]) => `<button data-act="preset" data-from="${f}" data-to="${t}" ${f === R.from && t === R.to ? 'aria-pressed="true"' : ''}>${n}</button>`).join('')}</div>` : ''}</div>
    ${excluded.map(e => `<p class="note">The QuickBooks figures for ${day(e.from)} to ${day(e.to)} are one block, so they cannot be split and are left out here. Choose dates that include all of it.</p>`).join('')}
    ${valid ? `<div class="report${wide ? ' wide' : ''}"><h2>${esc(S.business.name)}: ${title}</h2><p class="mute">${ranged ? `${day(R.from)} to ${day(R.to)}${pl ? `, ${R.basis} basis` : budget ? ', counted when bought' : ', money that moved in this period'}` : `As of ${day(R.to)}`}. Amounts in Ush.</p>
    ${plan && R.cols === 'total' ? budgetHelp(plan) : ''}<div class="scroll" tabindex="0" role="region" aria-label="Report"><table>${table ? `<thead><tr><th></th>${columns.map(c => `<th class="n">${c}</th>`).join('')}</tr></thead>` : ''}<tbody>${rows.map(([c, n, vs, id]) =>
      `<tr class="${c}"><td>${id ? `<a href="${esc(id)}">${esc(n)}</a>` : esc(n)}</td>${vs.length ? vs.map(v => `<td class="n${v < 0 ? ' neg' : ''}">${v === '' ? '' : wide && !v ? '-' : num(v)}</td>`).join('') : `<td colspan="${columns.length || 1}"></td>`}</tr>`).join('')}</tbody></table></div></div>`
      : '<p class="err">Choose a From date that is before the To date, and no more than 20 years.</p>'}`;
}

// ---------- Settings ----------
function settings() {
  const b = S.business, shownNumber = S.nextNumber;
  queueMicrotask(() => {
    const f = $('#business'); if (!f) return;
    onForm(f, async fd => {
      const n = Number(fd.get('nextNumber'));
      if (!Number.isSafeInteger(n) || n < 1) throw new Error('The next number must be a whole number.');
      const days = Number(fd.get('remindDays'));
      if (!Number.isInteger(days) || days < 1 || days > 60) throw new Error('Choose between 1 and 60 days ahead.');
      await commit(s => { s.business.remindDays = days; for (const k of ['name', 'address', 'phone', 'email', 'footer', 'payDetails']) s.business[k] = fd.get(k).trim(); if (n !== shownNumber) s.nextNumber = n; });
      saved('Settings saved');
    });
    onForm($('#notes'), async fd => {
      await commit(s => { for (const k of ['quoteNote', 'serviceNote']) s.business[k] = fd.get(k).trim(); });
      saved('Notes saved');
    });
    $('#restore').onchange = e => readFile(e.target, restore);
    $('#qb').onchange = e => readFile(e.target, qbPreview);
    showPeople();
  });
  return head('Settings', '<button data-act="leave">Sign out</button>') + `<h2>Who can open the books</h2><div id="access"><p class="mute">Loading</p></div>` + `<h2>Backup</h2><p>Your books are in the online database and show on every device you sign in on. The free database keeps no older copies, so download a backup every month in case something is changed by mistake.</p>
    <div class="row"><button class="primary" data-act="backup">Download backup</button><label class="btn" for="restore">Restore backup</label><input type="file" id="restore" accept=".json" hidden></div>
    <h2>Import from QuickBooks</h2><p>Export Profit and Loss, or Profit and Loss by Month, as CSV. By month gives you monthly reports. You will see a check of the totals before anything is saved.</p>
    <div class="row"><label class="btn" for="qb">Choose CSV file</label><input type="file" id="qb" accept=".csv" hidden></div>
    ${S.imports.length ? `<table><tbody><tr><td>QuickBooks figures, ${day(S.imports.map(m => m.from).sort()[0])} to ${day(S.imports.map(m => m.to).sort().at(-1))}${S.imports.length > 1 ? ` (${S.imports.length} periods)` : ''}</td><td class="n"><button class="link" data-act="remove-import">Remove</button></td></tr></tbody></table>` : ''}
    <h2>Business details and numbering</h2><form id="business" autocomplete="off"><div class="grid">${field('Business name', 'name', b.name)}${field('Phone', 'phone', b.phone)}${field('Email', 'email', b.email)}${field('Next invoice or receipt number', 'nextNumber', S.nextNumber, 'inputmode="numeric"')}${field('Remind me of celebrations, days ahead', 'remindDays', ahead(), 'inputmode="numeric"')}</div>
    <div class="grid"><label>Address<textarea name="address" rows="3">${esc(b.address)}</textarea></label><label>Footer on invoices and receipts<textarea name="footer" rows="3">${esc(b.footer)}</textarea></label><label>How to pay, shown on unpaid invoices<textarea name="payDetails" rows="3">${esc(b.payDetails)}</textarea></label></div>
    <p class="err" role="alert"></p><button class="primary">Save details</button></form>
    <h2>Standard notes on quotations</h2><form id="notes" autocomplete="off"><p>Each new quotation starts with this note, and you can change it there. Write {total} for the total, and {20%} for a share of it.</p>
    <div class="grid"><label>Bakery quotations<textarea name="quoteNote" rows="8">${esc(b.quoteNote)}</textarea></label><label>Service quotations<textarea name="serviceNote" rows="8">${esc(b.serviceNote)}</textarea></label></div>
    <p class="err" role="alert"></p><button class="primary">Save notes</button></form>
    <h2>Items you sell</h2><table><tbody>${S.products.map(p => `<tr><td><button class="link" data-act="product" data-id="${esc(p.id)}">${esc(p.name)}</button>${p.archived ? ' (hidden)' : ''}</td><td>${esc(acct(p.accountId)?.name)}</td><td class="n">${p.rate ? num(p.rate) : ''}</td></tr>`).join('')}</tbody></table><p><button data-act="product">Add item</button></p>
    <h2>Accounts</h2><table><tbody>${Object.entries(C.TYPES).map(([t, label]) => S.accounts.filter(a => a.type === t).map(a => `<tr><td><button class="link" data-act="account" data-id="${esc(a.id)}">${esc(a.name)}</button>${a.archived ? ' (hidden)' : ''}</td><td>${label}</td></tr>`).join('')).join('')}</tbody></table><p><button data-act="account">Add account</button></p>`;
}
async function showPeople() {
  const box = $('#access');
  try {
    const p = await DB.people();
    box.innerHTML = `<table><tbody>${p.emails.map(e => `<tr><td>${esc(e)}${e === p.me ? ' (you)' : ''}</td><td>${e === p.owner ? 'Owner' : 'Can view and edit'}</td>
      <td class="n">${p.isOwner && e !== p.owner ? `<button class="link" data-act="remove-person" data-email="${esc(e)}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table>
      ${p.isOwner ? '<p><button data-act="add-person">Add person</button></p>' : '<p class="small mute">Only the owner can change this list.</p>'}`;
  } catch { box.innerHTML = '<p class="mute">Connect to the internet to see this list.</p>'; }
}
async function readFile(input, fn) {
  const file = input.files[0]; input.value = '';
  if (!file) return;
  try { fn(await file.text()); } catch (e) { toast(e instanceof SyntaxError ? 'This file is not a Bwizy Bites backup.' : e.message); }
}
function restore(text) {
  const data = C.checkBackup(JSON.parse(text));
  const has = S.sales.length + S.expenses.length + S.transfers.length + S.imports.length;
  modal('Restore this file?', `<p>The file has ${data.sales.length} sales, ${data.expenses.length} expenses and ${data.contacts.length} people.</p>${has ? '<p><b>It replaces all the books, on every device.</b> Download a backup first if you are not sure.</p>' : ''}`,
    'Restore', async () => { await commit(s => { Object.assign(s, data); }); saved('Books restored'); }, has ? 'danger' : 'primary');
}
function qbPreview(text) {
  const p = C.parseQuickBooksPL(text);
  const names = { income: 'Total income', cogs: 'Total cost of sales', gross: 'Gross profit', expense: 'Total expenses', net: 'Net earnings' };
  const bad = (p.months || []).filter(m => m.checks.some(c => !c.ok)).length;
  modal('Import QuickBooks totals', `${p.months ? `<p>${p.months.length} months, ${day(p.from)} to ${day(p.to)}. ${bad ? `<b class="neg">${bad} months do not add up.</b>` : 'Every month adds up.'}</p>`
    : `<div class="grid">${field('From', 'from', p.from, 'type="date" required')}${field('To', 'to', p.to, 'type="date" required')}</div>`}
    <table><thead><tr><th>Check</th><th class="n">In file</th><th class="n">Added up</th></tr></thead><tbody>${p.checks.map(c => `<tr><td>${names[c.key]}</td><td class="n">${num(c.stated)}</td><td class="n ${c.ok ? 'Paid' : 'neg'}">${num(c.got)}</td></tr>`).join('')}</tbody></table>
    <p class="small mute">${p.lines.length} accounts. This replaces any earlier QuickBooks import for overlapping dates.</p>`, 'Import', async f => {
      await commit(s => C.importQuickBooks(s, p.months ? p : { ...p, from: f.get('from'), to: f.get('to') })); saved('QuickBooks totals imported');
    });
}

// ---------- Actions ----------
const confirmVoid = (kind, id, label) => modal(`Void ${label}?`, '<p>It stays on the list for your records, but no longer counts in any balance or report. This cannot be undone.</p>', 'Void', async () => {
  await commit(s => { s[kind].find(x => x.id === id).void = true; }); saved('Voided');
}, 'danger');
function payDialog(kind, id) {
  const d = S[kind].find(x => x.id === id), sale = kind === 'sales', owing = sale ? C.saleBalance(d) : C.expenseBalance(d), before = C.paid(d);
  const part = !sale ? 'Part payment' : before ? 'Another installment' : 'Deposit (first installment)';
  modal(sale ? `Payment for invoice ${C.saleNumber(d)}` : 'Pay supplier', `<table><tbody><tr><td>Total</td><td class="n">${ush(owing + before)}</td></tr><tr><td>Paid so far</td><td class="n">${ush(before)}</td></tr><tr><td><b>Still owing</b></td><td class="n"><b>${ush(owing)}</b></td></tr></tbody></table>
    <div class="grid" style="margin-top:16px">${pick('This payment is', 'part', opt('', `${before ? 'Final' : 'Full'} payment, ${ush(owing)}`) + opt('1', part))}<div id="part" hidden>${money('Amount', 'amount')}</div></div>
    <div class="grid">${pick(sale ? 'Paid into' : 'Paid from', 'accountId', acctOpts('', 'cash'))}${field('Date', 'date', today(), 'type="date" required')}</div>`, 'Save payment', async f => {
    const amount = f.get('part') ? readMoney(f.get('amount')) : owing;
    if (!amount) throw new Error('Enter the amount.');
    if (amount > owing) throw new Error(`Only ${ush(owing)} is still owing.`);
    await commit(s => C.addPayment(s, kind, id, { amount, date: f.get('date'), accountId: f.get('accountId') }));
    saved(amount === owing ? 'Fully paid' : `Payment saved. Still owing ${ush(owing - amount)}`);
  });
  const sel = $('[name=part]', dialog);
  sel.onchange = () => { $('#part').hidden = !sel.value; if (sel.value) $('[name=amount]', dialog).focus(); };
}
function openChat(number, text) {
  let phone = (number || '').replace(/\D/g, '');
  if (/^0\d{9}$/.test(phone)) phone = '256' + phone.slice(1);
  open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}
const reminder = key => C.reminders(S, today(), ahead()).find(x => x.key === key);
const ACTIONS = {
  'remind-wa': d => { const r = describe(reminder(d.key)); openChat(r.contact.phone, r.text2); },
  hide: async d => {
    const x = reminder(d.key);
    if (x) await commit(s => C.hideReminder(s, x.key, x.until, today()));
    saved(describe(x).done ? 'Marked as done' : 'Hidden for three days');
  },
  print: () => print(),
  reload: () => location.reload(),
  backup: async () => {
    download(`BwizyBites-backup-${today()}.json`, JSON.stringify({ ...S, lastBackup: today() }, null, 1), 'application/json');
    await commit(s => { s.lastBackup = today(); }); render();
  },
  'sign-in': () => DB.signIn(),
  leave: () => modal('Sign out?', '<p>This also removes the copy of the books kept on this device. The online books stay safe.</p>', 'Sign out', () => DB.leave()),
  'add-person': () => modal('Add person', field('Google email address', 'email', '', 'type="email" required') + '<p class="small mute">They can see and change everything in the books.</p>', 'Add', async f => {
    const p = await DB.people();
    await DB.setPeople([...new Set([...p.emails, f.get('email').trim().toLowerCase()])]); saved('Person added');
  }),
  'remove-person': d => modal('Remove this person?', `<p>${esc(d.email)} will no longer be able to open the books.</p>`, 'Remove', async () => {
    const p = await DB.people();
    await DB.setPeople(p.emails.filter(e => e !== d.email)); saved('Person removed');
  }, 'danger'),
  'use-old': () => setUp(oldBooks()),
  'use-starter': async () => setUp(null),
  'save-old': () => { download('BwizyBites-old-books-from-this-device.json', JSON.stringify(oldBooks(), null, 1), 'application/json'); retireOld(); render(); },
  transfer: d => transferDialog(d.id), opening: () => transferDialog(null, true),
  celebration: celebrationDialog,
  contact: d => contactDialog(d.kind, d.id, () => saved('Saved')),
  'pay-sale': d => payDialog('sales', d.id), 'pay-expense': d => payDialog('expenses', d.id),
  decline: async d => {
    const q = await commit(s => { const x = s.quotes.find(y => y.id === d.id); if (C.quoteInvoice(s, x)) throw new Error('This quotation already has an invoice.'); x.declined = !x.declined; return x; });
    saved(q.declined ? 'Marked as declined' : 'Quotation reopened');
  },
  'delete-person': d => {
    const c = contact(d.id), kept = C.hasRecords(S, d.id);
    const owes = C.sum(S.sales.filter(x => x.customerId === d.id), C.saleBalance), owed = C.sum(S.expenses.filter(x => x.supplierId === d.id), C.expenseBalance);
    modal(`Delete ${c.name}?`, `<p>${kept ? 'They will no longer show in your lists or birthday reminders. Their past sales, quotations and purchases stay in your books, and you can restore them later.' : 'They have no sales, quotations or purchases. Their details will be removed for good.'}</p>
      ${owes ? `<p class="note">They still owe you ${ush(owes)}. That stays in your books.</p>` : ''}${owed ? `<p class="note">You still owe them ${ush(owed)}. That stays in your books.</p>` : ''}`, 'Delete', async () => {
      await commit(s => { C.mustMatch(s.contacts.find(x => x.id === d.id), c); C.deletePerson(s, d.id); });
      toast(`${c.name} deleted`); go('#/people');
    }, 'danger');
  },
  'restore-person': async d => { await commit(s => { delete s.contacts.find(x => x.id === d.id).archived; }); saved('Restored'); },
  'void-sale': d => confirmVoid('sales', d.id, 'number ' + C.saleNumber(S.sales.find(x => x.id === d.id))),
  'void-expense': d => confirmVoid('expenses', d.id, 'this expense'),
  unpay: d => modal('Remove this payment?', '<p>The amount will be owing again.</p>', 'Remove', async () => {
    await commit(s => { const x = s[d.kind].find(y => y.id === d.id); x.payments = x.payments.filter(p => p.id !== d.pay); }); saved('Payment removed');
  }, 'danger'),
  'remove-import': () => modal('Remove all QuickBooks figures?', '<p>They will no longer show in your reports. You can import the CSV again.</p>', 'Remove', async () => {
    await commit(s => { s.imports = []; }); saved('Import removed');
  }, 'danger'),
  whatsapp: async d => {
    const x = saleDoc(d.id), c = contact(x.customerId), bal = C.saleBalance(x), pdf = preparePdf(x);
    if (!pdf.file) toast('Making the PDF. This takes longer the first time.');
    const file = pdf.file || await pdf.work;
    const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    if (mobile && navigator.canShare?.({ files: [file] })) {
      // The file goes alone: WhatsApp on iPhone can drop the file when text is sent with it.
      return navigator.share({ files: [file] }).catch(e => {
        if (e.name === 'NotAllowedError') toast('The PDF is ready. Tap WhatsApp PDF again.');
        else if (e.name !== 'AbortError') throw e;
      });
    }
    // Computers: a web page cannot attach a file to a WhatsApp chat, so save it and open the chat.
    download(file.name, file, 'application/pdf');
    const text = `Hello ${c.name}, here is your ${x.type} ${C.saleNumber(x)} from ${S.business.name}. ${x.type === 'quotation' ? 'Total: ' + ush(C.saleTotal(x)) + (x.due ? '. Valid until ' + day(x.due) : '') + '.' : x.void ? 'It has been cancelled.' : bal ? 'Balance due: ' + ush(bal) + '.' : 'Paid in full. Thank you!'}`;
    modal('Send the PDF on WhatsApp', `<p><b>${esc(file.name)}</b> is saved in your downloads.</p><p>Open the chat, then drag the file into it, or use the attach button.</p>`, 'Open WhatsApp', () => {
      openChat(c.phone, text);
    });
  },
  budget: () => { showBudget(); go('#/reports'); },
  preset: d => { R.from = d.from; R.to = d.to; render(); },
  'report-csv': () => {
    const x = reportRows(), q = v => `"${String(v ?? '').replace(/^([=+\-@])(?!\d)/, "'$1").replace(/"/g, '""')}"`;
    download(`BwizyBites-${KINDS[R.kind].toLowerCase().replaceAll(' ', '-')}-${R.to}.csv`, '\uFEFF' + [...(x.columns.length ? [['', '', x.columns]] : []), ...x.rows].map(([, n, vs]) => [n, ...vs].map(q).join(',')).join('\r\n'), 'text/csv');
  },
  product: d => {
    const p = S.products.find(x => x.id === d.id) || {};
    modal(d.id ? 'Edit item' : 'Add item', `${field('Name', 'name', p.name, 'required')}<div class="grid" style="margin-top:14px">${pick('Income account', 'accountId', acctOpts(p.accountId, 'income', 'service'))}${money('Usual price', 'rate', p.rate)}</div>
      ${field('Usual description', 'description', p.description)}
      ${pick('New service quotations', 'onQuote', opt('', 'Do not add this item', p.onQuote) + opt('yes', 'Add this item', p.onQuote) + opt('optional', 'Add this item as optional', p.onQuote))}
      ${d.id ? `<label class="check"><input type="checkbox" name="archived" ${p.archived ? 'checked' : ''}><span>Hide from new sales</span></label>` : ''}`, 'Save', async f => {
        const item = { id: d.id || C.uid(), name: f.get('name').trim(), accountId: f.get('accountId'), rate: readMoney(f.get('rate'), 'Price'), archived: !!f.get('archived'),
          description: f.get('description').trim(), onQuote: acct(f.get('accountId'))?.type === 'service' ? f.get('onQuote') : '' };
        if (!item.name) throw new Error('Enter a name.');
        await commit(s => { const i = s.products.findIndex(x => x.id === item.id); C.mustMatch(s.products[i], d.id ? p : null); if (i < 0) s.products.push(item); else s.products[i] = item; }); saved('Item saved');
      });
  },
  account: d => {
    const a = acct(d.id);
    modal(a ? 'Edit account' : 'Add account', `<div class="grid">${field('Name', 'name', a?.name, 'required')}${a ? '' : pick('Type', 'type', ['cash', 'income', 'service', 'cogs', 'expense'].map(t => opt(t, C.TYPES[t])).join(''))}</div>
      ${a && !a.system ? `<label class="check"><input type="checkbox" name="archived" ${a.archived ? 'checked' : ''}><span>Hide from new entries</span></label>` : ''}`, 'Save', async f => {
        const name = f.get('name').trim(), type = a?.type || f.get('type');
        if (!name) throw new Error('Enter a name.');
        if (S.accounts.some(x => x.id !== a?.id && x.type === type && x.name.toLowerCase() === name.toLowerCase())) throw new Error('An account with this name already exists.');
        if (f.get('archived') && type === 'cash' && ofType('cash').filter(x => x.id !== a.id).length === 0) throw new Error('Keep at least one cash account.');
        await commit(s => { if (a) Object.assign(C.account(s, a.id), { name, archived: !!f.get('archived') }); else s.accounts.push({ id: C.uid(), name, type, system: false }); }); saved('Account saved');
      });
  },
};
main.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  Promise.resolve().then(() => ACTIONS[b.dataset.act](b.dataset)).catch(err => { if (!/popup-closed|cancelled-popup/.test(err.code)) toast(err.message); });
});
main.addEventListener('change', e => {
  const k = e.target.name?.match(/^r-(\w+)$/)?.[1];
  if (!k) return;
  if (k === 'expect') {
    try { R.expect = readMoney(e.target.value, 'Sales') || undefined; } catch (x) { toast(x.message); }
  } else if (k === 'kind' && e.target.value === 'budget') showBudget();
  else R[k] = e.target.value;
  render();
});
main.addEventListener('input', e => {
  if (e.target.id !== 'search') return;
  const q = e.target.value.toLowerCase();
  for (const tr of $$('tbody tr', main)) tr.hidden = !tr.textContent.toLowerCase().includes(q);
});

// ---------- Signing in and first use ----------
async function setUp(old) {
  toast('Setting up your books');
  const first = await DB.starter().catch(() => null);
  const data = old || first || C.newState();
  if (first) data.nextNumber = Math.max(data.nextNumber, first.nextNumber);
  C.checkBackup(data);
  await commit(s => {
    if (s.sales.length + s.imports.length + s.transfers.length + s.expenses.length) throw new Error('The books were already set up on another device.');
    Object.assign(s, data);
  });
  if (old) retireOld();
  status = 'ready'; render(); toast('Your books are ready');
}
function gate() {
  const old = status === 'empty' && oldBooks();
  const [title, body] = {
    loading: ['Opening your books', info.offline ? '<p>Connect to the internet to open the books for the first time on this device.</p>' : '<p>One moment.</p>'],
    'signed-out': ['Open your books', '<p>Sign in with a Google account that has been given access.</p><button class="primary" data-act="sign-in">Sign in with Google</button>'],
    denied: ['No access', `<p>${esc(info.email)} cannot open these books. Ask the owner to add it, or use another account.</p><button class="primary" data-act="leave">Use another account</button>`],
    error: ['Something went wrong', `<p>${esc(info.message)}</p><button class="primary" data-act="reload">Try again</button>`],
    empty: ['Set up the shared books', old
      ? `<p>This device has ${old.sales.length} sales, ${old.expenses.length} expenses and ${old.transfers.length} money movements. Move them to the database so every device sees them.</p><button class="primary" data-act="use-old">Use the books on this device</button>`
      : '<p>If you already entered sales or balances on another device, sign in there first. Otherwise start here with your 2026 QuickBooks totals.</p><button class="primary" data-act="use-starter">Start the books</button>'],
  }[status];
  $('#nav').hidden = true; document.body.classList.add('locked');
  main.innerHTML = `<div class="lock"><img src="logo.jpg" alt="Bwizy Bites"><h1>${title}</h1>${body}</div>`;
}

// ---------- Router ----------
const ROUTES = { '': home, sales, quotes, services, sale: (kind, quoteId) => saleForm(kind, null, quoteId), edit: id => saleForm(null, id), doc: docPage, expenses, expense: expenseForm, money: moneyPage, people: peoplePage, reports, settings, reminders: remindersPage, person: personPage, spend: spendPage };
const SECTION = { reminders: '', person: 'people', spend: 'reports', quotes: 'sales', services: 'sales', sale: 'sales', edit: 'sales', doc: 'sales', expense: 'expenses' };
function render() {
  if (status !== 'ready') return gate();
  $('#nav').hidden = false; document.body.classList.remove('locked');
  const [page = '', a, b] = location.hash.replace(/^#\/?/, '').split('/');
  const current = '#/' + (SECTION[page] ?? page);
  $('#nav').innerHTML = `<img src="logo.jpg" alt="Bwizy Bites">` + NAV.map(([h, n]) => `<a href="${h}" ${h === current ? 'aria-current="page"' : ''}>${n}</a>`).join('');
  main.innerHTML = (info.offline ? '<p class="note noprint">You are offline. You can look at the books, but saving needs the internet.</p>' : '') + (Object.hasOwn(ROUTES, page) ? ROUTES[page] : missing)(a, b);
  const d = page === 'doc' && saleDoc(a);
  document.title = d ? `${contact(d.customerId)?.name || 'Bwizy Bites'} ${d.type} ${C.saleNumber(d)}` : 'Bwizy Bites Books';
}
addEventListener('hashchange', () => { if (dialog.open) dialog.close(); render(); scrollTo(0, 0); });
render();
// A page left open overnight should show the new day's reminders.
let shownDay = today();
document.addEventListener('visibilitychange', () => {
  if (document.hidden || shownDay === today()) return;
  shownDay = today();
  if (!$('form', main) && !dialog.open) render();
});
DB.start((next, data = {}) => {
  const wasOffline = info.offline, before = status;
  status = next; info = data;
  if (data.state) S = data.state;
  if (next !== 'ready' || before !== 'ready') return render();
  // Show other people's changes, but never wipe a form someone is filling in.
  if ((data.changed || !!wasOffline !== !!data.offline) && !$('form', main) && !dialog.open) render();
});
// The app often stays open for days, so it checks for a new version and loads it by itself.
// Someone in the middle of typing is asked first, so nothing they typed is lost.
if ('serviceWorker' in navigator && isSecureContext) {
  const had = !!navigator.serviceWorker.controller;
  let waiting = false;
  const update = () => { if (!waiting) return; if (!$('form', main) && !dialog.open) location.reload(); else $('#update').hidden = false; };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) { waiting = true; update(); } });
  addEventListener('hashchange', update);
  $('#update button').onclick = () => location.reload();
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    const check = () => { if (!document.hidden) reg.update().catch(() => {}); };
    document.addEventListener('visibilitychange', check);
    setInterval(check, 15 * 60 * 1000);
  }).catch(() => {});
}
