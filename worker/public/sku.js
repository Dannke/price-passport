// Артикул WB из ввода: число или ссылка на карточку (wildberries.ru или wb.ru, путь /catalog/<n>/...).
const LINK = /^(?:https?:\/\/)?(?:[\w-]+\.)*(?:wildberries\.ru|wb\.ru)\/catalog\/(\d{4,12})(?:[/?#]|$)/i;

/**
 * @param {string} input
 * @returns {string | null} артикул (4–12 цифр) или null
 */
export function parseSku(input) {
  const s = String(input).trim();
  if (/^\d{4,12}$/.test(s)) return s;
  return s.match(LINK)?.[1] ?? null;
}
/** @param {string} sku @param {string | null} bot */
export function subscriptionHref(sku, bot) {
  if (!bot || !/^[0-9]{4,12}$/.test(sku)) return null;
  const url = URL.canParse(bot) ? new URL(bot) : null;
  if (url?.protocol !== 'https:' || url.hostname !== 't.me' || url.username || url.password
      || url.port || url.search || url.hash || !/^\/[A-Za-z][A-Za-z0-9_]{3,28}bot$/i.test(url.pathname)) {
    return null;
  }
  url.searchParams.set('start', `wb_${sku}`);
  return url.href;
}
