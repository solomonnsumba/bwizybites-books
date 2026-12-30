import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../docs/core.js';

// Invented figures. Real business records are never committed.
const CSV = `\uFEFFDemo Bakery,\r\nProfit and Loss,\r\n"1 January-29 December, 2026",\r\n\r\n,Total\r\nIncome,\r\nCake Sales,"1,000,000.00"\r\nDiscounts given,"-50,000.00"\r\nTotal Income,"Ush950,000.00"\r\nCost of Sales,\r\nIngredients,"300,000.00"\r\nTotal Cost of Sales,"Ush300,000.00"\r\nGross Profit,"Ush650,000.00"\r\nExpenses,\r\nGas,"100,000.00"\r\nTotal Expenses,"Ush100,000.00"\r\nNet Earnings,"Ush550,000.00"\r\n\r\n"Cash Basis Tuesday, 29 December 2026 09:48 PM GMT+03:00",\r\n`;

const setup = () => {
  const s = c.newState();
  s.contacts.push({ id: 'cu', kind: 'customer', name: 'Ann' }, { id: 'su', kind: 'supplier', name: 'Shop' });
  return s;
};
const item = (rate, accountId = 'cake-sales', qty = 1) => ({ service: 'Cake', accountId, qty, rate, description: '' });
const pay = (amount, date, accountId = 'momo') => ({ id: c.uid(), amount, date, accountId, note: 'Payment' });
const invoice = (o = {}) => ({ type: 'invoice', date: '2027-01-10', customerId: 'cu', items: [item(100000)], payments: [], ...o });
const balanced = s => {
  for (const b of ['cash', 'accrual']) for (const e of c.journal(s, b)) assert.equal(c.sum(e.lines, l => l.amount), 0);
  const bs = c.balanceSheet(s, '2099-01-01');
  assert.equal(bs.totalAssets, bs.totalLiabilities + bs.totalEquity);
};

test('invoices and receipts share one automatic number sequence', () => {
  const s = setup(); s.nextNumber = 1220;
  assert.equal(c.saveSale(s, invoice()).number, 1220);
  const r = c.saveSale(s, { ...invoice(), type: 'receipt', payments: [{ accountId: 'cash' }] });
  assert.equal(r.number, 1221);
  assert.equal(c.saleBalance(r), 0);
  assert.equal(c.saveSale(s, { ...r, notes: 'edited' }).number, 1221);
  assert.equal(s.nextNumber, 1222);
  s.nextNumber = 1220;
  assert.equal(c.saveSale(s, invoice()).number, 1222);
});

test('cash basis counts payments, accrual counts the invoice', () => {
  const s = setup();
  c.saveSale(s, invoice({ payments: [pay(40000, '2027-01-10')] }));
  const id = s.sales[0].id;
  c.addPayment(s, 'sales', id, { amount: 60000, date: '2027-02-03', accountId: 'airtel' });
  assert.equal(c.profitAndLoss(s, '2027-01-01', '2027-01-31', 'cash').net, 40000);
  assert.equal(c.profitAndLoss(s, '2027-01-01', '2027-01-31', 'accrual').net, 100000);
  assert.equal(c.profitAndLoss(s, '2027-01-01', '2027-02-28', 'cash').net, 100000);
  assert.equal(c.balances(s).momo, 40000);
  assert.equal(c.balances(s).ar, 0);
  assert.throws(() => c.addPayment(s, 'sales', id, { amount: 1, date: '2027-02-04', accountId: 'cash' }), /more than the total/);
  balanced(s);
});

test('cash basis rounding never loses a shilling', () => {
  const s = setup();
  c.saveSale(s, invoice({ items: [item(33333), item(33333, 'cookie-sales'), item(33335)], discount: 101, shipping: 7,
    payments: [pay(1, '2027-01-10'), pay(33333, '2027-01-11'), pay(66573, '2027-01-12')] }));
  const a = c.profitAndLoss(s, '2027-01-01', '2027-12-31', 'cash');
  assert.deepEqual(a, c.profitAndLoss(s, '2027-01-01', '2027-12-31', 'accrual'));
  assert.equal(a.net, 99907);
  balanced(s);
});

test('cost of sales is kept apart from expenses, and unpaid bills are owed', () => {
  const s = setup();
  c.saveExpense(s, { date: '2027-01-05', supplierId: 'su', payments: [],
    lines: [{ accountId: 'ingredients', amount: 50000 }, { accountId: 'electricity', amount: 20000 }] });
  const p = c.profitAndLoss(s, '2027-01-01', '2027-01-31', 'accrual');
  assert.deepEqual([p.cogs.total, p.gross, p.expenses.total, p.net], [50000, -50000, 20000, -70000]);
  assert.equal(c.profitAndLoss(s, '2027-01-01', '2027-01-31', 'cash').net, 0);
  assert.equal(c.balances(s).ap, -70000);
  c.addPayment(s, 'expenses', s.expenses[0].id, { amount: 70000, date: '2027-01-20', accountId: 'cash' });
  assert.equal(c.profitAndLoss(s, '2027-01-01', '2027-01-31', 'cash').net, -70000);
  balanced(s);
});

test('transfers move money without changing profit, except the fee', () => {
  const s = setup();
  c.saveTransfer(s, { date: '2027-01-01', from: 'opening', to: 'momo', amount: 100000 });
  c.saveTransfer(s, { date: '2027-01-02', from: 'momo', to: 'cash', amount: 50000, fee: 1500 });
  const b = c.balances(s);
  assert.deepEqual([b.momo, b.cash], [48500, 50000]);
  assert.equal(c.profitAndLoss(s, '2027-01-01', '2027-01-31').net, -1500);
  assert.equal(c.register(s, 'momo').at(-1).balance, 48500);
  balanced(s);
});

test('QuickBooks import ties to the file and never double counts', () => {
  const s = setup();
  const p = c.parseQuickBooksPL(CSV);
  assert.deepEqual([p.from, p.to, p.net], ['2026-01-01', '2026-12-29', 550000]);
  assert.equal(p.checks.length, 5);
  assert.ok(p.checks.every(x => x.ok));
  c.importQuickBooks(s, p); c.importQuickBooks(s, p);
  assert.equal(s.imports.length, 1);
  assert.equal(s.accounts.filter(a => a.name === 'Gas').length, 1);
  c.saveSale(s, invoice({ date: '2026-10-07', historical: true, payments: [pay(100000, '')] }));
  assert.equal(c.profitAndLoss(s, '2026-01-01', '2026-12-31').net, 550000);
  const dec = c.profitAndLoss(s, '2026-12-01', '2026-12-31');
  assert.equal(dec.net, 0);
  assert.equal(dec.excluded.length, 1);
  assert.throws(() => c.importQuickBooks(s, c.parseQuickBooksPL(CSV.replace('300,000.00"\r\nTotal', '300,001.00"\r\nTotal'))), /add up/);
  balanced(s);
});

test('void removes a sale from the books; bad input and backups are refused', () => {
  const s = setup();
  c.saveSale(s, invoice({ payments: [pay(100000, '2027-01-10')] }));
  s.sales[0].void = true;
  assert.equal(c.balances(s).momo, 0);
  assert.throws(() => c.saveSale(s, invoice({ customerId: 'x' })), /customer/);
  assert.throws(() => c.saveSale(s, invoice({ date: '2027-02-30' })), /date/);
  assert.throws(() => c.checkBackup({}), /backup/);
  assert.ok(c.checkBackup(JSON.parse(JSON.stringify(s))));
});

test('period and money formats', () => {
  assert.deepEqual(c.parsePeriod('January - December 2026'), { from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual(c.parsePeriod('January 1 - June 30, 2026'), { from: '2026-01-01', to: '2026-06-30' });
  assert.equal(c.parsePeriod('Profit and Loss'), null);
  assert.equal(c.parseMoney('Ush-1,200.00'), -1200);
  assert.equal(c.parseMoney('(500)'), -500);
  assert.equal(c.parseMoney('Total'), null);
});

test('database records round-trip and only real changes are written', () => {
  const s = setup();
  c.saveSale(s, invoice());
  assert.equal(c.canon(c.fromRecords(c.toRecords(s))), c.canon(s));
  const next = structuredClone(s);
  c.saveSale(next, invoice());
  next.contacts.shift();
  const d = c.changes(c.toRecords(s), c.toRecords(next));
  assert.deepEqual(d.set.map(x => x[0]).sort(), ['meta', 'sales:' + next.sales[1].id].sort());
  assert.deepEqual(d.remove, ['contacts:cu']);
  assert.throws(() => c.mustMatch({ a: 1 }, { a: 2 }), /Someone else/);
  c.mustMatch({ a: 1, b: 2 }, { b: 2, a: 1, z: undefined });
});

test('payments are named deposit, installment, final or full', () => {
  const s = setup();
  const d = c.saveSale(s, invoice({ payments: [pay(30000, '2027-01-10')] }));
  const names = () => c.paymentList(s.sales[0]).map(p => p.label);
  assert.deepEqual(names(), ['Deposit']);
  c.addPayment(s, 'sales', d.id, { amount: 20000, date: '2027-01-15', accountId: 'cash' });
  assert.deepEqual(names(), ['Deposit', 'Installment 2']);
  c.addPayment(s, 'sales', d.id, { amount: 50000, date: '2027-01-20', accountId: 'cash' });
  assert.deepEqual(names(), ['Deposit', 'Installment 2', 'Final payment']);
  assert.equal(c.saleStatus(s.sales[0], '2027-01-21'), 'Paid');
  const f = c.saveSale(s, invoice({ payments: [pay(100000, '2027-01-10')] }));
  assert.equal(c.paymentList(f)[0].label, 'Full payment');
  balanced(s);
});

test('a quotation never counts until it becomes an invoice', () => {
  const s = setup();
  const q = c.saveQuote(s, { ...invoice(), due: '2027-01-24' });
  assert.equal(c.saleNumber(q), 'Q-001');
  assert.equal(s.nextNumber, 1001);
  assert.equal(c.journal(s).length, 0);
  assert.equal(c.quoteStatus(s, q, '2027-01-12'), 'Waiting');
  assert.equal(c.quoteStatus(s, q, '2027-02-12'), 'Expired');
  const d = c.saveSale(s, invoice({ quoteId: q.id }));
  assert.equal(d.number, 1001);
  assert.equal(c.balances(s).ar, 100000);
  assert.equal(c.quoteStatus(s, q, '2027-02-12'), 'Accepted');
  assert.throws(() => c.saveSale(s, invoice({ quoteId: q.id })), /already has an invoice/);
  assert.throws(() => c.saveQuote(s, q), /already has an invoice/);
  s.sales[0].void = true;
  assert.equal(c.quoteStatus(s, q, '2027-01-12'), 'Waiting');
  assert.equal(c.saveQuote(s, invoice()).number, 2);
  assert.equal(c.canon(c.fromRecords(c.toRecords(s))), c.canon(s));
  const old = structuredClone(s); delete old.quotes;
  assert.deepEqual(c.checkBackup(old).quotes, []);
  balanced(s);
});

test('a by-month QuickBooks report gives monthly and yearly figures', () => {
  const file = `Demo,,,\r\nProfit and Loss by Month,,,\r\nAll Dates,,,\r\n\r\n,Nov 2025,Dec 2025,Jan 2026,Total\r\nIncome,,,,\r\nCake Sales,"100,000.33","50,000.67",,"150,001.00"\r\nTotal Income,"100,000.33","50,000.67",Ush0.00,"Ush150,001.00"\r\nExpenses,,,,\r\nWages,"20,000.00",,,"20,000.00"\r\nTotal Expenses,"20,000.00",Ush0.00,Ush0.00,"Ush20,000.00"\r\nNet Earnings,"80,000.33","50,000.67",Ush0.00,"Ush130,001.00"\r\n"Cash Basis Tuesday, 20 January 2026 11:27 PM GMT+03:00",,,,\r\n`;
  const s = setup(), p = c.parseQuickBooksPL(file);
  assert.deepEqual([p.months.length, p.from, p.to], [3, '2025-11-01', '2026-01-20']);
  // a yearly block for overlapping dates is replaced, not added to
  c.importQuickBooks(s, { ...c.parseQuickBooksPL(CSV), from: '2025-01-01', to: '2025-12-31' });
  c.importQuickBooks(s, p); c.importQuickBooks(s, p);
  assert.equal(s.imports.length, 3);
  assert.equal(c.profitAndLoss(s, '2025-12-01', '2025-12-31').net, 50001);
  assert.equal(c.profitAndLoss(s, '2025-01-01', '2025-12-31').net, 130001);
  const by = c.profitAndLossBy(s, '2025-11-01', '2026-12-31', 'year');
  assert.deepEqual(by.cols.map(x => x.label), ['2025', '2026']);
  assert.deepEqual(by.parts.map(x => x.net), [130001, 0]);
  assert.equal(c.profitAndLossBy(s, '2025-11-01', '2026-01-31', 'month').parts.length, 3);
  assert.ok(c.coveredByImport(s, '2026-01-05'));
  assert.equal(c.balanceSheet(s, '2026-12-31').totalEquity, 0);
  assert.throws(() => c.parseQuickBooksPL(file.replace('"50,000.67",,"150', '"50,000.68",,"150')), /add up across/);
  assert.throws(() => c.importQuickBooks(s, c.parseQuickBooksPL(file.replace('"80,000.33"', '"80,000.34"'))), /add up/);
  balanced(s);
});

test('reminders appear in time, clear themselves and can be hidden', () => {
  const s = setup(), T = '2026-12-29', keys = (d = T, n) => c.reminders(s, d, n).map(x => x.key);
  s.contacts[0].birthday = '01-05'; s.contacts[0].anniversary = '02-29';
  assert.deepEqual(keys(), ['birthday-cu']);
  assert.equal(c.reminders(s, T)[0].days, 7);
  assert.deepEqual(keys(T, 5), []);
  assert.equal(c.nextDate('02-29', T), '2027-02-28');
  assert.equal(c.nextDate('02-29', '2027-03-01'), '2028-02-29');
  assert.equal(c.nextDate('12-29', T), T);
  c.hideReminder(s, 'birthday-cu', '2027-01-05', T);
  assert.deepEqual(keys(), []);
  assert.deepEqual(keys('2027-12-25'), ['birthday-cu']);
  const d = c.saveSale(s, invoice({ date: T, due: '2027-01-10', shipDate: '2026-12-31' }));
  assert.deepEqual(keys(), ['delivery-' + d.id]);
  assert.deepEqual(keys('2027-01-08'), ['invoice-' + d.id]);
  c.hideReminder(s, 'invoice-' + d.id, '2027-01-10', '2027-01-08');
  assert.deepEqual(keys('2027-01-10'), []);
  assert.equal(c.reminders(s, '2027-01-11')[0].days, -1);
  c.addPayment(s, 'sales', d.id, { amount: 100000, date: '2027-01-11', accountId: 'cash' });
  assert.deepEqual(keys('2027-01-11'), []);
  const q = c.saveQuote(s, invoice({ due: '2027-01-24' }));
  assert.deepEqual(keys('2027-01-22'), ['quote-' + q.id]);
  assert.deepEqual(keys('2027-01-25'), []);
  c.saveExpense(s, { date: '2027-04-01', supplierId: 'su', payments: [], lines: [{ accountId: 'ingredients', amount: 500 }] });
  assert.deepEqual(keys('2027-04-14'), []);
  assert.equal(c.reminders(s, '2027-04-15')[0].kind, 'bill');
  assert.equal(c.canon(c.fromRecords(c.toRecords(s))), c.canon(s));
  assert.ok(!c.isMonthDay('02-30') && !c.isMonthDay('') && c.isMonthDay('02-29'));
});

test('imported past sales never count twice, but an old unpaid balance does when paid', () => {
  const s = setup();
  c.importQuickBooks(s, c.parseQuickBooksPL(CSV));
  c.saveSale(s, invoice({ number: 900, type: 'receipt', date: '2026-05-01', historical: true, items: [item(70000, '')], payments: [{ accountId: '' }] }));
  const d = c.saveSale(s, invoice({ number: 901, date: '2026-09-02', historical: true, payments: [{ id: 'x', date: '2026-09-19', accountId: '', amount: 15000, note: 'Payment' }] }));
  c.saveExpense(s, { date: '2026-05-02', supplierId: 'su', historical: true, lines: [{ accountId: '', description: 'Several categories', amount: 900 }], payments: [{ id: 'y', date: '2026-05-02', accountId: '', amount: 900 }] });
  const net = (y, b) => c.profitAndLoss(s, y + '-01-01', y + '-12-31', b).net;
  assert.deepEqual([net(2026, 'cash'), net(2026, 'accrual'), s.nextNumber], [550000, 550000, 1001]);
  assert.equal(c.balances(s).ar, 85000);
  assert.ok(c.reminders(s, '2026-12-29').some(x => x.kind === 'invoice' && x.docId === d.id));
  c.addPayment(s, 'sales', d.id, { amount: 85000, date: '2027-01-08', accountId: 'momo' });
  assert.deepEqual([net(2027, 'cash'), net(2027, 'accrual'), net(2026, 'cash')], [85000, 85000, 550000]);
  assert.deepEqual([c.balances(s).ar, c.balances(s).momo], [0, 85000]);
  assert.deepEqual(c.byContact(s, 'sales', '2026-01-01', '2026-12-31').map(x => [x.count, x.amount]), [[2, 85000]]);
  assert.throws(() => c.saveSale(s, invoice({ items: [item(5, '')] })), /income account/);
  assert.throws(() => c.saveSale(s, invoice({ historical: true, items: [item(5, '')] })), /still unpaid/);
  assert.ok(c.checkBackup(JSON.parse(JSON.stringify(s))));
  balanced(s);
});

test('deleting a person removes them, or only hides them when they have records', () => {
  const s = setup(), extra = { id: 'zz', kind: 'customer', name: 'No sales', birthday: '01-02' };
  s.contacts.push(extra);
  const d = c.saveSale(s, invoice({}));
  const who = s.contacts.find(x => x.id === d.customerId);
  who.birthday = '01-02';
  const before = JSON.stringify(c.balances(s));
  c.deletePerson(s, 'zz'); c.deletePerson(s, who.id);
  assert.ok(!s.contacts.some(x => x.id === 'zz'));
  assert.equal(s.contacts.find(x => x.id === who.id).archived, true);
  assert.equal(c.celebrations(s, '2026-12-29').length, 0);
  assert.equal(JSON.stringify(c.balances(s)), before);
  c.saveSale(s, d);
  assert.throws(() => c.deletePerson(s, 'zz'), /already deleted/);
  assert.ok(c.checkBackup(JSON.parse(JSON.stringify(s))));
});

test('the budget follows expected sales for costs of sales and the average for other expenses', () => {
  const s = setup();
  for (const [m, sold, flour, power] of [['01', 1000000, 300000, 50000], ['02', 500000, 150000, 0]]) {
    c.saveSale(s, invoice({ type: 'receipt', date: `2027-${m}-05`, items: [item(sold)], payments: [{ accountId: 'momo' }] }));
    c.saveExpense(s, { date: `2027-${m}-06`, supplierId: 'su', payments: [], lines: [{ accountId: 'ingredients', description: m === '01' ? 'Flour' : ' flour ', amount: flour }, ...(power ? [{ accountId: 'electricity', description: '', amount: power }] : [])] });
  }
  const x = c.spending(s, '2027-01-01', '2027-12-31', '2027-02-10', 2000000);
  assert.deepEqual([x.months.length, x.sales], [2, 1500000]);
  const { budget, average, highest, per, amount, each } = x.cogs[0];
  assert.deepEqual([budget, average, highest, per, amount, each], [600000, 225000, 300000, 30000, 450000, [300000, 150000]]);
  assert.equal(x.expenses[0].budget, 25000);
  assert.equal(c.spending(s, '2027-01-01', '2027-02-28', '2027-06-01').expected, 750000);
  const p = c.purchases(s, 'ingredients', '2027-01-01', '2027-12-31');
  assert.deepEqual(p.items, [{ name: 'Flour', count: 2, amount: 450000, last: '2027-02-06' }]);
  assert.equal(p.suppliers[0].name, 'Shop');
  assert.equal(c.spending(setup(), '2027-01-01', '2027-02-28', '2027-06-01').cogs.length, 0);
});

test('services have their own numbers and income, and never touch baking figures', () => {
  const s = setup(); s.nextNumber = 1221;
  s.accounts.push({ id: 'app', name: 'App income', type: 'service', system: false });
  const line = (rate, o = {}) => ({ service: 'App', accountId: 'app', qty: 1, rate, description: '', ...o });
  const doc = (o = {}) => invoice({ line: 'service', items: [line(500000)], ...o });
  c.saveQuote(s, invoice({ type: 'quotation' }));
  const q = c.saveQuote(s, doc({ type: 'quotation', items: [line(500000), line(50000, { optional: true })] }));
  assert.deepEqual([c.saleNumber(q), c.saleTotal(q), c.optionalTotal(q)], ['SQ-001', 500000, 50000]);
  const d = c.saveSale(s, doc({ quoteId: q.id, items: q.items, discount: 10000, payments: [pay(200000, '2027-01-10')] }));
  assert.deepEqual([c.saleNumber(d), c.saleTotal(d), s.nextNumber, c.quoteStatus(s, q, '2027-01-11')], ['S-001', 540000, 1221, 'Accepted']);
  const e = c.saveSale(s, doc({ type: 'receipt', payments: [{ accountId: 'momo' }] })), cake = c.saveSale(s, invoice());
  assert.deepEqual([c.saleNumber(e), c.saleNumber(cake), s.nextNumber], ['S-002', '1221', 1222]);
  const p = c.profitAndLoss(s, '2027-01-01', '2027-12-31', 'accrual');
  assert.deepEqual([p.income.total, p.services.total, p.gross, p.net], [100000, 1040000, 100000, 1140000]);
  assert.equal(c.profitAndLoss(s, '2027-01-01', '2027-12-31', 'cash').services.total, 700000);
  assert.equal(c.spending(s, '2027-01-01', '2027-01-31', '2027-02-01').sales, 100000);
  assert.throws(() => c.saveSale(s, doc({ items: [item(5)] })), /income account/);
  assert.throws(() => c.saveSale(s, invoice({ items: [line(5)] })), /income account/);
  assert.ok(c.checkBackup(JSON.parse(JSON.stringify(s))));
  balanced(s);
});

test('standard notes fill in the total and its shares', () => {
  assert.equal(c.fillNote('For {total}: {20%}, {40%}, {40%}. {later}', 500000), 'For Ush 500,000: Ush 100,000, Ush 200,000, Ush 200,000. {later}');
  assert.equal(c.fillNote('{33%} {33%} {34%}', 100), 'Ush 33 Ush 33 Ush 34');
  const parts = c.fillNote('{33.3%} {33.3%} {33.4%}', 100001).match(/[\d,]+/g).map(x => Number(x.replace(',', '')));
  assert.equal(c.sum(parts, x => x), 100001);
  assert.equal(c.fillNote(undefined, 5), '');
});
