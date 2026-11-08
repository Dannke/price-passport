// Карточка паспорта SKU 1200×630: чистая функция «паспорт + схема → SVG», без ввода-вывода.
// Цвета — только роли схемы из config/schemes.json; формулировки вердикта и подпись — только из паспорта,
// в коде — лишь нейтральные подписи элементов (артикул, легенда, версия).

export interface Day {
  date: string;
  status: string;
  price: number | null;
  basic: number | null;
}
export interface Passport {
  sku: string;
  headline: string;
  findings: { code: string; text: string }[];
  caption: string;
  series: Day[];
  window: { from: string; to: string; observed_days: number; of_days: number };
  data_version: { snapshot: string; config_hash: string };
}
export interface Scheme {
  id: string;
  name: string;
  colors: { bg1: string; bg2: string; bg3: string; obj1: string; obj2: string; obj3: string };
}
export interface Neutrals {
  ink: string;
  white: string;
}

export const W = 1200;
export const H = 630;
export const MARGIN = 48;
/** Непрозрачность слоя ink поверх приглушённой карточки (INSUFFICIENT_DATA). */
export const MUTE = 0.1;
/** Непрозрачность полос «нет данных». */
export const GAP_OPACITY = 0.12;
export const FONT_FAMILY = "Inter, 'Segoe UI', Arial, sans-serif";
const DASH = ' stroke-dasharray="14 8"';

/** Размеры и лимиты строк: заголовок ≤ 2, каждый факт ≤ 2, подпись ≤ 2. */
export const TYPE = {
  sku: { size: 20, weight: 400, lines: 1, lh: 24 },
  headline: { size: 40, weight: 600, lines: 2, lh: 48 },
  fact: { size: 22, weight: 400, lines: 2, lh: 28 },
  caption: { size: 16, weight: 400, lines: 2, lh: 22 },
  small: { size: 16, weight: 400, lines: 1, lh: 20 },
} as const;

// Оценка ширины символа в долях кегля, с запасом относительно метрик Inter.
const NARROW = new Set("  .,:;!|'()[]iIjlft1");
const WIDE = new Set('mwMWМШЩЖЮФЫмшщжюфы%—…');
const charEm = (c: string) => {
  if (NARROW.has(c)) return 0.32;
  if (WIDE.has(c)) return 0.9;
  if (c >= '0' && c <= '9') return 0.64;
  if (c !== c.toLowerCase()) return 0.72;
  return 0.6;
};
/** Оценочная ширина строки в px. */
export const measure = (text: string, size: number, weight: number) =>
  [...text].reduce((s, c) => s + charEm(c), 0) * size * (weight >= 600 ? 1.02 : 1);

/** Перенос по пробелам (неразрывный пробел не рвётся); не влезло в maxLines — обрезка с «…». */
export function wrap(text: string, size: number, weight: number, maxW: number, maxLines: number): string[] {
  const fits = (t: string) => measure(t, size, weight) <= maxW;
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(' ').filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (fits(next)) {
      cur = next;
      continue;
    }
    if (cur) lines.push(cur);
    cur = word;
    while (!fits(cur)) {
      const chars = [...cur];
      let i = chars.length - 1;
      while (i > 1 && !fits(chars.slice(0, i).join(''))) i--;
      lines.push(chars.slice(0, i).join(''));
      cur = chars.slice(i).join('');
    }
  }
  if (cur) lines.push(cur);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = [...kept[maxLines - 1]];
  while (last.length && !fits(`${last.join('').trimEnd()}…`)) last.pop();
  kept[maxLines - 1] = `${last.join('').trimEnd()}…`;
  return kept;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const n1 = (v: number) => Math.round(v * 10) / 10;
/** 18990 → «18 990 ₽» с неразрывными пробелами. */
export const rub = (v: number) => `${Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ₽`;
/** 2026-10-13 → 13.10 */
export const ddmm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

const text = (x: number, y: number, s: string, t: { size: number; weight: number }, anchor = 'start') =>
  `<text x="${n1(x)}" y="${n1(y)}" font-size="${t.size}" font-weight="${t.weight}"${anchor === 'start' ? '' : ` text-anchor="${anchor}"`}>${esc(s)}</text>`;

const NICE = [1, 2, 2.5, 5, 10];
/** 2–3 «круглых» деления, накрывающие [lo, hi]. */
export function ticks(lo: number, hi: number): number[] {
  const span = hi > lo ? hi - lo : Math.max(hi * 0.2, 1);
  const mag = 10 ** Math.floor(Math.log10(span / 2));
  for (const k of [...NICE.map((m) => m * mag), ...NICE.map((m) => m * mag * 10)]) {
    const a = Math.max(0, Math.floor(lo / k) * k);
    let b = Math.ceil(hi / k) * k;
    if (b === a) b = a + k;
    if ((b - a) / k <= 2) return Array.from({ length: Math.round((b - a) / k) + 1 }, (_, i) => a + i * k);
  }
  return [lo, hi];
}

/** Отрезки подряд идущих наблюдённых дней: через пропуск линия не соединяется. */
function runs(series: Day[], key: 'price' | 'basic'): { i: number; v: number }[][] {
  const out: { i: number; v: number }[][] = [];
  let cur: { i: number; v: number }[] = [];
  series.forEach((d, i) => {
    const v = d[key];
    if (d.status === 'observed' && v != null) cur.push({ i, v });
    else if (cur.length) (out.push(cur), (cur = []));
  });
  if (cur.length) out.push(cur);
  return out;
}

export function renderCard(p: Passport, scheme: Scheme, neutrals: Neutrals): string {
  const { bg1, bg2, bg3 } = scheme.colors;
  const { ink } = neutrals;
  const muted = p.headline === 'INSUFFICIENT_DATA';
  const contentW = W - 2 * MARGIN;
  const out: string[] = [];

  // Верх: артикул и заголовок.
  // Справа в той же строке — версия данных и конфига (SPEC: воспроизводимость, «версия указана на карточке»).
  const [yy, mm, dd] = p.data_version.snapshot.split('-');
  const version = `данные ${dd}.${mm}.${yy} · конфиг ${p.data_version.config_hash.slice(0, 8)}`;
  const sku = wrap(`Артикул WB ${p.sku}`, TYPE.sku.size, TYPE.sku.weight, contentW / 2, 1);
  let y = MARGIN + TYPE.sku.size;
  out.push(text(MARGIN, y, sku[0], TYPE.sku));
  out.push(text(W - MARGIN, y, version, TYPE.sku, 'end'));
  const head = wrap(p.findings[0]?.text ?? '', TYPE.headline.size, TYPE.headline.weight, contentW, TYPE.headline.lines);
  y += 52 - TYPE.headline.lh;
  for (const line of head) out.push(text(MARGIN, (y += TYPE.headline.lh), line, TYPE.headline));
  const panelTop = y + 24;

  // Низ: подпись и дополнительные факты, снизу вверх.
  const cap = wrap(p.caption, TYPE.caption.size, TYPE.caption.weight, contentW, TYPE.caption.lines);
  let base = H - MARGIN - (cap.length - 1) * TYPE.caption.lh;
  cap.forEach((line, i) => out.push(text(MARGIN, base + i * TYPE.caption.lh, line, TYPE.caption)));
  let top = base - TYPE.caption.size;
  const facts = p.findings.slice(1, 3).map((f) => wrap(f.text, TYPE.fact.size, TYPE.fact.weight, contentW, TYPE.fact.lines));
  for (const lines of facts.reverse()) {
    base = top - 18 - (lines.length - 1) * TYPE.fact.lh;
    lines.forEach((line, i) => out.push(text(MARGIN, base + i * TYPE.fact.lh, line, TYPE.fact)));
    top = base - TYPE.fact.size - 6;
  }
  const panelBottom = top - 18;

  // График.
  const s = p.series;
  const n = Math.max(s.length, 1);
  const values = s.filter((d) => d.status === 'observed').flatMap((d) => [d.price, d.basic]).filter((v): v is number => v != null);
  const tk = values.length ? ticks(Math.min(...values), Math.max(...values)) : [];
  const tickLabels = tk.map(rub);
  const plotL = MARGIN + 24 + Math.max(0, ...tickLabels.map((t) => measure(t, TYPE.small.size, 400))) + 14;
  const plotR = W - MARGIN - 24;
  const plotT = panelTop + 60;
  const plotB = panelBottom - 38;
  const step = (plotR - plotL) / n;
  const xi = (i: number) => plotL + (i + 0.5) * step;
  const [lo, hi] = [tk[0] ?? 0, tk[tk.length - 1] ?? 1];
  const yv = (v: number) => plotB - ((v - lo) / (hi - lo || 1)) * (plotB - plotT);

  const chart: string[] = [];
  const gaps = s.map((d, i) => (d.status === 'observed' ? -1 : i)).filter((i) => i >= 0);
  if (gaps.length)
    chart.push(
      `<g fill="${ink}" fill-opacity="${GAP_OPACITY}">${gaps.map((i) => `<rect x="${n1(plotL + i * step)}" y="${n1(plotT)}" width="${n1(step)}" height="${n1(plotB - plotT)}"/>`).join('')}</g>`,
    );
  const line = (key: 'price' | 'basic', color: string, width: number, extra: string) =>
    runs(s, key)
      .map((r) =>
        r.length === 1
          ? `<circle cx="${n1(xi(r[0].i))}" cy="${n1(yv(r[0].v))}" r="${width + 1}" fill="${color}"/>`
          : `<polyline points="${r.map((q) => `${n1(xi(q.i))},${n1(yv(q.v))}`).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round"${extra}/>`,
      )
      .join('');
  // Зачёркнутая поверх цены (при совпадении видны обе). У bg3 к bg2 контраст 1,4–2,2, поэтому под штрихами обводка ink.
  chart.push(line('price', ink, 4, ' stroke-linecap="round"'), line('basic', ink, 7, DASH), line('basic', bg3, 4, DASH));

  const axis: string[] = [];
  tk.forEach((v, i) => {
    axis.push(`<line x1="${n1(plotL)}" x2="${n1(plotR)}" y1="${n1(yv(v))}" y2="${n1(yv(v))}" stroke="${ink}" stroke-opacity="0.15"/>`);
    axis.push(text(plotL - 14, yv(v) + 6, tickLabels[i], TYPE.small, 'end'));
  });
  const every = Math.ceil(56 / step);
  s.forEach((d, i) => {
    const show = i === s.length - 1 || (i % every === 0 && s.length - 1 - i >= every);
    if (show) axis.push(text(xi(i), panelBottom - 14, ddmm(d.date), TYPE.small, 'middle'));
  });

  // Легенда в верхней строке плашки.
  const legend: string[] = [];
  let lx = MARGIN + 24;
  const ly = panelTop + 34;
  const item = (sample: string, label: string) => {
    legend.push(sample, text(lx + 40, ly, label, TYPE.small));
    lx += 40 + measure(label, TYPE.small.size, 400) + 32;
  };
  const sy = ly - 6;
  item(`<line x1="${lx}" x2="${lx + 30}" y1="${sy}" y2="${sy}" stroke="${ink}" stroke-width="4" stroke-linecap="round"/>`, 'цена');
  item(`<line x1="${lx}" x2="${lx + 30}" y1="${sy}" y2="${sy}" stroke="${ink}" stroke-width="7"${DASH}/><line x1="${lx}" x2="${lx + 30}" y1="${sy}" y2="${sy}" stroke="${bg3}" stroke-width="4"${DASH}/>`, 'зачёркнутая цена');
  if (gaps.length) item(`<rect x="${lx + 6}" y="${sy - 10}" width="18" height="20" fill="${ink}" fill-opacity="${GAP_OPACITY}"/>`, 'нет данных');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT_FAMILY}">`,
    `<rect width="${W}" height="${H}" fill="${bg1}"/>`,
    `<rect x="${MARGIN}" y="${n1(panelTop)}" width="${contentW}" height="${n1(panelBottom - panelTop)}" rx="16" fill="${bg2}"/>`,
    muted ? `<rect width="${W}" height="${H}" fill="${ink}" fill-opacity="${MUTE}"/>` : '',
    ...axis.filter((a) => a.startsWith('<line')),
    `<g${muted ? ' opacity="0.5"' : ''}>${chart.join('')}</g>`,
    `<g fill="${ink}">`,
    ...out,
    ...axis.filter((a) => a.startsWith('<text')),
    ...legend.filter((a) => a.startsWith('<text')),
    `</g>`,
    ...legend.filter((a) => !a.startsWith('<text')),
    `</svg>`,
  ]
    .filter(Boolean)
    .join('\n');
}
