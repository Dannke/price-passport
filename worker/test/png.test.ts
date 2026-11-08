import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Resvg } from '@resvg/resvg-js';
import { measure, renderCard, type Passport } from '../src/render.ts';
import { FONTS, toPng } from '../src/png.ts';

const { light } = JSON.parse(readFileSync(new URL('../../config/schemes.json', import.meta.url), 'utf8'));
const p: Passport = JSON.parse(readFileSync(new URL('fixtures/basic_raised.json', import.meta.url), 'utf8'));
const svg = renderCard(p, light);
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

it('PNG 1200×630', () => {
  const png = Buffer.from(toPng(svg));
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR');
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
});

it('шрифт нашёлся: текст рисуется, начертания 400, 600 и 800 различаются', () => {
  const png = toPng(svg);
  expect(same(png, toPng(svg.replace(/<text[^>]*>[^<]*<\/text>/g, '')))).toBe(false);
  expect(same(png, toPng(svg.replace(/font-weight="600"/g, 'font-weight="400"')))).toBe(false);
  expect(same(png, toPng(svg.replace(/font-weight="800"/g, 'font-weight="600"')))).toBe(false);
});

it('оценка ширины строки не меньше реальной ширины в Onest', () => {
  const samples = [
    ...p.findings.map((f) => f.text),
    p.caption,
    'Зачёркнутая цена менялась вместе с ценой, разница оставалась около 50 %',
    'МШЩЖЮФЫ ШИРОКИЕ ЗАГЛАВНЫЕ шщжюмфы',
    '1 000 000 ₽ 99 999 ₽ 13.10',
    'Артикул WB 123456789',
    'Паспорт цены · последний день · 37 % от зачёркнутой',
  ];
  for (const w of [400, 600, 800])
    for (const s of samples) {
      const one = `<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="100"><text x="0" y="60" font-size="40" font-weight="${w}" font-family="Onest">${s}</text></svg>`;
      const box = new Resvg(one, { font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'Onest' } }).getBBox();
      expect(measure(s, 40, w), `${w} ${s}`).toBeGreaterThanOrEqual(box!.width);
    }
});
