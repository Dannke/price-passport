// Страница поиска и страница SKU. Только относительные пути: index.json, schemes.json, p/, card/.
// Тексты вердиктов — из паспорта и индекса; здесь только подписи интерфейса.
import { parseSku } from './sku.js';

// SPEC, «Состояния и ошибки»: данные устарели, если больше 3 дней без обновления.
const STALE_DAYS = 3;

/**
 * @typedef {{label: string, total: number, counts: Record<string, number>, examples: string[]}} Category
 * @typedef {{schema_version: string, snapshot: string, config_hash: string, region: string,
 *   codes: Record<string, string>, code_order: string[], period: {from: string, to: string}, examples: string[], skus: Record<string, [string, string]>,
 *   categories: Record<string, Category>}} Index
 * @typedef {{id: string, name: string, colors: Record<string, string>}} Scheme
 * @typedef {{source: string, neutrals: Record<string, string>, schemes: Scheme[]}} Schemes
 * @typedef {{code: string, text: string, evidence: Record<string, number | string | null>}} Finding
 * @typedef {{sku: string, category: string, findings: Finding[], caption: string,
 *   features: Record<string, number | string | null>, context: {gap_percentile_in_category: number | null},
 *   source: {panel: string, region: string}, data_version: {snapshot: string, config_hash: string}}} Passport
 */

const main = /** @type {HTMLElement} */ (document.getElementById('main'));

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Record<string, string | number>} [attrs]
 * @param {(Node | string)[]} kids
 * @returns {HTMLElementTagNameMap[K]}
 */
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  e.append(...kids);
  return e;
}

/** @param {string} iso */
const dmy = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** @param {string} url */
async function fetchJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

/** Цвета страницы — роли схемы source из schemes.json. @param {Schemes} cfg */
function applyColors(cfg) {
  const s = cfg.schemes.find((x) => x.id === cfg.source);
  const vars = { ink: cfg.neutrals.ink, white: cfg.neutrals.white, bg1: s?.colors.bg1 };
  for (const [k, v] of Object.entries(vars)) if (v) document.documentElement.style.setProperty(`--${k}`, v);
}

/** @param {string} [bad] неразобранный ввод */
function search(bad) {
  const tpl = /** @type {HTMLTemplateElement} */ (document.getElementById('search'));
  const form = /** @type {HTMLFormElement} */ (tpl.content.firstElementChild?.cloneNode(true));
  if (bad !== undefined) {
    const input = /** @type {HTMLInputElement} */ (form.querySelector('input'));
    input.value = bad;
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', 'sku-error sku-hint');
    form.querySelector('.row')?.after(
      el('p', { id: 'sku-error', class: 'error', role: 'alert' },
        'Не удалось распознать артикул. Введите число из 4–12 цифр или ссылку на карточку товара WB.'),
    );
  }
  return form;
}

/** @param {string} sku @param {Index} index */
const skuLink = (sku, index) => {
  const code = index.skus[sku]?.[0];
  return el('a', { href: `?sku=${sku}` }, `Артикул ${sku}`, code ? ` — ${index.codes[code] ?? code}` : '');
};

/** @param {Index} index */
function categoryList(index) {
  return el('ul', {}, ...Object.entries(index.categories).map(([key, c]) =>
    el('li', {}, el('a', { href: `./#cat-${key}` }, c.label), ': ',
      ...c.examples.flatMap((s, i) => [i ? ', ' : '', skuLink(s, index)]))));
}

/** @param {Index} index @param {string} [bad] */
function home(index, bad) {
  const codes = index.code_order; // порядок приоритета, а не алфавит
  const n = Object.keys(index.categories).length;
  main.append(
    el('h1', {}, 'Паспорт цены'),
    el('p', {}, `Проверяет, подтверждает ли история цен скидку, которую показывает Wildberries. `
      + `Считается по панели наблюдений из ${n} категорий; это не оценка продавца.`),
    search(bad),
    el('p', {}, `Данные наблюдений: ${dmy(index.period.from)}–${dmy(index.period.to)}, обновлено ${dmy(index.snapshot)}, регион ${index.region}.`),
    el('h2', {}, 'Примеры'),
    el('ul', {}, ...index.examples.map((s) => el('li', {}, skuLink(s, index)))),
    el('h2', { id: 'summary' }, 'Сводка по категориям'),
    el('div', { class: 'scroll', role: 'region', 'aria-labelledby': 'summary', tabindex: 0 },
      el('table', {},
        el('thead', {}, el('tr', {},
          el('th', { scope: 'col' }, 'Категория'), el('th', { scope: 'col' }, 'Всего SKU'),
          ...codes.map((c) => el('th', { scope: 'col' }, index.codes[c])))),
        el('tbody', {}, ...Object.entries(index.categories).map(([key, c]) =>
          el('tr', { id: `cat-${key}` },
            el('th', { scope: 'row' }, c.label), el('td', { class: 'num' }, String(c.total)),
            ...codes.map((code) => el('td', { class: 'num' }, String(c.counts[code] ?? 0))))))),
    ),
  );
  if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
}

/** @param {Index} index @param {string} sku */
function missing(index, sku) {
  document.title = 'Товар не наблюдается — Паспорт цены';
  main.append(
    el('h1', {}, 'Товар не наблюдается'),
    el('p', {}, `Артикула ${sku} нет в панели. Панель — выборка товаров из нескольких категорий, а не вся площадка. `
      + 'Категории панели и примеры:'),
    categoryList(index),
    el('h2', {}, 'Проверить другой товар'),
    search(),
  );
}

/** @param {Record<string, number | string | null>} obj @param {string} caption */
const kvTable = (obj, caption) =>
  el('div', { class: 'scroll' },
    el('table', {}, el('caption', {}, caption),
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Ключ'), el('th', { scope: 'col' }, 'Значение'))),
      el('tbody', {}, ...Object.entries(obj).map(([k, v]) =>
        el('tr', {}, el('th', { scope: 'row' }, el('code', {}, k)), el('td', {}, v === null ? '—' : String(v)))))));

/** @param {Index} index @param {Schemes} cfg @param {Passport} p */
function skuPage(index, cfg, p) {
  const title = p.findings[0].text;
  const cat = index.categories[p.category];
  const source = cfg.schemes.find((s) => s.id === cfg.source) ?? cfg.schemes[0];
  document.title = `${title} — Паспорт цены`;

  const img = el('img', { alt: title, width: 1200, height: 630 });
  const svgLink = el('a', { class: 'button' }, 'Скачать SVG');
  /** @param {string} id */
  const setScheme = (id) => {
    img.src = `card/${p.sku}-${id}.svg`;
    svgLink.href = img.src;
    svgLink.download = `${p.sku}-${id}.svg`;
  };
  setScheme(source.id);

  const radios = cfg.schemes.map((s) => {
    const r = el('input', { type: 'radio', name: 'scheme', value: s.id });
    r.checked = s.id === source.id;
    r.addEventListener('change', () => setScheme(s.id));
    return el('label', {}, r, ` ${s.name}`);
  });

  const status = el('p', { class: 'status', 'aria-live': 'polite' });
  const copy = el('button', { type: 'button' }, 'Копировать ссылку');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      status.textContent = 'Ссылка скопирована.';
    } catch {
      // нет доступа к буферу (не https, запрет браузера): показать ссылку для ручного копирования
      const input = el('input', { type: 'text', readonly: '', value: location.href, 'aria-label': 'Ссылка на страницу' });
      status.replaceChildren('Скопируйте ссылку вручную: ', input);
      input.select();
    }
  });

  const pct = p.context.gap_percentile_in_category;
  main.append(
    el('h1', {}, title),
    el('p', {}, `Артикул WB ${p.sku}`, cat ? ` · категория «${cat.label}»` : ''),
    el('figure', {}, img, el('figcaption', {}, p.caption)),
    el('fieldset', { class: 'schemes' }, el('legend', {}, 'Цветовая схема карточки'), ...radios),
    ...(p.findings.length > 1
      ? [el('h2', {}, 'Ещё факты'), el('ul', {}, ...p.findings.slice(1).map((f) => el('li', {}, f.text)))]
      : []),
    el('div', { class: 'row actions' },
      svgLink,
      el('a', { class: 'button', href: `card/${p.sku}.png`, download: `${p.sku}.png` }, 'Скачать PNG'),
      copy),
    el('p', { class: 'hint' }, `PNG — только в схеме по умолчанию («${source.name}»).`),
    status,
    el('h2', {}, 'Положение в категории'),
    el('p', {}, pct === null
      ? 'Положение в категории: мало данных для сравнения.'
      : `Положение в категории: перцентиль глубины разрыва ${pct}.`),
    el('p', {}, el('a', { href: `./#cat-${p.category}` }, cat ? `Сводка по категории «${cat.label}»` : 'Сводка по категориям')),
    el('details', {},
      el('summary', {}, 'Как считали'),
      el('h3', {}, 'Признаки ряда'),
      kvTable(p.features, 'Признаки (features)'),
      el('h3', {}, 'Факты: значения и пороги'),
      ...p.findings.flatMap((f) => [el('p', {}, f.text), kvTable(f.evidence, `Данные факта ${f.code} (evidence)`)]),
      el('p', {}, `Версия конфига (config_hash): `, el('code', {}, p.data_version.config_hash),
        `; срез данных: ${dmy(p.data_version.snapshot)}; источник: панель ${p.source.panel}, регион ${p.source.region}.`)),
    el('h2', {}, 'Проверить другой товар'),
    search(),
  );
}

/** @param {Index} index */
function staleBanner(index) {
  const days = (Date.now() - Date.parse(index.snapshot)) / 864e5;
  if (days > STALE_DAYS) main.append(el('p', { class: 'stale', role: 'status' }, `Последнее обновление ${dmy(index.snapshot)}.`));
}

async function start() {
  /** @type {[Index, Schemes]} */
  const [index, cfg] = await Promise.all([fetchJson('index.json'), fetchJson('schemes.json')]);
  applyColors(cfg);
  main.replaceChildren();
  staleBanner(index);
  const raw = new URLSearchParams(location.search).get('sku')?.trim() ?? '';
  if (!raw) return home(index);
  const sku = parseSku(raw);
  if (!sku) return home(index, raw);
  if (sku !== raw) history.replaceState(null, '', `?sku=${sku}`);
  if (!Object.hasOwn(index.skus, sku)) return missing(index, sku);
  skuPage(index, cfg, await fetchJson(`p/${sku}.json`));
}

start().catch((e) => {
  main.replaceChildren(el('p', { role: 'alert' }, `Не удалось загрузить данные: ${e instanceof Error ? e.message : e}`));
});
