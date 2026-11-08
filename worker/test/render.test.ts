import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { H, MARGIN, MUTE, TYPE, W, measure, renderCard, type Passport, type Scheme } from '../src/render.ts';

const { neutrals, schemes } = JSON.parse(readFileSync(new URL('../../config/schemes.json', import.meta.url), 'utf8')) as {
  neutrals: { ink: string; white: string };
  schemes: Scheme[];
};
const dir = new URL('fixtures/', import.meta.url);
const fixtures = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => [f.replace('.json', ''), JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as Passport] as const);
const cases = fixtures.flatMap(([name, p]) => schemes.map((s) => [name, s.id, p, s] as const));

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

type T = { x: number; y: number; size: number; weight: number; anchor: string; s: string };
const texts = (svg: string): T[] =>
  [...svg.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)" font-size="(\d+)" font-weight="(\d+)"[^>]*?(?: text-anchor="(\w+)")?>([^<]*)<\/text>/g)].map(
    (m) => ({ x: +m[1], y: +m[2], size: +m[3], weight: +m[4], anchor: m[5] ?? 'start', s: unesc(m[6]) }),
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
  for (const m of svg.matchAll(/height="([\d.-]+)"/g)) expect(+m[1]).toBeGreaterThan(0);
}

describe.each(cases)('%s / %s', (name, schemeId, p, scheme) => {
  const svg = renderCard(p, scheme, neutrals);

  it('снимок', async () => {
    await expect(svg).toMatchFileSnapshot(`__snapshots__/${name}-${schemeId}.svg`);
  });

  it('офлайн: без растра, внешних ссылок, шрифтов и скриптов', () => {
    const rest = svg.replace('xmlns="http://www.w3.org/2000/svg"', '');
    for (const bad of ['<image', 'http:', 'https:', '@font-face', '<script', 'href']) expect(rest).not.toContain(bad);
  });

  it('тексты паспорта на карточке', () => {
    for (const t of [...p.findings.slice(0, 3).map((f) => f.text), p.caption])
      for (const word of t.split(' ').filter(Boolean)) expect(svg).toContain(esc(word));
    expect(svg).toContain(`Артикул WB ${esc(p.sku)}`);
  });

  it('в пределах холста', () => inBounds(svg));

  it('фон — цвет фона схемы, цветов объектов и белого нет', () => {
    expect(svg).toContain(`<rect width="${W}" height="${H}" fill="${scheme.colors.bg1}"/>`);
    for (const r of ['obj1', 'obj2', 'obj3'] as const) expect(svg).not.toContain(scheme.colors[r]);
    expect(svg).not.toContain(neutrals.white);
  });
});

it('контраст ink к фонам ≥ 4.5 во всех схемах, в том числе на приглушённой карточке', () => {
  for (const s of schemes)
    for (const bg of [s.colors.bg1, s.colors.bg2, mix(neutrals.ink, s.colors.bg1, MUTE), mix(neutrals.ink, s.colors.bg2, MUTE)])
      expect(contrast(neutrals.ink, bg), `${s.id} ${bg}`).toBeGreaterThanOrEqual(4.5);
});

it('в render.ts нет литералов цвета', () => {
  const src = readFileSync(new URL('../src/render.ts', import.meta.url), 'utf8');
  expect(src).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  expect(src).not.toMatch(/\b(rgb|hsl)a?\(/i);
});

describe('длинные и короткие тексты', () => {
  const base = fixtures.find(([n]) => n === 'no_signal')![1];
  const long = 'Зачёркнутая цена менялась вместе с ценой, разница оставалась около 50 % ';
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

  it.each(schemes.map((s) => [s.id, s] as const))('длинные: лимиты строк и границы (%s)', (_, s) => {
    const svg = renderCard(longP, s, neutrals);
    const all = texts(svg);
    const head = all.filter((t) => t.size === TYPE.headline.size);
    const facts = all.filter((t) => t.size === TYPE.fact.size);
    const cap = all.filter((t) => t.size === TYPE.caption.size && t.x === MARGIN && t.y > 500);
    expect(head).toHaveLength(2);
    expect(head[1].s.endsWith('…')).toBe(true);
    expect(facts).toHaveLength(4);
    expect(cap).toHaveLength(2);
    expect(cap[1].s.endsWith('…')).toBe(true);
    expect(all.filter((t) => t.size === TYPE.sku.size)).toHaveLength(2); // артикул и версия данных
    expect(svg).not.toContain('четвёртый факт');
    inBounds(svg);
  });

  it('короткие: по одной строке', () => {
    const p = { ...base, sku: '1', findings: [{ code: 'NO_SIGNAL', text: 'Да' }, { code: 'NEAR_BASIC', text: 'Нет' }], caption: 'а' };
    const all = texts(renderCard(p, schemes[0], neutrals));
    expect(all.filter((t) => t.size === TYPE.headline.size).map((t) => t.s)).toEqual(['Да']);
    expect(all.filter((t) => t.size === TYPE.fact.size).map((t) => t.s)).toEqual(['Нет']);
    inBounds(renderCard(p, schemes[0], neutrals));
  });

  it('экранирование XML', () => {
    const svg = renderCard({ ...base, findings: [{ code: 'NO_SIGNAL', text: `a<b & "c" 'd'` }] }, schemes[0], neutrals);
    expect(svg).toContain('a&lt;b &amp; &quot;c&quot; &apos;d&apos;');
  });

  it('пропуски: полоса на каждый день без данных, линия рвётся', () => {
    const p = fixtures.find(([n]) => n === 'basic_raised')![1];
    const svg = renderCard(p, schemes[0], neutrals);
    const gaps = p.series.filter((d) => d.status !== 'observed').length;
    const band = svg.match(/<g fill="[^"]+" fill-opacity="[^"]+">(.*?)<\/g>/)![1];
    expect(band.match(/<rect /g)).toHaveLength(gaps);
    // один пропуск в 3 дня → 2 отрезка цены и 2 отрезка зачёркнутой (обводка + штрих)
    expect(svg.match(/<polyline /g)).toHaveLength(2 + 2 * 2);
    expect(svg).toContain('нет данных');
  });
});
