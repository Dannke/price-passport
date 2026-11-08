// Рендер всех фикстур во всех схемах в worker/out/*.svg|png и среднее время на карточку.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { renderCard, type Passport } from '../src/render.ts';
import { toPng } from '../src/png.ts';

const root = new URL('../', import.meta.url);
const { neutrals, schemes } = JSON.parse(readFileSync(new URL('../config/schemes.json', root), 'utf8'));
const dir = new URL('test/fixtures/', root);
mkdirSync(new URL('out/', root), { recursive: true });

let tSvg = 0;
let tPng = 0;
let count = 0;
for (const f of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
  const p: Passport = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
  for (const s of schemes) {
    const name = `${f.replace('.json', '')}-${s.id}`;
    let t = performance.now();
    const svg = renderCard(p, s, neutrals);
    tSvg += performance.now() - t;
    t = performance.now();
    const png = toPng(svg);
    tPng += performance.now() - t;
    writeFileSync(new URL(`out/${name}.svg`, root), svg);
    writeFileSync(new URL(`out/${name}.png`, root), png);
    count++;
  }
}
console.log(`${count} карточек; SVG ${(tSvg / count).toFixed(2)} мс, PNG ${(tPng / count).toFixed(1)} мс в среднем`);
