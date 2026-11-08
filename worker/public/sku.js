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
