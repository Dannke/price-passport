-- ===========================================================================
--  analytics.sku_daily_wb: дневной ряд SKU панели WB с разметкой пропусков.
--
--  Одна строка на SKU панели и календарный день (по Москве) от первого до
--  последнего дня прогонов WB. Цена за день - последнее наблюдение дня, как в
--  v_price_daily. Пропущенный день ничем не заполняется: цены пусты, причина -
--  в day_status:
--    observed       есть наблюдение с ценой;
--    unavailable    наблюдение есть, цены нет (товара нет в наличии);
--    <error_type>   наблюдения нет, есть ошибка из parse_errors (not_found ...);
--    not_collected  прогон в этот день был, но по SKU нет ни строки, ни ошибки
--                   (run_status покажет interrupted / blocked / failed);
--    no_run         в этот день не стартовал ни один прогон WB.
--  list_price - зачёркнутая цена с сайта (миграция 0006 price_panel), даже
--  когда она не выше цены; old_price оставлен только для сверки.
-- ===========================================================================

CREATE OR REPLACE VIEW analytics.sku_daily_wb AS
WITH runs AS (
    SELECT run_id, status, started_at, region,
           (started_at AT TIME ZONE 'Europe/Moscow')::date AS day
    FROM public.parse_runs
    WHERE marketplace = 'wb'
),
calendar AS (
    SELECT generate_series(min(day), max(day), interval '1 day')::date AS day
    FROM runs
),
panel AS (
    SELECT sku, category,
           (first_seen_at AT TIME ZONE 'Europe/Moscow')::date AS first_day,
           (deactivated_at AT TIME ZONE 'Europe/Moscow')::date AS last_day
    FROM public.sku_panel
    WHERE marketplace = 'wb'
),
observations AS (
    SELECT DISTINCT ON (sku, day)
           sku, day, collected_at, run_id, price, list_price, old_price, is_available,
           id AS observation_id
    FROM (
        SELECT ph.*, (ph.collected_at AT TIME ZONE 'Europe/Moscow')::date AS day
        FROM public.price_history ph
        WHERE ph.marketplace = 'wb'
    ) ph
    ORDER BY sku, day, collected_at DESC, id DESC
),
observation_regions AS (
    SELECT ph.sku, (ph.collected_at AT TIME ZONE 'Europe/Moscow')::date AS day,
           CASE
               WHEN count(r.region) = 0 THEN 'unknown'
               WHEN min(r.region) <> max(r.region) OR count(r.region) <> count(*)
                   THEN 'ambiguous'
               ELSE 'known'
           END AS region_status
    FROM public.price_history ph JOIN runs r USING (run_id)
    WHERE ph.marketplace = 'wb'
    GROUP BY 1, 2
),
errors AS (
    SELECT DISTINCT ON (sku, day) sku, day, run_id, error_type
    FROM (
        SELECT e.*, (e.occurred_at AT TIME ZONE 'Europe/Moscow')::date AS day
        FROM public.parse_errors e
        WHERE e.marketplace = 'wb'
    ) e
    ORDER BY sku, day, occurred_at DESC, id DESC
),
last_run AS (
    SELECT DISTINCT ON (day) day, run_id
    FROM runs
    ORDER BY day, started_at DESC, run_id DESC
)
SELECT
    p.sku,
    p.category,
    c.day,
    CASE
        WHEN o.price IS NOT NULL THEN 'observed'
        WHEN o.sku IS NOT NULL THEN 'unavailable'
        WHEN e.sku IS NOT NULL THEN e.error_type
        WHEN lr.run_id IS NOT NULL THEN 'not_collected'
        ELSE 'no_run'
    END AS day_status,
    o.price,
    o.list_price,
    o.old_price,
    o.is_available,
    o.collected_at,
    r.run_id,
    r.status AS run_status,
    o.observation_id,
    r.region,
    regions.region_status
FROM panel p
JOIN calendar c
  ON c.day >= p.first_day
 AND (p.last_day IS NULL OR c.day <= p.last_day)
LEFT JOIN observations o ON o.sku = p.sku AND o.day = c.day
LEFT JOIN observation_regions regions ON regions.sku = p.sku AND regions.day = c.day
LEFT JOIN errors e ON o.sku IS NULL AND e.sku = p.sku AND e.day = c.day
LEFT JOIN last_run lr ON lr.day = c.day
LEFT JOIN runs r ON r.run_id = COALESCE(o.run_id, e.run_id, lr.run_id);

COMMENT ON VIEW analytics.sku_daily_wb IS
    'price-passport: дневной ряд SKU панели WB; пропуски не заполняются, причина в day_status';
