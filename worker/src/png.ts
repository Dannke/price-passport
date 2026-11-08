// PNG из SVG через @resvg/resvg-js (нативный модуль Node). Шрифты только из worker/fonts, системные не грузятся.
// ponytail: это прототип для Node; в Worker нужен @resvg/resvg-wasm и шрифт из бандла — отдельный шаг.
import { Resvg } from '@resvg/resvg-js';
import { fileURLToPath } from 'node:url';

export const FONTS = ['Onest-400.ttf', 'Onest-600.ttf', 'Onest-800.ttf'].map((f) => fileURLToPath(new URL(`../fonts/${f}`, import.meta.url)));

export function toPng(svg: string): Uint8Array {
  const r = new Resvg(svg, { font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'Onest' } });
  return r.render().asPng();
}
