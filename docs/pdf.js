// Draws a receipt or invoice as an A4 PDF in the browser. Nothing is sent anywhere.
import * as C from './core.js';

const num = n => Number(n).toLocaleString('en-US');
const day = d => (C.isDate(d) ? d.split('-').reverse().join('/') : '');
const base64 = async url => {
  const r = await fetch(url);
  if (!r.ok) throw new Error('Could not make the PDF. Check your internet connection.');
  const blob = await r.blob();
  return new Promise((yes, no) => {
    const f = new FileReader();
    f.onload = () => yes(f.result.split(',')[1]); f.onerror = no; f.readAsDataURL(blob);
  });
};
let kit;
const load = () => (kit ||= Promise.all([
  new Promise((yes, no) => {
    const s = document.createElement('script');
    s.src = 'vendor/jspdf.js'; s.onload = yes;
    s.onerror = () => no(new Error('Could not make the PDF. Check your internet connection.'));
    document.head.append(s);
  }),
  base64('vendor/NotoSans-Regular.ttf'), base64('vendor/NotoSans-Bold.ttf'), base64('logo-round.png'),
]).catch(e => { kit = null; throw e; }));
// The font has letters used in Ugandan and European names, but no emoji.
const clean = t => String(t ?? '').replace(/[^\n\u0020-\u007e\u00a0-\u024f\u1e00-\u1eff\u2010-\u2026\u20ac]/gu, '').trim();

export async function salePdf(d, { business, customer, methods }) {
  const [, regular, bold, logo] = await load();
  const pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', compress: true });
  for (const [data, style] of [[regular, 'normal'], [bold, 'bold']]) {
    pdf.addFileToVFS(`Noto-${style}.ttf`, data); pdf.addFont(`Noto-${style}.ttf`, 'Noto', style);
  }
  const inv = d.type === 'invoice', quote = d.type === 'quotation', title = quote ? 'Quotation' : inv ? 'Invoice' : 'Receipt', L = 16, RIGHT = 194, INK = '#1c2340', MUTE = '#5d6480', BLUE = '#0047bb';
  const LEAD = 0.48; // line height in mm for each point of text size
  let y = 20;
  const split = (t, size, width, style = 'normal') => { pdf.setFont('Noto', style).setFontSize(size); return clean(t) ? pdf.splitTextToSize(clean(t), width) : []; };
  const put = (t, x, at, { size = 10, style = 'normal', color = INK, align = 'left', width = 300 } = {}) => {
    const lines = split(t, size, width, style);
    pdf.setTextColor(color);
    lines.forEach((l, i) => pdf.text(l, x, at + i * size * LEAD, { align }));
    return at + lines.length * size * LEAD;
  };
  const room = need => { if (y + need > 282) { pdf.addPage(); y = 20; return true; } return false; };

  pdf.addImage(logo, 'PNG', RIGHT - 34, 14, 34, 34);
  y = put(business.name, L, y, { size: 14, style: 'bold', width: 130 });
  y = put([business.address, business.phone, business.email].filter(Boolean).join('\n'), L, y, { size: 9, width: 130 });
  y = Math.max(y, 52) + 6;
  y = put(title === 'Receipt' ? 'Sales receipt' : title, L, y, { size: 18, style: 'bold', color: BLUE }) + 1;

  const top = y;
  const party = (label, x) => put(customer.address, x, put(customer.name, x, put(label, x, top, { size: 9, color: MUTE }), { style: 'bold', width: 50 }), { width: 50 });
  let low = Math.max(party(quote ? 'Quotation for' : 'Bill to', L), quote || C.isService(d) ? 0 : party('Ship to', 72)), my = top;
  for (const [k, v] of [[title + ' no.', C.saleNumber(d)], ['Date', day(d.date)], [quote ? 'Delivery date' : 'Ship date', day(d.shipDate)], [quote ? 'Valid until' : 'Due date', day(d.due)], ['Payment method', methods]]) {
    if (!v) continue;
    put(k, 128, my, { size: 9, color: MUTE });
    my = put(v, 158, my, { width: 36 }) + 0.6;
  }
  y = Math.max(low, my) + 6;

  const COLS = { qty: 132, rate: 162, amount: 192 };
  const header = () => {
    pdf.setFillColor('#f3eefb').rect(L, y - 5.5, RIGHT - L, 8.5, 'F');
    const o = { size: 9, style: 'bold', color: '#0a2a66' };
    put('Item', L + 2, y, o); put('Description', 62, y, o);
    for (const [k, t] of [['qty', 'Qty'], ['rate', 'Rate'], ['amount', 'Amount']]) put(t, COLS[k], y, { ...o, align: 'right' });
    y += 9;
  };
  const rows = list => { for (const l of list) {
    const high = Math.max(split(l.service, 10, 42).length, split(l.description, 10, 56).length, 1);
    if (room(high * 4.8 + 4)) header();
    put(l.service, L + 2, y, { width: 42 }); put(l.description, 62, y, { width: 56 });
    put(num(l.qty), COLS.qty, y, { align: 'right' }); put(num(l.rate), COLS.rate, y, { align: 'right' }); put(num(C.lineAmount(l)), COLS.amount, y, { align: 'right' });
    y += high * 4.8;
    pdf.setDrawColor('#ddd6ea').line(L, y - 1, RIGHT, y - 1);
    y += 5;
  } };
  header();
  rows(d.items.filter(l => !l.optional));

  const sums = [];
  if (d.discount || d.shipping) sums.push(['Subtotal', C.subtotal(d)]);
  if (d.discount) sums.push(['Discount', -d.discount]);
  if (d.shipping) sums.push(['Delivery', d.shipping]);
  if (!quote) sums.push(['Total', C.saleTotal(d)]);
  if (quote) { /* nothing is owed yet */ }
  else if (!inv) sums.push(['Amount received', C.paid(d)]);
  else for (const p of C.paymentList(d)) sums.push([p.label + (p.date ? `, ${day(p.date)}` : ''), p.amount]);
  room(Math.min(sums.length, 12) * 7 + 26);
  y += 2;
  for (const [k, v] of sums) { room(7); put(k, 110, y, { color: MUTE }); put(num(v), COLS.amount, y, { align: 'right' }); y += 7; }
  if (sums.length) pdf.setDrawColor('#999999').setLineDashPattern([1, 1], 0).line(108, y - 3, RIGHT, y - 3).setLineDashPattern([], 0);
  y += 5;
  room(20);
  const due = C.saleBalance(d);
  put(quote ? 'Total' : 'Balance due', 110, y, { size: 14, style: 'bold' }); put('Ush ' + num(due), COLS.amount, y, { size: 14, style: 'bold', align: 'right' });
  y += 10;
  if (!quote && (d.void || due === 0)) put(d.void ? 'VOID' : 'PAID', COLS.amount, y, { size: 17, style: 'bold', align: 'right', color: d.void ? '#b3261e' : '#157347' });
  const extra = d.items.filter(l => l.optional);
  if (extra.length) {
    y += 4;
    room(40);
    y = put('Optional, not in the total above', L, y, { size: 11, style: 'bold', color: '#0a2a66' }) + 5;
    header();
    rows(extra);
    room(10);
    y += 1;
    put('Total with the optional items', L + 2, y, { style: 'bold' }); put(num(C.saleTotal(d) + C.optionalTotal(d)), COLS.amount, y, { style: 'bold', align: 'right' });
  }
  y += 12;
  if (business.payDetails && C.needsPaying(d)) {
    room(split(business.payDetails, 10, 170).length * 4.8 + 7);
    y = put('How to pay', L, y, { size: 11, style: 'bold', color: '#0a2a66' }) + 1;
    y = put(business.payDetails, L, y, { width: 170 }) + 4;
  }
  // Each paragraph of the note stays together, and a long note carries on over the page.
  for (const [t, o] of [...(d.notes || '').split(/\n\s*\n/).map(t => [t, { width: 170 }]), [business.footer, { width: 170, size: 9, color: MUTE }]]) {
    if (!clean(t)) continue;
    room(split(t, o.size || 10, 170).length * 4.8);
    y = put(t, L, y, o) + 3;
  }
  const name = `${clean(customer.name) || clean(business.name)} ${d.type} ${C.saleNumber(d)}`;
  pdf.setProperties({ title: name });
  return new File([pdf.output('blob')], name.replace(/[\\/:*?"<>|\n]/g, ' ').replace(/\s+/g, ' ').trim() + '.pdf', { type: 'application/pdf' });
}
