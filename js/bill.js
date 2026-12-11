// =====================================================================
//  bill.js — draws the N.S. Fruits memo bill on a <canvas> (PNG to share).
//  Layout follows the shop's letterhead: dark green band, gold grape logo,
//  "N.S. FRUITS", blue handwriting (Kalam) fill.
//  Rules: customer + fruit names in Hindi; numbers, units (kg) in English;
//  DATE column; one combined amount per date with a "}" brace;
//  पिछला बाकी, Total, जमा, (छूट), बाकी. Memo No. is always left blank.
// =====================================================================
import { inr, billDate } from './calc.js';
import { personHindi } from './hindi.js';

const GREEN = '#1a2e1a';
const GOLD = '#d4b040';
const RULE = '#e2e4de';
const GRAY = '#8c928a';
const INK = '#283296';

let fontsReady = null;
let logo = null;

/** Load the bill fonts and logo once. Works offline after the first load (service worker caches them). */
export function prepareBillAssets() {
  if (!fontsReady) {
    fontsReady = Promise.all([
      document.fonts.load('56px Kalam', 'सेब 123'),
      document.fonts.load('500 30px Poppins', 'N.S. FRUITS'),
    ]).catch(() => null);
  }
  if (!logo) {
    logo = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = 'icons/grapes.png';
    });
  }
  return Promise.all([fontsReady, logo]);
}

function spaced(ctx, text, x, y, tracking, align = 'center') {
  const widths = [...text].map((c) => ctx.measureText(c).width);
  const total = widths.reduce((a, b) => a + b, 0) + tracking * (widths.length - 1);
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  ctx.textAlign = 'left';
  [...text].forEach((c, i) => { ctx.fillText(c, cx, y); cx += widths[i] + tracking; });
}

/** A hand-drawn "}" from y1 to y2 at x, pointing right at its middle. */
function brace(ctx, x, y1, y2, w = 22) {
  const mid = (y1 + y2) / 2;
  ctx.beginPath();
  ctx.moveTo(x, y1);
  ctx.quadraticCurveTo(x + w, y1, x + w, y1 + Math.min(30, (mid - y1) / 2));
  ctx.lineTo(x + w, mid - Math.min(18, (mid - y1) / 3));
  ctx.quadraticCurveTo(x + w, mid, x + w * 1.8, mid);
  ctx.quadraticCurveTo(x + w, mid, x + w, mid + Math.min(18, (y2 - mid) / 3));
  ctx.lineTo(x + w, y2 - Math.min(30, (y2 - mid) / 2));
  ctx.quadraticCurveTo(x + w, y2, x, y2);
  ctx.stroke();
}

/**
 * Draw the memo bill.
 * @param {HTMLCanvasElement} canvas
 * @param {object} m result of calc.memoBill()
 */
export async function drawMemoBill(canvas, m) {
  const [, img] = await prepareBillAssets();
  const W = 1220;
  const BAND = 370;
  const TOP = 640;
  const LINE_H = 92;      // one goods line
  const GROUP_GAP = 34;   // space between dates
  const ROW_H = 120;      // summary rows
  const DCOL = 250;       // date column right edge
  const ACOL = 880;       // amount column left edge
  const PX = DCOL + 24;   // particulars x

  // ---- layout pass: where every row sits ----
  const rows = [];
  let y = TOP + 30;
  for (const g of m.groups) {
    const top = y;
    const lines = g.lines.map((l) => { const ly = y + 62; y += LINE_H; return { text: l.text, y: ly }; });
    const bottom = y;
    rows.push({ kind: 'group', date: billDate(g.date), lines, top, bottom, amount: g.total });
    y += GROUP_GAP;
  }
  if (!m.groups.length) { rows.push({ kind: 'note', text: 'No goods in this period', y: y + 62 }); y += LINE_H + GROUP_GAP; }
  const summary = [];
  if (Math.abs(m.previous) >= 0.01) summary.push({ label: 'पिछला बाकी', amount: m.previous });
  summary.push({ label: 'Total', amount: m.total, ruleAbove: true });
  if (m.jama > 0) summary.push({ label: 'जमा', amount: m.jama });
  if (m.chhoot > 0) summary.push({ label: 'छूट', amount: m.chhoot });
  summary.push({ label: 'बाकी', amount: m.baki, ruleAbove: m.jama > 0 || m.chhoot > 0, double: true, strong: true });
  const summaryTop = y;
  summary.forEach((s) => { s.y = y + 78; y += ROW_H; });
  const tableBottom = y + 30;
  const FOOT = 64;
  const H = tableBottom + 70 + FOOT;

  // ---- canvas ----
  const scale = 1;
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // Letterhead band
  ctx.fillStyle = GREEN; ctx.fillRect(0, 0, W, BAND);
  ctx.fillStyle = GOLD; ctx.fillRect(0, BAND, W, 6);
  ctx.strokeStyle = GOLD; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(40, 30); ctx.lineTo(W - 40, 30); ctx.moveTo(40, BAND - 26); ctx.lineTo(W - 40, BAND - 26); ctx.stroke();
  if (img) {
    const ih = 175; const iw = (img.width * ih) / img.height;
    ctx.drawImage(img, (W - iw) / 2, 48, iw, ih);
  }
  ctx.fillStyle = '#ffffff'; ctx.font = '500 74px Poppins, sans-serif'; ctx.textBaseline = 'alphabetic';
  spaced(ctx, 'N.S. FRUITS', W / 2, 292, 6);
  ctx.fillStyle = GOLD; ctx.font = '500 22px Poppins, sans-serif';
  spaced(ctx, 'FRESH FRUIT, FINELY CHOSEN', W / 2, 328, 7);

  // Memo No. (always blank), Date, M/s.
  ctx.fillStyle = GREEN; ctx.font = '500 31px Poppins, sans-serif'; ctx.textAlign = 'left';
  let fy = BAND + 100;
  ctx.fillText('Memo No.', 50, fy);
  ctx.fillText('Date', 770, fy);
  ctx.strokeStyle = GRAY; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(222, fy + 8); ctx.lineTo(520, fy + 8); ctx.moveTo(858, fy + 8); ctx.lineTo(1170, fy + 8); ctx.stroke();
  fy = BAND + 200;
  ctx.fillText('M/s.', 50, fy);
  ctx.beginPath(); ctx.moveTo(138, fy + 8); ctx.lineTo(1170, fy + 8); ctx.stroke();

  // Table header + rules
  ctx.fillStyle = GREEN; ctx.font = '500 24px Poppins, sans-serif';
  spaced(ctx, 'DATE', 50, TOP - 18, 3, 'left');
  spaced(ctx, 'PARTICULARS', PX, TOP - 18, 3, 'left');
  spaced(ctx, 'AMOUNT (₹)', W - 50, TOP - 18, 3, 'right');
  ctx.strokeStyle = GOLD; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(40, TOP); ctx.lineTo(W - 40, TOP); ctx.stroke();
  ctx.strokeStyle = RULE; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(DCOL, TOP); ctx.lineTo(DCOL, summaryTop);
  ctx.moveTo(ACOL, TOP); ctx.lineTo(ACOL, tableBottom);
  for (const r of rows) if (r.kind === 'group') { ctx.moveTo(40, r.bottom + GROUP_GAP / 2); ctx.lineTo(W - 40, r.bottom + GROUP_GAP / 2); }
  summary.forEach((s) => { ctx.moveTo(40, s.y + 42); ctx.lineTo(W - 40, s.y + 42); });
  ctx.stroke();

  // Footer
  ctx.fillStyle = GOLD; ctx.fillRect(0, H - FOOT - 4, W, 4);
  ctx.fillStyle = GREEN; ctx.fillRect(0, H - FOOT, W, FOOT);
  ctx.fillStyle = GOLD; ctx.font = '500 22px Poppins, sans-serif';
  spaced(ctx, 'THANK YOU!  VISIT AGAIN', W / 2, H - FOOT + 42, 6);

  // ---- handwriting fill ----
  ctx.fillStyle = INK; ctx.strokeStyle = INK; ctx.textAlign = 'left';
  ctx.font = '56px Kalam, cursive';
  ctx.fillText(billDate(m.memoDate), 880, BAND + 98);
  ctx.font = '62px Kalam, cursive';
  ctx.fillText(personHindi(m.ledger?.name || ''), 160, BAND + 198);

  // Fit the longest particulars line inside its column.
  const maxW = ACOL - PX - 70;
  let size = 52;
  const allText = rows.flatMap((r) => (r.kind === 'group' ? r.lines.map((l) => l.text) : []));
  while (size > 34 && allText.some((t) => { ctx.font = `${size}px Kalam, cursive`; return ctx.measureText(t).width > maxW; })) size -= 2;
  const lineFont = `${size}px Kalam, cursive`;

  ctx.lineWidth = 3;
  for (const r of rows) {
    if (r.kind === 'note') { ctx.font = lineFont; ctx.fillText(r.text, PX, r.y); continue; }
    ctx.font = '44px Kalam, cursive'; ctx.textAlign = 'center';
    ctx.fillText(r.date, DCOL / 2 + 18, r.lines[0].y);
    ctx.textAlign = 'left'; ctx.font = lineFont;
    for (const l of r.lines) ctx.fillText(l.text, PX, l.y);
    if (r.lines.length > 1) {
      // Several fruits on one date: a "}" spanning them points at the date's combined amount.
      const bx = ACOL - 62;
      const y1 = r.top + 14;
      const y2 = r.bottom - 6;
      brace(ctx, bx, y1, y2, 18);
      ctx.font = '54px Kalam, cursive'; ctx.textAlign = 'right';
      ctx.fillText(inr(r.amount), 1150, (y1 + y2) / 2 + 18);
    } else {
      // One fruit on the date: its amount sits on the same line, no brace.
      ctx.font = '54px Kalam, cursive'; ctx.textAlign = 'right';
      ctx.fillText(inr(r.amount), 1150, r.lines[0].y);
    }
    ctx.textAlign = 'left';
  }

  for (const s of summary) {
    if (s.ruleAbove) { ctx.beginPath(); ctx.moveTo(ACOL + 30, s.y - 88); ctx.lineTo(1160, s.y - 88); ctx.stroke(); }
    ctx.font = s.strong ? '60px Kalam, cursive' : '54px Kalam, cursive';
    ctx.textAlign = 'left'; ctx.fillText(s.label, PX, s.y);
    ctx.textAlign = 'right'; ctx.fillText(inr(s.amount), 1150, s.y);
    if (s.double) {
      ctx.beginPath(); ctx.moveTo(ACOL + 30, s.y + 22); ctx.lineTo(1160, s.y + 22); ctx.moveTo(ACOL + 40, s.y + 36); ctx.lineTo(1150, s.y + 36); ctx.stroke();
    }
  }
  ctx.textAlign = 'left';
  return canvas;
}

/** PNG Blob of a canvas. */
export function canvasBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}
