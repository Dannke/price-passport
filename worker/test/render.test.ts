import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { H, MARGIN, MUTE, TYPE, W, measure, renderCard, type Palette, type Passport } from '../src/render.ts';

const { light } = JSON.parse(readFileSync(new URL('../../config/schemes.json', import.meta.url), 'utf8')) as { light: Palette };
const dir = new URL('fixtures/', import.meta.url);
const fixtures = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => [f.replace('.json', ''), JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as Passport] as const);

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const unesc = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

// WCAG 2.1: относительная яркость и контраст (по образцу svg-composer src/core/palette.ts)
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** Цвет a с непрозрачностью p поверх b. */
const mix = (a: string, b: string, p: number) =>
  '#' + rgb(a).map((v, i) => Math.round(v * p + rgb(b)[i] * (1 - p)).toString(16).padStart(2, '0')).join('');

type T = { x: number; y: number; size: number; weight: number; fill: string; anchor: string; s: string };
const texts = (svg: string): T[] =>
  [...svg.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)" font-size="(\d+)" font-weight="(\d+)" fill="(#[0-9a-f]+)"(?: text-anchor="(\w+)")?[^>]*>([^<]*)<\/text>/g)].map(
    (m) => ({ x: +m[1], y: +m[2], size: +m[3], weight: +m[4], fill: m[5], anchor: m[6] ?? 'start', s: unesc(m[7]) }),
  );

/** Оценочная ширина каждой строки и все точки графика — внутри холста с полями. */
function inBounds(svg: string) {
  const all = texts(svg);
  expect(all.length).toBe((svg.match(/<text /g) ?? []).length);
  for (const t of all) {
    const w = measure(t.s, t.size, t.weight);
    const left = t.anchor === 'start' ? t.x : t.anchor === 'middle' ? t.x - w / 2 : t.x - w;
    expect(left, t.s).toBeGreaterThanOrEqual(MARGIN);
    expect(left + w, t.s).toBeLessThanOrEqual(W - MARGIN);
    expect(t.y - t.size, t.s).toBeGreaterThanOrEqual(MARGIN);
    expect(t.y, t.s).toBeLessThanOrEqual(H - MARGIN);
  }
  for (const m of svg.matchAll(/points="([^"]+)"/g))
    for (const pt of m[1].split(' ')) {
      const [x, y] = pt.split(',').map(Number);
      expect(x > MARGIN && x < W - MARGIN && y > MARGIN && y < H - MARGIN, pt).toBe(true);
    }
  for (const m of svg.matchAll(/(?:width|height)="([\d.-]+)"/g)) expect(+m[1]).toBeGreaterThan(0);
}

describe.each(fixtures)('%s', (name, p) => {
  const svg = renderCard(p, light);

  it('снимок', async () => {
    await expect(svg).toMatchFileSnapshot(`__snapshots__/${name}.svg`);
  });

  it('офлайн: без растра, внешних ссылок, шрифтов и скриптов', () => {
    const rest = svg.replace('xmlns="http://www.w3.org/2000/svg"', '');
    for (const bad of ['<image', 'http:', 'https:', '@font-face', '<script', 'href']) expect(rest).not.toContain(bad);
  });

  it('тексты паспорта на карточке', () => {
    for (const t of [...p.findings.slice(0, 3).map((f) => f.text), p.caption])
      for (const word of t.split(' ').filter(Boolean)) expect(svg).toContain(esc(word));
    expect(svg).toContain(`Артикул WB ${esc(p.sku)}`);
    expect(svg).toContain(`${p.window.observed_days} из ${p.window.of_days} дней`);
  });

  it('в пределах холста', () => inBounds(svg));

  it('фон — band, все цвета — из палитры', () => {
    expect(svg).toContain(`<rect width="${W}" height="${H}" fill="${light.band}"/>`);
    const used = new Set([...svg.matchAll(/(?:fill|stroke)="(#[0-9a-f]+)"/gi)].map((m) => m[1]));
    for (const c of used) expect(Object.values(light), c).toContain(c);
  });

  it('данные для интерактива: слои и геометрия графика', () => {
    for (const g of ['g-gaps', 'g-hl', 'g-area', 'g-price', 'g-basic', 'g-days']) expect(svg).toContain(`class="${g}"`);
    const m = svg.match(/<g class="plot" data-l="([\d.]+)" data-step="([\d.]+)" data-n="(\d+)" data-t="(\d+)" data-b="([\d.]+)" data-lo="([\d.]+)" data-hi="([\d.]+)"/);
    expect(m, 'атрибуты .plot').not.toBeNull();
    expect(+m![3]).toBe(p.series.length);
  });
});

it('контраст текста ≥ 4.5 на всех фонах карточки, в том числе приглушённой', () => {
  const grounds = [light.band, light.surface, mix(light.ink, light.band, MUTE), mix(light.ink, light.surface, MUTE)];
  for (const bg of grounds) {
    expect(contrast(light.ink, bg), `ink на ${bg}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(light.ink2, bg), `ink2 на ${bg}`).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(light.accent, light.surface), 'accent на surface').toBeGreaterThanOrEqual(4.5);
  expect(contrast(light.surface, light.ink), 'surface на ink').toBeGreaterThanOrEqual(4.5);
  // тексты карточек: каждый цвет текста — из проверенных выше
  for (const [, p] of fixtures) for (const t of texts(renderCard(p, light))) expect([light.ink, light.ink2, light.accent, light.surface]).toContain(t.fill);
});

it('в render.ts нет литералов цвета', () => {
  const src = readFileSync(new URL('../src/render.ts', import.meta.url), 'utf8');
  expect(src).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  expect(src).not.toMatch(/\b(rgb|hsl)a?\(/i);
});

describe('отметки фактов', () => {
  const get = (n: string) => fixtures.find(([f]) => f === n)![1];

  it('BASIC_RAISED: дни роста зачёркнутой и подпись с ценами', () => {
    const p = get('basic_raised');
    const a = p.series.find((d) => d.date === p.features.basic_raise_from)!;
    const b = p.series.find((d) => d.date === p.features.basic_raise_to)!;
    const hl = renderCard(p, light).match(/<g class="g-hl">(.*?)<\/g>/)![1];
    expect(unesc(hl)).toContain(`с ${a.basic!.toLocaleString('ru-RU').replace(/\s/g, ' ')} ₽ до ${b.basic!.toLocaleString('ru-RU').replace(/\s/g, ' ')} ₽`);
  });

  it('PRICE_BELOW_NORMAL: линия медианы окна', () => {
    const p = get('price_below_normal');
    expect(renderCard(p, light)).toContain('медиана');
  });

  it('у остальных кодов отметки нет', () => {
    for (const n of ['no_signal', 'near_basic', 'basic_follows_price']) expect(renderCard(get(n), light)).toContain('<g class="g-hl"></g>');
  });
});

describe('длинные и короткие тексты', () => {
  const base = fixtures.find(([n]) => n === 'no_signal')![1];
  const long = 'Зачёркнутая цена менялась вместе с ценой, разница оставалась около 50 % ';
  const longP: Passport = {
    ...base,
    sku: '9'.repeat(200),
    findings: [
      { code: 'NO_SIGNAL', text: long.repeat(6) + 'Сверхдлинноесловобезпробеловкотороеневлезаетвстроку'.repeat(4) },
      { code: 'PRICE_BELOW_NORMAL', text: long.repeat(5) },
      { code: 'NEAR_BASIC', text: long.repeat(5) },
      { code: 'BASIC_RAISED', text: 'четвёртый факт не выводится' },
    ],
    caption: base.caption.repeat(5),
    series: base.series.map((d, i) => ({ ...d, price: d.price && d.price * 1000 + i * 12345.67, basic: d.basic && d.basic * 1000 })),
  };

  it('длинные: лимиты строк и границы', () => {
    const svg = renderCard(longP, light);
    const all = texts(svg);
    const head = all.filter((t) => t.size === TYPE.headline.size);
    const facts = all.filter((t) => t.size === TYPE.fact.size && t.weight === TYPE.fact.weight);
    const cap = all.filter((t) => t.size === TYPE.caption.size && t.x === MARGIN && t.y > 560);
    expect(head).toHaveLength(TYPE.headline.lines);
    expect(head.at(-1)!.s.endsWith('…')).toBe(true);
    expect(facts).toHaveLength(2);
    for (const f of facts) expect(f.s.endsWith('…')).toBe(true);
    expect(cap).toHaveLength(1); // два факта → подпись в одну строку
    expect(cap[0].s.endsWith('…')).toBe(true);
    expect(all.filter((t) => t.s.includes('Артикул WB'))).toHaveLength(1);
    expect(svg).not.toContain('четвёртый факт');
    inBounds(svg);
  });

  it('короткие: по одной строке', () => {
    const p = { ...base, sku: '1', findings: [{ code: 'NO_SIGNAL', text: 'Да' }, { code: 'NEAR_BASIC', text: 'Нет' }], caption: 'а' };
    const all = texts(renderCard(p, light));
    expect(all.filter((t) => t.size === TYPE.headline.size).map((t) => t.s)).toEqual(['Да']);
    expect(all.filter((t) => t.size === TYPE.fact.size && t.weight === TYPE.fact.weight).map((t) => t.s)).toEqual(['Нет']);
    inBounds(renderCard(p, light));
  });

  it('экранирование XML', () => {
    const svg = renderCard({ ...base, findings: [{ code: 'NO_SIGNAL', text: `a<b & "c" 'd'` }] }, light);
    expect(svg).toContain('a&lt;b &amp; &quot;c&quot; &apos;d&apos;');
  });

  it('пропуски: штриховка на каждую серию, метка на каждый день, линия рвётся', () => {
    const p = fixtures.find(([n]) => n === 'basic_raised')![1];
    const svg = renderCard(p, light);
    const gapDays = p.series.filter((d) => d.status !== 'observed').length;
    const gaps = svg.match(/<g class="g-gaps">(.*?)<\/g>/)![1];
    expect(gaps.match(/<rect /g)).toHaveLength(1); // один пропуск подряд в 3 дня
    expect(svg.match(/<g class="g-days">(.*?)<\/g>/)![1].match(/url\(#gap\)/g)).toHaveLength(gapDays);
    // 2 отрезка цены и 2 отрезка зачёркнутой
    expect(svg.match(/<polyline /g)).toHaveLength(2 + 2);
    expect(svg).toContain('нет данных');
  });

  it('нет наблюдений в окне — карточка без графика, но с подписью', () => {
    const p = { ...base, series: base.series.map((d) => ({ ...d, status: 'no_run', price: null, basic: null })) };
    const svg = renderCard(p, light);
    expect(svg).toContain('нет наблюдений в окне');
    expect(svg).not.toContain('<polyline');
    inBounds(svg);
  });
});
