// Сборка статического сайта: паспорта site/p/*.json (их пишет `python -m passport export`) →
// site/card/<sku>.svg и site/card/<sku>.png в одной палитре; плюс worker/public/*, colors.css из config/schemes.json
// и шрифты worker/fonts/ (страница и карточка на одном Onest, без внешних адресов).
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderCard, type Palette, type Passport } from '../src/render.ts';
import { toPng } from '../src/png.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const SCHEMES = join(root, '..', 'config', 'schemes.json');

type Colors = Record<string, string>;
const HEX = /^#[0-9a-f]{6}$/i;

/** Переменные CSS страницы: light — по умолчанию, dark — при тёмной теме системы. */
export function colorsCss(cfg: { light: Colors; dark: Colors }): string {
  const keys = Object.keys(cfg.light);
  for (const [theme, colors] of [['light', cfg.light], ['dark', cfg.dark]] as const)
    for (const k of keys) if (!HEX.test(colors[k] ?? '')) throw new Error(`schemes.json: ${theme}.${k} — не цвет #rrggbb`);
  const vars = (c: Colors) => keys.map((k) => `--${k}:${c[k]}`).join(';');
  return [
    '/* Сгенерировано scripts/site.ts из config/schemes.json — не править вручную. */',
    `:root{${vars(cfg.light)};color-scheme:light}`,
    `@media (prefers-color-scheme: dark){:root{${vars(cfg.dark)};color-scheme:dark}}`,
    '',
  ].join('\n');
}

export function buildSite(siteDir: string, username = process.env.PASSPORT_SUBSCRIPTIONS_BOT_USERNAME) {
  if (username && !/^[A-Za-z][A-Za-z0-9_]{3,28}bot$/i.test(username)) {
    throw new Error('Некорректное публичное имя бота подписок');
  }
  const t = performance.now();
  const cfg: { light: Palette & Colors; dark: Colors } = JSON.parse(readFileSync(SCHEMES, 'utf8'));
  const css = colorsCss(cfg);
  const card = join(siteDir, 'card');
  rmSync(card, { recursive: true, force: true });
  mkdirSync(card, { recursive: true });
  const names = readdirSync(join(siteDir, 'p')).filter((f) => f.endsWith('.json'));
  let files = 0;
  for (const f of names) {
    const p: Passport = JSON.parse(readFileSync(join(siteDir, 'p', f), 'utf8'));
    // sku идёт в имя файла: только цифры и совпадение с именем паспорта
    if (!/^\d+$/.test(p.sku) || f !== `${p.sku}.json`) throw new Error(`${f}: sku «${p.sku}» не годится для имени файла`);
    const svg = renderCard(p, cfg.light);
    writeFileSync(join(card, `${p.sku}.svg`), svg);
    writeFileSync(join(card, `${p.sku}.png`), toPng(svg));
    files += 2;
  }
  cpSync(join(root, 'public'), siteDir, { recursive: true });
  writeFileSync(join(siteDir, 'subscription-config.json'), JSON.stringify({
    bot: username ? `https://t.me/${username}` : null,
  }));
  rmSync(join(siteDir, 'schemes.json'), { force: true }); // остаток сборок с тремя схемами
  writeFileSync(join(siteDir, 'colors.css'), css);
  cpSync(join(root, 'fonts'), join(siteDir, 'fonts'), { recursive: true });
  return { passports: names.length, files, ms: performance.now() - t };
}

if (import.meta.main) {
  const dir = resolve(process.argv[2] ?? 'site');
  const r = buildSite(dir);
  console.log(`${dir}: ${r.passports} паспортов, ${r.files} файлов карточек, ${(r.ms / 1000).toFixed(1)} с`);
}
