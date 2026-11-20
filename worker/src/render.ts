// Карточка паспорта SKU 1200×630: чистая функция «паспорт + палитра → SVG», без ввода-вывода.
// Цвета — только роли палитры light из config/schemes.json (одна палитра сайта и карточки, решение 08.11.2026);
// формулировки вердикта и подпись — только из паспорта, в коде — лишь нейтральные подписи элементов
// (артикул, легенда, версия, цены и даты из ряда).
// Классы групп (g-price, g-basic, …) и data-атрибуты .plot нужны странице для интерактива; в файле они ни на что не влияют.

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
  features: Record<string, number | string | null>;
  data_version: { snapshot: string; config_hash: string };
}
/** Роли палитры, которые использует карточка (полный список — в config/schemes.json). */
export interface Palette {
  band: string;
  band2: string;
  surface: string;
  ink: string;
  ink2: string;
  line: string;
  accent: string;
  strike: string;
  gap: string;
}

export const W = 1200;
export const H = 630;
export const MARGIN = 48;
/** Непрозрачность слоя ink поверх приглушённой карточки (INSUFFICIENT_DATA). */
export const MUTE = 0.1;
export const FONT_FAMILY = "Onest, 'Segoe UI', Arial, sans-serif";
const DASH = '14 9';

/** Кегли и лимиты строк. */
export const TYPE = {
  brand: { size: 20, weight: 800 },
  sku: { size: 17, weight: 400 },
  version: { size: 14, weight: 400 },
  headline: { size: 36, weight: 800, lines: 3, lh: 42 },
  chip: { size: 15, weight: 600 },
  label: { size: 14, weight: 400 },
  old: { size: 34, weight: 600 },
  now: { size: 56, weight: 800 },
  small: { size: 13, weight: 400 },
  end: { size: 15, weight: 800 },
  fact: { size: 17, weight: 600, lh: 24 },
  caption: { size: 14, weight: 400, lines: 2, lh: 19 },
} as const;

// Раскладка по вертикали: шапка 48–240, плашка графика с 256 до фактов и подписи, они — до H − MARGIN.
const PRICE = { x: 760, y: 88, w: 392, h: 152 };
const PANEL_Y = 256;
const PLOT_T = 340;
/** От низа области графика до низа плашки: подписи дат и полоса дней. */
const PLOT_FOOT = 62;

// Оценка ширины символа в долях кегля, с запасом относительно метрик Onest.
const NARROW = new Set("  .,:;!|'()[]iIjlft1");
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
  [...text].reduce((s, c) => s + charEm(c), 0) * size * (weight >= 800 ? 1.08 : weight >= 600 ? 1.02 : 1);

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
  const last = [...kept[maxLines - 1]];
  while (last.length && !fits(`${last.join('').trimEnd()}…`)) last.pop();
  kept[maxLines - 1] = `${last.join('').trimEnd()}…`;
  return kept;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const n1 = (v: number) => Math.round(v * 10) / 10;
/** 18990 → «18 990 ₽» с неразрывными пробелами. */
export const rub = (v: number) => `${Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ₽`;
/** 2026-10-13 → 13.10 */
export const ddmm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const dmy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

const text = (x: number, y: number, s: string, t: { size: number; weight: number }, fill: string, anchor = 'start', extra = '') =>
  `<text x="${n1(x)}" y="${n1(y)}" font-size="${t.size}" font-weight="${t.weight}" fill="${fill}"${anchor === 'start' ? '' : ` text-anchor="${anchor}"`}${extra}>${esc(s)}</text>`;

const NICE = [1, 2, 2.5, 5, 10];
/** 2–5 «круглых» делений, накрывающих [lo, hi]. */
export function ticks(lo: number, hi: number): number[] {
  const span = hi > lo ? hi - lo : Math.max(hi * 0.2, 1);
  const mag = 10 ** Math.floor(Math.log10(span / 2));
  for (const k of [...NICE.map((m) => m * mag), ...NICE.map((m) => m * mag * 10)]) {
    const a = Math.max(0, Math.floor(lo / k) * k);
    let b = Math.ceil(hi / k) * k;
    if (b === a) b = a + k;
    if ((b - a) / k <= 4) return Array.from({ length: Math.round((b - a) / k) + 1 }, (_, i) => a + i * k);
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

export function renderCard(p: Passport, c: Palette): string {
  const muted = p.headline === 'INSUFFICIENT_DATA';
  const s = p.series;
  const n = Math.max(s.length, 1);
  const obs = s.filter((d) => d.status === 'observed' && d.price != null && d.basic != null);
  const last = obs[obs.length - 1];
  const bg: string[] = [`<rect width="${W}" height="${H}" fill="${c.band}"/>`];
  const fg: string[] = [];

  // Шапка: знак, артикул, справа версия данных и конфига (SPEC: «версия указана на карточке»).
  bg.push(
    `<rect x="${MARGIN}" y="44" width="28" height="28" rx="7" fill="${c.band2}"/>`,
    `<line x1="${MARGIN + 5}" y1="63" x2="${MARGIN + 23}" y2="53" stroke="${c.ink}" stroke-width="3" stroke-linecap="round"/>`,
  );
  const brandX = MARGIN + 40;
  fg.push(text(brandX, 68, 'Паспорт цены', TYPE.brand, c.ink, 'start', ' letter-spacing="-0.4"'));
  const skuX = brandX + measure('Паспорт цены', TYPE.brand.size, TYPE.brand.weight) + 10;
  const version = `данные ${dmy(p.data_version.snapshot)} · конфиг ${p.data_version.config_hash.slice(0, 8)}`;
  const verW = measure(version, TYPE.version.size, TYPE.version.weight);
  fg.push(text(skuX, 68, wrap(`· Артикул WB ${p.sku}`, TYPE.sku.size, TYPE.sku.weight, W - MARGIN - verW - 24 - skuX, 1)[0], TYPE.sku, c.ink2));
  fg.push(text(W - MARGIN, 68, version, TYPE.version, c.ink2, 'end'));

  // Заголовок-вердикт слева, «ценник» последнего дня справа.
  const head = wrap(p.findings[0]?.text ?? '', TYPE.headline.size, TYPE.headline.weight, PRICE.x - MARGIN - 32, TYPE.headline.lines);
  head.forEach((line, i) => fg.push(text(MARGIN, 122 + i * TYPE.headline.lh, line, TYPE.headline, c.ink, 'start', ' letter-spacing="-1"')));
  bg.push(`<rect x="${PRICE.x}" y="${PRICE.y}" width="${PRICE.w}" height="${PRICE.h}" rx="24" fill="${c.surface}"/>`);
  const px = PRICE.x + 28;
  const pr = PRICE.x + PRICE.w - 28;
  if (last) {
    const old = rub(last.basic!);
    const now = rub(last.price!);
    const oldW = measure(old, TYPE.old.size, TYPE.old.weight);
    const nowSize = Math.min(TYPE.now.size, Math.floor((pr - px) / measure(now, 1, TYPE.now.weight)));
    fg.push(
      text(px, PRICE.y + 30, `последний день с данными · ${ddmm(last.date)}`, TYPE.label, c.ink2),
      text(pr, PRICE.y + 70, `${Math.floor((last.price! / last.basic!) * 100)} % от зачёркнутой`, { size: 14, weight: 600 }, c.ink, 'end'),
      text(px, PRICE.y + 74, old, TYPE.old, c.ink2),
      `<line x1="${px - 6}" y1="${PRICE.y + 68}" x2="${n1(px + oldW + 6)}" y2="${PRICE.y + 58}" stroke="${c.strike}" stroke-width="5" stroke-linecap="round"/>`,
      text(px, PRICE.y + 134, now, { size: nowSize, weight: TYPE.now.weight }, c.ink, 'start', ' letter-spacing="-1.5"'),
    );
  } else fg.push(text(px, PRICE.y + 84, 'нет наблюдений в окне', { size: 20, weight: 600 }, c.ink2));

  // Низ: подпись (до 2 строк) и дополнительные факты (до 2, по строке), снизу вверх; плашка графика — до них.
  const facts = p.findings.slice(1, 3);
  const cap = wrap(p.caption, TYPE.caption.size, TYPE.caption.weight, W - 2 * MARGIN, facts.length > 1 ? 1 : TYPE.caption.lines);
  let base = H - MARGIN - (cap.length - 1) * TYPE.caption.lh;
  cap.forEach((l, i) => fg.push(text(MARGIN, base + i * TYPE.caption.lh, l, TYPE.caption, c.ink2)));
  base -= TYPE.caption.size + 10;
  for (const f of [...facts].reverse()) {
    fg.push(text(MARGIN, base, wrap(f.text, TYPE.fact.size, TYPE.fact.weight, W - 2 * MARGIN, 1)[0], TYPE.fact, c.ink));
    base -= TYPE.fact.lh;
  }
  const panelB = base + (facts.length ? TYPE.fact.lh - TYPE.fact.size - 14 : 0);
  const PLOT = { t: PLOT_T, b: panelB - PLOT_FOOT };

  // Плашка графика: легенда и чипы окна в верхней строке.
  bg.push(`<rect x="${MARGIN}" y="${PANEL_Y}" width="${W - 2 * MARGIN}" height="${n1(panelB - PANEL_Y)}" rx="24" fill="${c.surface}"/>`);
  const hasGaps = s.some((d) => d.status !== 'observed');
  const pat = `<pattern id="gap" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="${c.gap}" stroke-opacity="0.6" stroke-width="2.5"/></pattern>`;
  let lx = MARGIN + 28;
  const ly = PANEL_Y + 34;
  const legendItem = (sample: string, label: string) => {
    fg.push(sample, text(lx + 36, ly, label, TYPE.label, c.ink));
    lx += 36 + measure(label, TYPE.label.size, TYPE.label.weight) + 24;
  };
  const sy = ly - 5;
  legendItem(`<line x1="${lx}" x2="${lx + 26}" y1="${sy}" y2="${sy}" stroke="${c.ink}" stroke-width="5" stroke-linecap="round"/>`, 'цена');
  legendItem(`<line x1="${lx}" x2="${lx + 28}" y1="${sy}" y2="${sy}" stroke="${c.accent}" stroke-width="4.5" stroke-dasharray="9 5"/>`, 'зачёркнутая');
  legendItem(`<rect x="${lx}" y="${sy - 8}" width="26" height="16" rx="4" fill="${c.band}"/>`, 'разрыв');
  if (hasGaps) legendItem(`<rect x="${lx + 4}" y="${sy - 9}" width="18" height="18" rx="4" fill="url(#gap)" stroke="${c.gap}" stroke-opacity="0.5"/>`, 'нет данных');
  const chips = [`${p.window.observed_days} из ${p.window.of_days} дней`, `${ddmm(p.window.from)}–${ddmm(p.window.to)}`, 'панель WB'];
  let cx = W - MARGIN - 28;
  for (const [i, t] of [...chips.entries()].reverse()) {
    const ty = { size: TYPE.chip.size, weight: i ? 400 : TYPE.chip.weight };
    const w = measure(t, ty.size, ty.weight) + 24;
    cx -= w;
    if (cx < lx) break; // ponytail: чипы не влезли рядом с легендой — оставшиеся опускаются; период и дни есть в подписи
    bg.push(`<rect x="${n1(cx)}" y="${PANEL_Y + 16}" width="${n1(w)}" height="28" rx="14" fill="${c.band}"/>`);
    fg.push(text(cx + 12, PANEL_Y + 35, t, ty, c.ink));
    cx -= 8;
  }

  // График.
  const median = p.headline === 'PRICE_BELOW_NORMAL' && typeof p.features.median_price === 'number' ? p.features.median_price : null;
  // Шкала — по всем значениям, которые рисуются: и по дню с ценой без зачёркнутой.
  const values = s.filter((d) => d.status === 'observed').flatMap((d) => [d.price, d.basic]).filter((v): v is number => v != null).concat(median ?? []);
  const tk = values.length ? ticks(Math.min(...values), Math.max(...values)) : [0, 1];
  const tickW = Math.max(...tk.map((v) => measure(rub(v), TYPE.label.size, TYPE.label.weight)));
  const endW = last ? Math.max(measure(rub(last.price!), TYPE.end.size, TYPE.end.weight), measure(rub(last.basic!), TYPE.end.size, 600)) : 0;
  const plotL = MARGIN + 28 + tickW + 12;
  const plotR = W - MARGIN - 28 - endW - 14;
  const step = (plotR - plotL) / n;
  const xi = (i: number) => plotL + (i + 0.5) * step;
  const [lo, hi] = [tk[0], tk[tk.length - 1]];
  const yv = (v: number) => PLOT.b - ((v - lo) / (hi - lo || 1)) * (PLOT.b - PLOT.t);

  const axis: string[] = [];
  tk.forEach((v) => {
    axis.push(`<line x1="${n1(plotL)}" x2="${n1(plotR)}" y1="${n1(yv(v))}" y2="${n1(yv(v))}" stroke="${c.line}"/>`);
    fg.push(text(plotL - 12, yv(v) + 5, rub(v), TYPE.label, c.ink2, 'end'));
  });
  s.forEach((d, i) => {
    if (i % 2 === 0 || i === s.length - 1) fg.push(text(xi(i), PLOT.b + 22, ddmm(d.date), TYPE.small, c.ink2, 'middle'));
  });

  const chart: string[] = [];
  // Пропуски: штриховка на всю высоту, подпись — над серией не короче ~3 дней.
  const gapRuns: { a: number; b: number }[] = [];
  s.forEach((d, i) => {
    if (d.status === 'observed') return;
    const g = gapRuns[gapRuns.length - 1];
    if (g && g.b === i - 1) g.b = i;
    else gapRuns.push({ a: i, b: i });
  });
  chart.push(
    `<g class="g-gaps">${gapRuns
      .map((g) => {
        const w = (g.b - g.a + 1) * step;
        const r = `<rect x="${n1(plotL + g.a * step + 1)}" y="${PLOT.t - 6}" width="${n1(w - 2)}" height="${PLOT.b - PLOT.t + 6}" rx="6" fill="url(#gap)"/>`;
        return w >= 96 ? r + text(plotL + (g.a + (g.b - g.a + 1) / 2) * step, PLOT.t + 14, 'нет данных', TYPE.small, c.ink2, 'middle') : r;
      })
      .join('')}</g>`,
  );
  // Отметка факта: дни роста зачёркнутой (BASIC_RAISED) или медиана окна (PRICE_BELOW_NORMAL).
  let hl = '';
  if (p.headline === 'BASIC_RAISED') {
    const ia = s.findIndex((d) => d.date === p.features.basic_raise_from);
    const ib = s.findIndex((d) => d.date === p.features.basic_raise_to);
    if (ia >= 0 && ib >= ia && s[ia].basic != null && s[ib].basic != null) {
      const xa = plotL + ia * step + 3;
      const xb = plotL + (ib + 1) * step - 3;
      const lab = `с ${rub(s[ia].basic!)} до ${rub(s[ib].basic!)}`;
      const lw = measure(lab, TYPE.small.size, 600) + 16;
      const mid = Math.min(Math.max((xa + xb) / 2, plotL + lw / 2), plotR - lw / 2);
      hl =
        `<rect x="${n1(xa)}" y="${PLOT.t - 6}" width="${n1(xb - xa)}" height="${PLOT.b - PLOT.t + 6}" rx="8" fill="${c.strike}" fill-opacity="0.12"/>` +
        `<line x1="${n1(xa)}" x2="${n1(xb)}" y1="${PLOT.t - 6}" y2="${PLOT.t - 6}" stroke="${c.strike}" stroke-width="3" stroke-linecap="round"/>` +
        `<rect x="${n1(mid - lw / 2)}" y="${PLOT.t - 32}" width="${n1(lw)}" height="22" rx="11" fill="${c.ink}"/>` +
        text(mid, PLOT.t - 16.5, lab, { size: TYPE.small.size, weight: 600 }, c.surface, 'middle');
    }
  }
  // Подпись медианы — плашкой поверх заливки и линий, иначе разрыв её закрывает.
  let medianLabel = '';
  if (median != null) {
    hl = `<line x1="${n1(plotL)}" x2="${n1(plotR)}" y1="${n1(yv(median))}" y2="${n1(yv(median))}" stroke="${c.ink}" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round"/>`;
    const lab = `медиана ${rub(median)}`;
    const lw = measure(lab, TYPE.small.size, 600) + 16;
    const ym = yv(median);
    medianLabel =
      `<rect x="${n1(plotL + 4)}" y="${n1(ym - 11)}" width="${n1(lw)}" height="22" rx="11" fill="${c.ink}"/>` +
      text(plotL + 4 + lw / 2, ym + 4.5, lab, { size: TYPE.small.size, weight: 600 }, c.surface, 'middle');
  }
  chart.push(`<g class="g-hl">${hl}</g>`);
  // Разрыв между зачёркнутой и ценой — только по отрезкам подряд наблюдённых дней.
  const priceRuns = runs(s, 'price');
  chart.push(
    `<g class="g-area" clip-path="url(#reveal)">${priceRuns
      .filter((r) => r.length > 1)
      .map((r) => {
        const top = r.map((q) => `${n1(xi(q.i))},${n1(yv(s[q.i].basic ?? q.v))}`);
        const bottom = [...r].reverse().map((q) => `${n1(xi(q.i))},${n1(yv(q.v))}`);
        return `<polygon points="${[...top, ...bottom].join(' ')}" fill="${c.band}"/>`;
      })
      .join('')}</g>`,
  );
  const line = (key: 'price' | 'basic', color: string, width: number, dash?: string) =>
    runs(s, key)
      .map((r) =>
        r.length === 1
          ? `<circle cx="${n1(xi(r[0].i))}" cy="${n1(yv(r[0].v))}" r="${width}" fill="${color}"/>`
          : `<polyline points="${r.map((q) => `${n1(xi(q.i))},${n1(yv(q.v))}`).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="${dash ? 'butt' : 'round'}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`,
      )
      .join('');
  // Зачёркнутая поверх цены: при совпадении видны обе.
  chart.push(`<g class="g-price" clip-path="url(#reveal)">${line('price', c.ink, 5)}</g>`, `<g class="g-basic" clip-path="url(#reveal)">${line('basic', c.accent, 4.5, DASH)}</g>`);
  if (medianLabel) chart.push(`<g class="g-hl">${medianLabel}</g>`);
  if (last) {
    const i = s.indexOf(last);
    const yp = yv(last.price!);
    let yb = yv(last.basic!);
    if (Math.abs(yb - yp) < 20) yb = yp - 20;
    chart.push(
      `<g class="g-end"><circle cx="${n1(xi(i))}" cy="${n1(yp)}" r="6" fill="${c.ink}"/>` +
        text(xi(i) + 14, yp + 5, rub(last.price!), TYPE.end, c.ink) +
        text(xi(i) + 14, yb + 5, rub(last.basic!), { size: TYPE.end.size, weight: 600 }, c.accent) +
        `</g>`,
    );
  }
  // Полоса дней окна: «N из M» в виде меток.
  const days = s
    .map((d, i) => `<rect x="${n1(plotL + i * step + 3)}" y="${PLOT.b + 32}" width="${n1(step - 6)}" height="10" rx="3" fill="${d.status === 'observed' ? c.ink : 'url(#gap)'}"/>`)
    .join('');

  const plotData = [
    ['l', plotL],
    ['step', step],
    ['n', n],
    ['t', PLOT_T],
    ['b', PLOT.b],
    ['lo', lo],
    ['hi', hi],
  ]
    .map(([k, v]) => ` data-${k}="${n1(v as number)}"`)
    .join('');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT_FAMILY}">`,
    `<defs>${pat}<clipPath id="reveal"><rect class="rev" x="${n1(plotL - 8)}" y="0" width="${n1(W - MARGIN - plotL + 8)}" height="${H}"/></clipPath></defs>`,
    ...bg,
    ...axis,
    `<g class="plot"${plotData}${muted ? ' opacity="0.5"' : ''}>${chart.join('')}</g>`,
    `<g class="g-days">${days}</g>`,
    muted ? `<rect width="${W}" height="${H}" fill="${c.ink}" fill-opacity="${MUTE}"/>` : '',
    ...fg,
    `</svg>`,
  ]
    .filter(Boolean)
    .join('\n');
}
