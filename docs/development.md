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
lint-imports
pytest
```

`lint-imports` проверяет контракт из `pyproject.toml`: `passport.engine` не импортирует ввод-вывод.

## Паспорта

```powershell
python -m passport build --as-of 2026-10-30 --out out\passports
```

Строит паспорта всех SKU панели WB на дату среза, проверяет каждый по JSON-схеме и пишет `out\passports\<артикул>.json`; в конце печатает распределение главного вердикта. Повторный запуск на тех же данных и конфиге даёт побайтно те же файлы. Срез позже 30.10.2026 (проверочный) команда строит только после тега `thresholds-frozen`.

Пороги — `config/thresholds.yaml`, формулировки — `config/texts.yaml`; хэш обоих файлов записывается в паспорт. Движок (`src/passport/engine/`) — чистые функции; `lint-imports` запрещает ему импорт базы, конфига с диска и CLI.

## Карточка (`worker/`)

```powershell
cd worker
npm install
npm test
npm run build
npm run cards
```

- `src/render.ts` — чистая функция «паспорт + палитра → SVG 1200×630». Палитра одна (решение 08.11.2026, SPEC → «Открытые вопросы»): роли `light` из `config/schemes.json`, выбора схемы нет. Формулировки вердикта и подпись — только из паспорта; в коде рендера лишь нейтральные подписи элементов: знак и артикул, легенда, чипы окна, «последний день с данными» и доля от зачёркнутой (округление вниз), строка «данные дд.мм.гггг · конфиг <хэш>», подписи отметок («с … до …» для роста зачёркнутой, «медиана …»).
- Группы графика в SVG помечены классами (`g-price`, `g-basic`, `g-area`, `g-gaps`, `g-hl`, `g-days`), у `<g class="plot">` есть `data-*` с геометрией. Страница по ним рисует перекрестье, подсказку по дню и переключатели слоёв; в скачанном файле они ни на что не влияют.
- `src/png.ts` — PNG через resvg-js со шрифтом `worker/fonts/Onest-{400,600,800}.ttf`. PNG рендерится на ПК, не в Worker: на бесплатном тарифе Workers даёт 10 мс CPU на запрос.
- `npm run cards` рендерит фикстуры в `worker/out/` и печатает среднее время. 08.11.2026 на этом ПК (Node 24, 7 карточек новой раскладки): SVG — 0,75–0,88 мс, PNG — 64–69 мс.
- Фикстуры `worker/test/fixtures/*.json` строит движок: `python tests/card_fixtures.py`. Pytest проверяет, что они не устарели. Снимки SVG лежат в `worker/test/__snapshots__/`; обновлять — `npx vitest run -u`, дифф смотреть глазами.
- Шрифт Onest собирает `python scripts/build_fonts.py <папка package>` из распакованного `@fontsource/onest@5.3.1` (`npm pack @fontsource/onest@5.3.1 --ignore-scripts`, затем `tar -xzf fontsource-onest-5.3.1.tgz`; нужен `pip install fonttools`). Берутся подмножества latin, latin-ext (₽), cyrillic и symbols (→). Лицензия — `worker/fonts/OFL.txt`. Оценка ширины строки в `render.ts` 08.11.2026 на Onest завышает реальную ширину на 1–14 %: тест `png.test.ts` проверяет, что не меньше.

## Публикация

Сайт — статические файлы Cloudflare Workers (Static Assets), кода Worker нет. Решение 08.11.2026: на бесплатном тарифе 20 000 файлов на версию, 25 МиБ на файл, запросы к статике бесплатны (developers.cloudflare.com/workers/platform/limits, проверено 08.11.2026).

```powershell
python -m passport export --out worker\site     # паспорта и index.json; срез - сегодняшний прогон WB
npm --prefix worker run site                     # SVG и PNG на SKU, colors.css, шрифты, страница
cd worker; npx wrangler deploy                   # публикация (нужен npx wrangler login)
```

- `export` без `--as-of` берёт день последнего прогона WB по Москве. Если сегодня прогона ещё не было, команда выходит с кодом 3 и ничего не пишет.
- Названия товаров не публикуются: `title` в публичных паспортах `null`, решение 08.11.2026 до прочтения условий площадки. Флаг `--titles` их возвращает.
- `site\` — `p\<артикул>.json`, `index.json` (сводка по категориям, примеры, подписи кодов из `config/texts.yaml`), `card\<артикул>.svg`, `card\<артикул>.png`, `colors.css` (переменные палитр `light` и `dark` из `config/schemes.json`), `fonts\` (Onest), страница из `worker\public\`. Сборка 1 200 паспортов 08.11.2026 на этом ПК — 83 с (почти всё время — PNG). Папка генерируется, в git её нет.
- `scripts\publish.ps1` выполняет три шага выше и пишет `logs\publish.log`. В Telegram уходит итог (срез, число паспортов, главный вердикт по кодам, `SITE_URL`) или шаг с ошибкой. Для этого нужны `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `SITE_URL` в `.env`. Проверка связки: `python -m passport notify "проверка"`.
- `scripts\register_task.ps1` регистрирует задачу `PricePassportPublish`: каждый день в 11:30 по Москве, через два часа после `PricePanelDaily`. Удалить задачу: `Unregister-ScheduledTask -TaskName PricePassportPublish`.
## Подписки WB после MVP

Локальная точка входа — `python -m passport.subscriptions --db <вне-worker.sqlite> --url <адрес-паспорта> <команда>`. `close-day --as-of <дата> --region=-365341` читает закрытый дневной ряд через отдельную переменную `PASSPORT_SUBSCRIPTIONS_DSN`. После обновления SQL-представления доступны ID наблюдения и статус региона. Публичная схема паспорта остаётся прежней.

Проверка с фикстурой использует `close-day --as-of <дата> --fixture <файл>`, `local-update <файл>` и `dispatch --local <сообщения.jsonl>`; `--now <ISO-время-с-поясом>` ставится перед командой. `status` показывает количества доставок по состояниям. Зависшая передача переходит в `delivery_unknown` при следующей обработке очереди. Решение о повторной отправке принимает оператор после разбора.

При согласованном пилоте `poll` принимает обновления, `dispatch --telegram` отправляет события через отдельный `PASSPORT_SUBSCRIPTIONS_BOT_TOKEN`. Для ссылки сборка сайта использует только публичное `PASSPORT_SUBSCRIPTIONS_BOT_USERNAME`. Подробности переходов и доставки — [в дополнении к SPEC](SPEC-subscriptions.md).
