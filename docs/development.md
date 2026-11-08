# Разработка

## Окружение (Windows, PowerShell)

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e ".[dev]"
```

`.env` (образец — `.env.example`): `PG_DSN` — боевая база `ozon` под ролью `analyst`.

## Дневной ряд: `analytics.sku_daily_wb`

Определение — `sql/sku_daily_wb.sql`. Одна строка на SKU панели WB и календарный день по Москве: от первого до последнего дня прогонов WB. Цена дня — последнее наблюдение, как в `v_price_daily`. Пропуски не заполняются; их причина записана в `day_status`:

| `day_status` | Значение |
| --- | --- |
| `observed` | есть наблюдение с ценой |
| `unavailable` | наблюдение есть, цены нет (`is_available = false`) |
| `not_found` и другие `error_type` | наблюдения нет, есть ошибка в `parse_errors` |
| `not_collected` | прогон был, но по SKU нет ни строки, ни ошибки; `run_status` объясняет почему (например, `interrupted`) |
| `no_run` | в этот день не стартовал ни один прогон WB |

Применить к боевой базе (DDL только в схеме `analytics`, роль `analyst`):

```powershell
python -m passport.series apply
```

Сверка 08.11.2026 после применения (боевая база, только чтение):

- 32 400 строк = 1 200 SKU × 27 дней (13.10–08.11).
- `observed` — 15 048 строк. Это столько же, сколько строк с ценой в `v_price_daily` для WB; цены и `list_price` совпадают построчно.
- `no_run` у всех SKU 23–25.10, 27.10, 29.10 и 31.10–07.11.
- `not_collected` — 100 SKU 28.10 (прогон `interrupted`).
- `not_found` 30.10 — 37 SKU.
- Не больше 13 дней `observed` на SKU по 30.10.

## Тестовая база

Тесты SQL-представлений идут только на базе, имя которой содержит `test`; без `TEST_PG_DSN` они пропускаются. Отдельный контейнер, боевой не трогается:

```powershell
docker run -d --name pricepasport-testdb -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=passport_test -p 127.0.0.1:5434:5432 postgres:16-alpine
```

```powershell
$env:TEST_PG_DSN = "postgresql://postgres@127.0.0.1:5434/passport_test"
pytest
```

Остановить: `docker stop pricepasport-testdb`, запустить снова: `docker start pricepasport-testdb`. Фикстура строит схему `public` миграциями price_panel из `PRICE_PANEL_DIR` (по умолчанию `..\ozon-parser`); файлы соседнего репозитория только читаются.

## Проверки

```powershell
ruff check .
ruff format --check .
pyright
pytest
```

`lint-imports` подключается на этапе 1, вместе со слоем `engine`: пока в пакете один слой.
