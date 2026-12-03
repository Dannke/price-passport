import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildSite, colorsCss } from '../scripts/site.ts';
import { parseSku, subscriptionHref } from '../public/sku.js';
import type { Passport } from '../src/render.ts';

const cfg = JSON.parse(readFileSync(new URL('../../config/schemes.json', import.meta.url), 'utf8'));
const fixtures = new URL('fixtures/', import.meta.url);
const pub = new URL('../public/', import.meta.url);

describe('parseSku', () => {
  it.each([
    ['123456789', '123456789'],
    [' 1234 ', '1234'],
    ['123456789012', '123456789012'],
    ['https://www.wildberries.ru/catalog/123456789/detail.aspx', '123456789'],
    ['https://www.wildberries.ru/catalog/123456789/detail.aspx?size=987654', '123456789'],
    ['www.wildberries.ru/catalog/123456789/detail.aspx', '123456789'],
    ['wildberries.ru/catalog/5555/', '5555'],
    ['https://wb.ru/catalog/123456789/detail.aspx', '123456789'],
    ['http://www.wildberries.ru/catalog/123456789?targetUrl=GP', '123456789'],
  ])('%s → %s', (input, sku) => expect(parseSku(input)).toBe(sku));

  it.each([
    '', 'abc', '123', '1234567890123', '12 345', '-12345', '1234.5',
    'https://www.wildberries.ru/catalog/123/detail.aspx',
    'https://www.wildberries.ru/catalog/1234567890123/detail.aspx',
    'https://example.com/catalog/123456789/detail.aspx',
    'https://wildberries.ru.example.com/catalog/123456789/',
    'https://www.wildberries.ru/brands/123456789',
    'https://www.wildberries.ru/catalog/123456789abc/detail.aspx',
  ])('мусор: %j → null', (input) => expect(parseSku(input)).toBeNull());
});

describe('buildSite', () => {
  const site = mkdtempSync(join(tmpdir(), 'pp-site-'));
  afterAll(() => rmSync(site, { recursive: true, force: true }));
  const passports: Passport[] = readdirSync(fixtures).filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(new URL(f, fixtures), 'utf8')));
  mkdirSync(join(site, 'p'));
  for (const p of passports) writeFileSync(join(site, 'p', `${p.sku}.json`), JSON.stringify(p));
  // index.json в формате export; подписи кодов здесь — сами коды, тексты не сочиняем
  const codes = [...new Set(passports.map((p) => p.headline))];
  writeFileSync(join(site, 'index.json'), JSON.stringify({
    schema_version: '1', snapshot: passports[0].data_version.snapshot, config_hash: passports[0].data_version.config_hash,
    region: '-365341', codes: Object.fromEntries(codes.map((c) => [c, c])),
    examples: passports.slice(0, 4).map((p) => p.sku),
    skus: Object.fromEntries(passports.map((p) => [p.sku, [p.headline, 'cases']])),
    categories: { cases: { label: 'cases', total: passports.length,
      counts: Object.fromEntries(codes.map((c) => [c, passports.filter((p) => p.headline === c).length])),
      examples: passports.slice(0, 3).map((p) => p.sku) } },
  }));
  mkdirSync(join(site, 'card'));
  writeFileSync(join(site, 'card', 'stale-old.svg'), '<svg/>');
  const r = buildSite(site, 'PriceFixtureBot');
  const cards = readdirSync(join(site, 'card'));

  it('на SKU ровно один SVG и один PNG в палитре light', () => {
    expect(r.passports).toBe(passports.length);
    for (const p of passports) {
      expect(cards.filter((f) => f.startsWith(`${p.sku}.`)).sort()).toEqual([`${p.sku}.png`, `${p.sku}.svg`]);
      expect(readFileSync(join(site, 'card', `${p.sku}.svg`), 'utf8')).toContain(`fill="${cfg.light.band}"`);
    }
    expect(cards.length).toBe(passports.length * 2);
    expect(r.files).toBe(cards.length);
  });

  it('card/ очищена от старых файлов', () => expect(cards).not.toContain('stale-old.svg'));

  it('публикует только адрес бота и добавляет артикул в безопасную ссылку', () => {
    const config = JSON.parse(readFileSync(join(site, 'subscription-config.json'), 'utf8'));
    expect(config).toEqual({ bot: 'https://t.me/PriceFixtureBot' });
    expect(subscriptionHref('409934662', config.bot))
      .toBe('https://t.me/PriceFixtureBot?start=wb_409934662');
    expect(subscriptionHref('409934662', 'https://t.me.example.org/PriceFixtureBot')).toBeNull();
    expect(subscriptionHref('409934662', null)).toBeNull();
    expect(readdirSync(site)).not.toContain('subscriptions.sqlite');
  });

  it('public, colors.css и шрифты на месте; schemes.json не публикуется', () => {
    for (const f of readdirSync(pub)) expect(readFileSync(join(site, f))).toEqual(readFileSync(new URL(f, pub)));
    expect(readFileSync(join(site, 'colors.css'), 'utf8')).toBe(colorsCss(cfg));
    for (const w of [400, 600, 800]) expect(existsSync(join(site, 'fonts', `Onest-${w}.ttf`))).toBe(true);
    expect(existsSync(join(site, 'schemes.json'))).toBe(false);
    expect(existsSync(join(site, 'index.json'))).toBe(true);
  });

  it('colors.css: все роли light и dark, плохой цвет — ошибка', () => {
    const css = colorsCss(cfg);
    for (const [k, v] of Object.entries(cfg.light)) expect(css).toContain(`--${k}:${v}`);
    for (const [k, v] of Object.entries(cfg.dark)) expect(css).toContain(`--${k}:${v}`);
    expect(() => colorsCss({ light: cfg.light, dark: { ...cfg.dark, ink: 'red' } })).toThrow(/dark\.ink/);
  });

  it('sku с не-цифрами в имени файла отклоняется', () => {
    const bad = mkdtempSync(join(tmpdir(), 'pp-bad-'));
    cpSync(join(site, 'p'), join(bad, 'p'), { recursive: true });
    writeFileSync(join(bad, 'p', '..x.json'), JSON.stringify({ ...passports[0], sku: '..x' }));
    expect(() => buildSite(bad)).toThrow(/sku/);
    rmSync(bad, { recursive: true, force: true });
  });
});

describe('public/', () => {
  const files = readdirSync(pub).map((f) => [f, readFileSync(new URL(f, pub), 'utf8')] as const);
  // Разрешены только пример ссылки WB в подсказке формата и пространство имён SVG (не сетевой адрес).
  const EXAMPLE = 'https://www.wildberries.ru/catalog/123456789/detail.aspx';
  const SVGNS = 'http://www.w3.org/2000/svg';

  it.each(files)('%s: нет внешних адресов', (_, text) => {
    expect(text.split(EXAMPLE).join('').split(SVGNS).join('').match(/https?:\/\/|\/\/[\w-]+\.[\w.-]+\//g)).toBeNull();
    expect(text).not.toMatch(/@import|<link[^>]+href="(?!(?:colors|style)\.css")|src="(?!app\.js")[^"]*"/);
  });

  it.each(files)('%s: нет запрещённых слов', (_, text) => {
    // слова из кодов символов, как в tests/test_passport.py, чтобы их не было в самом тесте
    const banned = [[1092, 1077, 1081, 1082], [1086, 1073, 1084, 1072, 1085], [1085, 1072, 1082, 1088, 1091, 1090, 1082]]
      .map((c) => String.fromCharCode(...c));
    expect(text).not.toMatch(new RegExp(banned.join('|'), 'i'));
  });

  it('контраст текста страницы ≥ 4.5 в обеих темах', () => {
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const lum = (hex: string) => {
      const [r, g, b] = rgb(hex).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    for (const [theme, c] of Object.entries(cfg) as [string, Record<string, string>][]) {
      if (theme.startsWith('_')) continue;
      // текст и ссылки на фонах страницы; кнопки: surface на ink, accentInk на accent; подсказка: surface на ink
      for (const bg of [c.surface, c.band, c.soft]) {
        expect(contrast(c.ink, bg), `${theme} ink/${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.ink2, bg), `${theme} ink2/${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(c.accent, c.surface), `${theme} accent`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.accentInk, c.accent), `${theme} accentInk`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.surface, c.ink), `${theme} surface/ink`).toBeGreaterThanOrEqual(4.5);
    }
    // style.css берёт цвета только из переменных, литералов цвета нет
    expect(readFileSync(new URL('style.css', pub), 'utf8')).not.toMatch(/#[0-9a-f]{3,8}|rgb\(|hsl\(/i);
  });
});
