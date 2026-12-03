// Главная и страница SKU. Только относительные пути: index.json, p/, card/.
// Тексты вердиктов — из паспорта и индекса; здесь только подписи интерфейса. Цвета — переменные colors.css.
// Карточка на странице — тот же SVG, что скачивается; интерактив (перекрестье, подсказка, слои) добавляется поверх.
import { parseSku, subscriptionHref } from './sku.js';

// SPEC, «Состояния и ошибки»: данные устарели, если больше 3 дней без обновления.
const STALE_DAYS = 3;
// Причины пропуска дня (day_status в analytics.sku_daily_wb); прочие — коды ошибок сбора.
/** @type {Record<string, string>} */
const STATUS = {
  observed: 'есть наблюдение',
  unavailable: 'товара не было в наличии',
  not_found: 'товар не найден на площадке',
  not_collected: 'прогон был, товар не собран',
  no_run: 'прогон не стартовал',
};
// Группы кодов для сводки по категориям.
const MARKED = ['BASIC_RAISED', 'BASIC_FOLLOWS_PRICE', 'PRICE_BELOW_NORMAL', 'NEAR_BASIC'];
const NO_DATA = ['INSUFFICIENT_DATA', 'DELISTED'];
const SVGNS = 'http://www.w3.org/2000/svg';
/** Причина, почему у дня нет пары цен. @param {Day} d */
const why = (d) => (d.status === 'observed' ? 'нет зачёркнутой цены' : STATUS[d.status] ?? `ошибка сбора (${d.status})`);
/** Доля цены от зачёркнутой, вниз до целого: 0,946 не выглядит как 95 %. @param {number} price @param {number} basic */
const share = (price, basic) => `${Math.floor((price / basic) * 100)} %`;

/**
 * @typedef {{label: string, total: number, counts: Record<string, number>, examples: string[]}} Category
 * @typedef {{schema_version: string, snapshot: string, config_hash: string, region: string,
 *   codes: Record<string, string>, code_order: string[], period: {from: string, to: string}, examples: string[], skus: Record<string, [string, string]>,
 *   categories: Record<string, Category>}} Index
 * @typedef {{date: string, status: string, price: number | null, basic: number | null}} Day
 * @typedef {{code: string, text: string, evidence: Record<string, number | string | null>}} Finding
 * @typedef {{sku: string, category: string, headline: string, findings: Finding[], caption: string, series: Day[],
 *   window: {from: string, to: string, observed_days: number, of_days: number},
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
/** @param {string} iso */
const dm = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
/** @param {number} n */
const rub = (n) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ₽`;
/** @param {number} n @param {[string, string, string]} forms */
const plural = (n, [one, few, many]) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
/** @param {Day} d */
const observed = (d) => d.status === 'observed' && d.price != null && d.basic != null;
/** @param {string} sku */
const skuHref = (sku) => `?sku=${sku}`;

/** @param {string} url */
async function fetchJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

/** @param {string} id @param {string} [bad] неразобранный ввод */
function search(id, bad) {
  const input = el('input', { id, name: 'sku', type: 'text', inputmode: 'url', autocomplete: 'off', required: '',
    placeholder: 'Артикул или ссылка на товар WB', 'aria-describedby': `${id}-hint` });
  const form = el('form', { class: 'search', action: './', method: 'get' },
    el('label', { for: id }, 'Артикул или ссылка WB'), input, el('button', { class: 'btn', type: 'submit' }, 'Проверить скидку'));
  const hint = el('p', { id: `${id}-hint`, class: 'hint' }, 'Например, 123456789 или https://www.wildberries.ru/catalog/123456789/detail.aspx');
  if (bad !== undefined) {
    input.value = bad;
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', `${id}-err ${id}-hint`);
    form.append(el('p', { id: `${id}-err`, class: 'error', role: 'alert' },
      'Не удалось распознать артикул. Введите число из 4–12 цифр или ссылку на карточку товара WB.'));
  }
  return el('div', {}, form, hint);
}

/** Мини-график: пропуск — штриховка у основания, линия через него не идёт. @param {Passport} p */
function spark(p, w = 260, h = 70) {
  const s = p.series;
  const vals = s.filter(observed).flatMap((d) => [/** @type {number} */ (d.price), /** @type {number} */ (d.basic)]);
  const box = el('div', { class: 'spark' });
  if (!vals.length) return box;
  const lo = Math.min(...vals), hi = Math.max(...vals), pad = 6, base = h - 8;
  const x = (/** @type {number} */ i) => pad + (i * (w - 2 * pad)) / Math.max(s.length - 1, 1);
  const y = (/** @type {number} */ v) => (hi === lo ? base / 2 : base - pad - ((v - lo) * (base - 2 * pad)) / (hi - lo));
  const r1 = (/** @type {number} */ v) => Math.round(v * 10) / 10;
  /** @param {'price' | 'basic'} k */
  const path = (k) => {
    let d = '', pen = false;
    s.forEach((day, i) => {
      if (!observed(day)) { pen = false; return; }
      const next = i + 1 < s.length && observed(s[i + 1]);
      d += pen ? `L${r1(x(i))} ${r1(y(/** @type {number} */ (day[k])))}` : `M${r1(x(i))} ${r1(y(/** @type {number} */ (day[k])))}${next ? '' : 'h0.1'}`;
      pen = true;
    });
    return d;
  };
  const cw = (w - 2 * pad) / Math.max(s.length - 1, 1);
  const marks = s.map((d, i) => `<rect x="${r1(x(i) - cw / 2 + 1)}" y="${h - 5}" width="${r1(cw - 2)}" height="5" rx="1.5" class="${observed(d) ? 'mk' : 'mk gap'}"/>`).join('');
  box.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Цена и зачёркнутая цена по дням, ${Number(p.window.observed_days)} из ${Number(p.window.of_days)} дней с данными">
    <defs><pattern id="sh" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="4" stroke="var(--gap)" stroke-width="1.6"/></pattern></defs>
    <style>.mk{fill:var(--ink2);fill-opacity:.35}.mk.gap{fill:url(#sh);fill-opacity:1}</style>${marks}
    <path class="sp-basic" d="${path('basic')}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-dasharray="4 4" stroke-linecap="round"/>
    <path class="sp-price" pathLength="1" d="${path('price')}" fill="none" stroke="var(--ink)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return box;
}

const legend = () => el('div', { class: 'legend', 'aria-hidden': 'true' },
  el('span', {}, el('i', { class: 'sw price' }), 'цена'), el('span', {}, el('i', { class: 'sw basic' }), 'зачёркнутая цена'),
  el('span', {}, el('i', { class: 'sw gaps' }), 'день без данных'));

/** «Ценник» на главной: рост зачёркнутой у примера с BASIC_RAISED, иначе последний день любого примера. @param {Passport[]} ps */
function priceTag(ps) {
  const raised = ps.find((p) => p.headline === 'BASIC_RAISED');
  const pick = raised ?? ps.find((p) => p.series.some(observed));
  if (!pick) return null;
  const s = pick.series;
  const a = raised && s.find((d) => d.date === raised.features.basic_raise_from && observed(d));
  const b = raised ? s.find((d) => d.date === raised.features.basic_raise_to && observed(d)) : [...s].reverse().find(observed);
  if (!b) return null;
  const tag = el('a', { class: 'tag-price fade d1', href: skuHref(pick.sku), 'aria-label': `Пример из панели: артикул ${pick.sku}, открыть паспорт` },
    el('span', { class: 'lab' }, `Панель WB · артикул ${pick.sku} · ${dmy(b.date)}`),
    el('div', { class: 'pair num' }, el('span', { class: 'old' }, rub(/** @type {number} */ (b.basic)), el('i', { class: 'strike', 'aria-hidden': 'true' })),
      el('span', { class: 'now' }, rub(/** @type {number} */ (b.price)))));
  if (a) tag.append(el('div', { class: 'facts3 num' },
    el('div', {}, `зачёркнутая ${dm(a.date)}`, el('b', {}, rub(/** @type {number} */ (a.basic)))),
    el('div', {}, `зачёркнутая ${dm(b.date)}`, el('b', { class: 'up' }, rub(/** @type {number} */ (b.basic)))),
    el('div', {}, `цена ${dm(a.date)} → ${dm(b.date)}`, el('b', {}, `${rub(/** @type {number} */ (a.price))} → ${rub(/** @type {number} */ (b.price))}`))));
  else tag.append(el('p', { class: 'hint' }, `Цена ${share(/** @type {number} */ (b.price), /** @type {number} */ (b.basic))} от зачёркнутой.`));
  return tag;
}

/** @param {Index} index */
function categoryBars(index) {
  const rows = Object.entries(index.categories).map(([key, c]) => {
    const g = (/** @type {string[]} */ codes) => codes.reduce((s, k) => s + (c.counts[k] ?? 0), 0);
    const [x, z] = [g(MARKED), g(NO_DATA)];
    const y = c.total - x - z;
    const pc = (/** @type {number} */ v) => `width:${c.total ? (v / c.total) * 100 : 0}%`;
    return el('div', { class: 'bar-row', id: `cat-${key}` }, el('span', {}, c.label),
      el('div', { class: 'bar', role: 'img', 'aria-label': `${x} с отметкой, ${y} без существенных изменений, ${z} мало данных или недоступны` },
        el('span', { class: 's1', style: pc(x) }), el('span', { class: 's2', style: pc(y) }), el('span', { class: 's3', style: pc(z) })),
      el('b', { class: 'num' }, `${x} из ${c.total}`));
  });
  const codes = index.code_order;
  const table = el('div', { class: 'scroll', role: 'region', 'aria-labelledby': 'cats-table', tabindex: 0 },
    el('table', {}, el('caption', { id: 'cats-table' }, 'Число товаров с каждым вердиктом'),
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Категория'), el('th', { scope: 'col', class: 'num' }, 'Всего'),
        ...codes.map((c) => el('th', { scope: 'col', class: 'num' }, index.codes[c] ?? c)))),
      el('tbody', {}, ...Object.values(index.categories).map((c) => el('tr', {}, el('th', { scope: 'row' }, c.label),
        el('td', { class: 'num' }, String(c.total)), ...codes.map((k) => el('td', { class: 'num' }, String(c.counts[k] ?? 0))))))));
  return [el('div', { class: 'bars' }, ...rows),
    el('div', { class: 'keys' }, el('span', {}, el('i', { class: 's1' }), 'есть отметка'), el('span', {}, el('i', { class: 's2' }), 'существенных изменений нет'),
      el('span', {}, el('i', { class: 's3' }), 'мало данных или недоступен')),
    el('details', {}, el('summary', {}, 'Таблица по вердиктам'), table)];
}

/** @param {Index} index @param {string} [bad] */
async function home(index, bad) {
  const ncat = Object.keys(index.categories).length;
  const examples = el('div', { class: 'examples' });
  const heroRight = el('div', {});
  main.append(
    el('section', { class: 'hero' }, el('div', { class: 'wrap' },
      el('div', { class: 'fade' }, el('h1', {}, 'От какой цены считается скидка на Wildberries?'),
        el('p', { class: 'lead' }, 'Проверяем по ежедневной истории, подтверждает ли она зачёркнутую цену. Вставьте ссылку или артикул.'),
        search('sku', bad),
        el('p', { class: 'hint' }, `Наблюдения ${dmy(index.period.from)}–${dmy(index.period.to)}, обновлено ${dmy(index.snapshot)}, регион ${index.region}. `
          + `Панель из ${ncat} ${plural(ncat, ['категории', 'категорий', 'категорий'])}; это не оценка продавца.`)),
      heroRight)),
    // Цифра разведки октябрьских данных (CLAUDE.md, «Состояние данных на 08.11.2026»), не пересчитывается при выгрузке.
    el('section', { class: 'sec' }, el('div', { class: 'wrap stat' },
      el('div', { class: 'big num' }, '94', el('small', {}, ' %')),
      el('div', {}, el('p', {}, 'товаров панели ни разу не стоили 95 % зачёркнутой цены или больше.'),
        el('p', { class: 'src' }, '1 029 из 1 098 товаров с 7 и более днями наблюдений, 13–30.10.2026, панель WB. '
          + 'Поэтому сам разрыв с зачёркнутой ценой мало что говорит: важнее, как она менялась.')))),
    el('section', { class: 'sec', id: 'ex' }, el('div', { class: 'wrap' }, el('h2', { class: 'h2' }, 'Что видно по истории'),
      el('p', { class: 'lead' }, 'Товары из панели. Полоса под графиком — дни окна; штриховка — день без данных.'), legend(), examples)),
    el('section', { class: 'sec', id: 'cats' }, el('div', { class: 'wrap' }, el('h2', { class: 'h2' }, 'Категории панели'),
      el('p', { class: 'lead' }, `Доля товаров с отметкой — зачёркнутая цена выросла, менялась вместе с ценой, цена у зачёркнутой или ниже медианы окна — на срезе ${dmy(index.snapshot)}. Панель — выборка товаров, а не вся площадка.`),
      ...categoryBars(index))),
  );
  if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  // Примеры подгружаются после того, как страница уже видна.
  const ps = (await Promise.all(index.examples.slice(0, 4).map((s) => fetchJson(`p/${s}.json`).catch(() => null)))).filter(Boolean);
  const tag = priceTag(/** @type {Passport[]} */ (ps));
  if (tag) heroRight.replaceWith(tag);
  examples.append(...ps.map((p, i) => el('a', { class: `ex fade d${i}`, href: skuHref(p.sku) },
    el('span', { class: 'tag' }, index.codes[p.headline] ?? p.headline), el('h3', {}, p.findings[0].text), spark(p),
    el('span', { class: 'meta' }, `${p.window.observed_days} из ${p.window.of_days} дней · ${dm(p.window.from)}–${dm(p.window.to)} · панель WB · `
      + `${index.categories[p.category]?.label ?? p.category} · артикул ${p.sku}`))));
}

/** @param {Index} index @param {string} sku */
function missing(index, sku) {
  document.title = 'Товар не наблюдается — Паспорт цены';
  main.append(el('section', { class: 'sku-h' }, el('div', { class: 'wrap' },
    el('h1', {}, 'Товар не наблюдается'),
    el('p', { class: 'cap' }, `Артикула ${sku} нет в панели. Панель — выборка товаров из нескольких категорий, а не вся площадка. Категории панели и примеры:`))),
  el('section', { class: 'sec' }, el('div', { class: 'wrap' },
    el('ul', {}, ...Object.values(index.categories).map((c) => el('li', {}, `${c.label}: `,
      ...c.examples.flatMap((s, i) => [i ? ', ' : '', el('a', { href: skuHref(s) }, `артикул ${s}`)])))),
    el('h2', { class: 'h2' }, 'Проверить другой товар'), search('sku'))));
}

/** @param {Record<string, number | string | null>} obj @param {string} caption */
const kvTable = (obj, caption) =>
  el('div', { class: 'scroll' }, el('table', {}, el('caption', {}, caption),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Ключ'), el('th', { scope: 'col' }, 'Значение'))),
    el('tbody', {}, ...Object.entries(obj).map(([k, v]) => el('tr', {}, el('th', { scope: 'row' }, el('code', {}, k)), el('td', {}, v === null ? '—' : String(v)))))));

/** @param {Passport} p */
function days(p) {
  const n = String(p.series.length);
  return el('div', {},
    el('div', { class: 'days', style: `--n:${n}`, role: 'img', 'aria-label': `${p.window.observed_days} из ${p.window.of_days} дней с наблюдениями` },
      ...p.series.map((d) => el('div', { class: observed(d) ? 'd' : 'd gap', title: `${dm(d.date)}: ${observed(d) ? STATUS.observed : why(d)}` }))),
    el('div', { class: 'days-l', style: `--n:${n}`, 'aria-hidden': 'true' }, ...p.series.map((d, i) => el('span', {}, i % 2 === 0 ? d.date.slice(8, 10) : ''))),
    el('div', { class: 'days-k' }, el('span', {}, el('i'), 'есть наблюдение'), el('span', {}, el('i', { class: 'gap' }), 'нет данных (причина — при наведении)')));
}

/** Встраивает SVG карточки и добавляет перекрестье, подсказку по дню и управление слоями. @param {HTMLElement} box @param {Passport} p */
async function mountCard(box, p) {
  const src = `card/${p.sku}.svg`;
  /** @type {Element} */
  let svg;
  try {
    const r = await fetch(src);
    if (!r.ok) throw new Error(String(r.status));
    svg = new DOMParser().parseFromString(await r.text(), 'image/svg+xml').documentElement;
    if (svg.nodeName !== 'svg') throw new Error('не SVG');
  } catch {
    box.replaceChildren(el('img', { src, alt: `${p.findings[0].text}. ${p.caption}`, width: 1200, height: 630 }));
    return;
  }
  svg = document.importNode(svg, true);
  svg.removeAttribute('width');
  svg.removeAttribute('height');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${p.findings[0].text}. ${p.caption}`);
  const tip = el('div', { class: 'tip', hidden: '' });
  box.replaceChildren(svg, tip);
  box.classList.add('play');
  const plot = /** @type {SVGGElement | null} */ (svg.querySelector('.plot'));
  if (!plot) return;
  const m = Object.fromEntries(['l', 'step', 'n', 't', 'b', 'lo', 'hi'].map((k) => [k, Number(plot.dataset[k])]));
  const r = m.l + m.n * m.step;
  const x = (/** @type {number} */ i) => m.l + (i + 0.5) * m.step;
  const y = (/** @type {number} */ v) => m.b - ((v - m.lo) / (m.hi - m.lo || 1)) * (m.b - m.t);
  const mk = (/** @type {string} */ tag, /** @type {Record<string, string | number>} */ a) => {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v));
    return e;
  };
  const vline = mk('line', { class: 'xh-l', y1: m.t - 6, y2: m.b });
  const dotP = mk('circle', { class: 'xh-p', r: 7 });
  const dotB = mk('circle', { class: 'xh-b', r: 7 });
  const xh = mk('g', { class: 'xhair', 'aria-hidden': 'true' });
  xh.append(vline, dotP, dotB);
  svg.append(xh);
  const W = 1200, H = 630;
  let cur = -1;
  const hide = () => { cur = -1; box.classList.remove('hover'); tip.hidden = true; };
  const show = (/** @type {number} */ i) => {
    if (i < 0 || i >= m.n) return hide();
    cur = i;
    const d = p.series[i], ok = observed(d), xi = x(i);
    vline.setAttribute('x1', String(xi));
    vline.setAttribute('x2', String(xi));
    for (const [dot, v] of /** @type {[Element, number | null][]} */ ([[dotP, d.price], [dotB, d.basic]])) {
      dot.setAttribute('display', ok ? 'inline' : 'none');
      if (ok && v != null) { dot.setAttribute('cx', String(xi)); dot.setAttribute('cy', String(y(v))); }
    }
    tip.replaceChildren(el('b', {}, dmy(d.date)), ...(ok
      ? [el('div', { class: 'r' }, el('span', {}, 'Цена'), el('b', {}, rub(/** @type {number} */ (d.price)))),
        el('div', { class: 'r' }, el('span', {}, 'Зачёркнутая'), el('span', {}, rub(/** @type {number} */ (d.basic)))),
        el('div', { class: 'r m' }, el('span', {}, 'цена / зачёркнутая'), el('span', {}, share(/** @type {number} */ (d.price), /** @type {number} */ (d.basic))))]
      : [el('div', {}, `Нет пары цен: ${why(d)}.`), el('div', { class: 'm' }, 'День не заполняется соседними значениями.')]));
    tip.hidden = false;
    tip.style.left = `${Math.min(Math.max((xi / W) * 100, 14), 86)}%`;
    tip.style.top = `${((ok ? Math.min(y(/** @type {number} */ (d.price)), y(/** @type {number} */ (d.basic))) : m.t) / H) * 100}%`;
    box.classList.add('hover');
  };
  box.tabIndex = 0;
  box.setAttribute('aria-label', 'График цен по дням. Стрелки влево и вправо переключают день.');
  box.addEventListener('pointermove', (e) => {
    const b = svg.getBoundingClientRect();
    const sx = ((e.clientX - b.left) / b.width) * W, sy = ((e.clientY - b.top) / b.height) * H;
    show(sx < m.l - 10 || sx > r + 10 || sy < m.t - 40 || sy > m.b + 40 ? -1 : Math.floor((sx - m.l) / m.step));
  });
  box.addEventListener('pointerleave', hide);
  box.addEventListener('blur', hide);
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return hide();
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const dir = e.key === 'ArrowRight' ? 1 : -1;
    show(Math.min(m.n - 1, Math.max(0, (cur < 0 ? (dir > 0 ? -1 : m.n) : cur) + dir)));
  });
}

/** @param {Index} index @param {Passport} p @param {string | null} follow */
function skuPage(index, p, follow) {
  const title = p.findings[0].text;
  const cat = index.categories[p.category];
  document.title = `${title} — Паспорт цены`;

  const box = el('div', { class: 'cardbox' }, el('img', { src: `card/${p.sku}.svg`, alt: `${title}. ${p.caption}`, width: 1200, height: 630 }));
  const layers = [['price', 'Цена'], ['basic', 'Зачёркнутая'], ['area', 'Разрыв'], ['gaps', 'Нет данных'],
    ...(p.headline === 'BASIC_RAISED' ? [['hl', 'Рост зачёркнутой']] : p.headline === 'PRICE_BELOW_NORMAL' ? [['hl', 'Медиана']] : [])];
  const toggles = el('div', { class: 'layers', role: 'group', 'aria-label': 'Слои графика' }, ...layers.map(([k, label]) => {
    const b = el('button', { type: 'button', 'aria-pressed': 'true' }, el('i', { class: `sw ${k}` }), label);
    b.addEventListener('click', () => {
      const off = box.classList.toggle(`off-${k}`);
      b.setAttribute('aria-pressed', String(!off));
    });
    return b;
  }));

  const status = el('p', { class: 'status', 'aria-live': 'polite' });
  const copy = el('button', { class: 'btn alt', type: 'button' }, 'Копировать ссылку');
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
    el('section', { class: 'sku-h' }, el('div', { class: 'wrap fade' },
      el('div', { class: 'crumb' }, el('a', { href: './' }, 'Главная'), ' · ', el('a', { href: `./#cat-${p.category}` }, cat?.label ?? p.category), ` · артикул WB ${p.sku}`),
      el('span', { class: 'tag' }, index.codes[p.headline] ?? p.headline), el('h1', {}, title), el('p', { class: 'cap' }, p.caption))),
    el('section', { class: 'wrap cardwrap fade d1' }, box,
      el('div', { class: 'row' }, toggles),
      el('div', { class: 'row' },
        el('a', { class: 'btn acc', href: `card/${p.sku}.png`, download: `${p.sku}.png` }, 'Скачать PNG'),
        el('a', { class: 'btn alt', href: `card/${p.sku}.svg`, download: `${p.sku}.svg` }, 'SVG'), copy,
        ...(follow ? [el('a', { class: 'btn alt', href: follow }, 'Следить за товаром')] : [])),
      status,
      ...(p.findings.length > 1 ? [el('ul', { class: 'more' }, ...p.findings.slice(1).map((f) => el('li', {}, f.text)))] : [])),
    el('section', { class: 'sec' }, el('div', { class: 'wrap two' },
      el('div', {}, el('h2', {}, `Дни окна ${dm(p.window.from)}–${dm(p.window.to)}`), days(p)),
      el('aside', { class: 'side' },
        el('h2', {}, 'Положение в категории'),
        pct === null ? el('p', {}, 'Мало данных для сравнения.')
          : el('div', { class: 'pct', role: 'img', 'aria-label': `Перцентиль ${pct} из 100` }, el('i', { style: `left:calc(${pct}% - 2px)` })),
        el('p', {}, pct === null ? '' : `Перцентиль глубины разрыва в категории: ${pct}. `,
          el('a', { href: `./#cat-${p.category}` }, cat ? `Сводка по категории «${cat.label}»` : 'Сводка по категориям')),
        el('h2', {}, 'Проверить другой товар'), search('sku')))),
    el('section', { class: 'wrap' }, el('details', {},
      el('summary', {}, 'Как считали'),
      kvTable(p.features, 'Признаки ряда (features)'),
      ...p.findings.flatMap((f) => [el('p', {}, el('b', {}, f.text)), kvTable(f.evidence, `Данные факта ${f.code} (evidence)`)]),
      el('p', { class: 'hint' }, 'Версия конфига (config_hash): ', el('code', {}, p.data_version.config_hash),
        `; срез данных: ${dmy(p.data_version.snapshot)}; источник: панель ${p.source.panel}, регион ${p.source.region}.`))),
  );
  mountCard(box, p);
}

/** @param {Index} index */
function footer(index) {
  const n = Object.values(index.categories).reduce((s, c) => s + c.total, 0);
  const k = Object.keys(index.categories).length;
  document.getElementById('foot')?.replaceChildren(
    el('span', {}, `Панель WB: ${n} ${plural(n, ['товар', 'товара', 'товаров'])}, ${k} ${plural(k, ['категория', 'категории', 'категорий'])}, регион ${index.region}. Не оценка продавца.`),
    el('span', {}, `Срез ${dmy(index.snapshot)} · конфиг ${index.config_hash}`));
}

/** @param {Index} index */
function staleBanner(index) {
  const days = (Date.now() - Date.parse(index.snapshot)) / 864e5;
  if (days > STALE_DAYS) main.append(el('p', { class: 'stale', role: 'status' }, el('span', { class: 'wrap' }, `Последнее обновление ${dmy(index.snapshot)}.`)));
}

async function start() {
  /** @type {Index} */
  const index = await fetchJson('index.json');
  main.replaceChildren();
  footer(index);
  staleBanner(index);
  const raw = new URLSearchParams(location.search).get('sku')?.trim() ?? '';
  if (!raw) return home(index);
  const sku = parseSku(raw);
  if (!sku) return home(index, raw);
  if (sku !== raw) history.replaceState(null, '', skuHref(sku));
  if (!Object.hasOwn(index.skus, sku)) return missing(index, sku);
  const [passport, config] = await Promise.all([
    fetchJson(`p/${sku}.json`), fetchJson('subscription-config.json').catch(() => null),
  ]);
  skuPage(index, passport, subscriptionHref(sku, config?.bot));
}

start().catch((e) => {
  main.replaceChildren(el('p', { class: 'wrap error', role: 'alert' }, `Не удалось загрузить данные: ${e instanceof Error ? e.message : e}`));
});
