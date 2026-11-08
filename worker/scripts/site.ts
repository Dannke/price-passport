// Сборка статического сайта: паспорта site/p/*.json (их пишет `python -m passport export`) →
// site/card/<sku>-<scheme>.svg во всех схемах и site/card/<sku>.png в схеме source; плюс worker/public/* и schemes.json.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderCard, type Neutrals, type Passport, type Scheme } from '../src/render.ts';
import { toPng } from '../src/png.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const SCHEMES = join(root, '..', 'config', 'schemes.json');

export function buildSite(siteDir: string) {
  const t = performance.now();
  const cfg: { source: string; neutrals: Neutrals; schemes: Scheme[] } = JSON.parse(readFileSync(SCHEMES, 'utf8'));
  if (!cfg.schemes.some((s) => s.id === cfg.source)) throw new Error(`схема source «${cfg.source}» не найдена`);
  const card = join(siteDir, 'card');
  rmSync(card, { recursive: true, force: true });
  mkdirSync(card, { recursive: true });
  const names = readdirSync(join(siteDir, 'p')).filter((f) => f.endsWith('.json'));
  let files = 0;
  for (const f of names) {
    const p: Passport = JSON.parse(readFileSync(join(siteDir, 'p', f), 'utf8'));
    // sku идёт в имя файла: только цифры и совпадение с именем паспорта
    if (!/^\d+$/.test(p.sku) || f !== `${p.sku}.json`) throw new Error(`${f}: sku «${p.sku}» не годится для имени файла`);
    for (const s of cfg.schemes) {
      const svg = renderCard(p, s, cfg.neutrals);
      writeFileSync(join(card, `${p.sku}-${s.id}.svg`), svg);
      files++;
      if (s.id === cfg.source) {
        writeFileSync(join(card, `${p.sku}.png`), toPng(svg));
        files++;
      }
    }
  }
  cpSync(join(root, 'public'), siteDir, { recursive: true });
  cpSync(SCHEMES, join(siteDir, 'schemes.json'));
  return { passports: names.length, files, ms: performance.now() - t };
}

if (import.meta.main) {
  const dir = resolve(process.argv[2] ?? 'site');
  const r = buildSite(dir);
  console.log(`${dir}: ${r.passports} паспортов, ${r.files} файлов карточек, ${(r.ms / 1000).toFixed(1)} с`);
}
