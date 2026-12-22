# Разбор раздутия `CARGO_TARGET_DIR` на `shiny239`, чистка `70.5 GiB` и гигиена сборок

Дата: `2026-12-22`
Хост: `shiny239` (`10.0.1.239`, `ruser`, `/dev/sda3` → `/ext`, `246 GiB`).
Базовый коммит до правок: `2cc0fff5a9132bc73f895da95be972e986c5c514` (`develop`).
Связанные правила: `AGENTS.md`, скилл `shiny239` (`agent-global-skills` + `COMPUTE/Shiny-239`).

---

## 1. Измеренный результат («до» и «после»)

| Метрика на `shiny239` | До правок | После правок и полной пересборки (`19/19`) | Эффект |
|---|---:|---:|---|
| `/ext` занято / свободно (`Use%`) | `227G` / **`6.5G`** (`98%`) | `145G` / **`88G`** (`63%`)* | **+`81.5G` свободно** (`70.5G` непосредственно от `tikzarium`) |
| `CARGO_TARGET_DIR` (`cargo-target/tikzarium`) | **`73G`** | **`2.5G`** (`debug` + `release 792M`) | **−96.6%** (**−`70.5G`**) |
| `debug/build/tikzarium-studio-tauri` | `53G` (`247` хэш-каталогов) | `~29–34M` на `.rlib` (`0` `.a`, `0` `.so`) | **−97%** на один юнит |
| Комплект артефактов `tikzarium_studio_tauri_lib` | **`~1.05 GiB`** (`.a` `~667M` + `.so` `~191M` + `.rlib` `~191M`) | **`29–34 MiB`** (только `.rlib`, `debug=0`) | **−32×** на одну сборку |
| `debug/tikzarium-studio-tauri` (бинарник) | `219 MiB` | **`28 MiB`** | **−7.8×** |
| `debug/tikzarium-cli` (бинарник) | `21 MiB` | **`3.3 MiB`** | **−6.4×** |
| `debug/incremental/` | **`12 GiB`** (`597` сессий) | **`0 B`** (`0` каталогов) | **−100%** |
| Повторный `frontend` прогон (`--mode frontend`) | Полный `npm ci` каждый раз | `SKIP_NPM_CI` по SHA-256 `package-lock.json` | Экономия повторных установок |
| Повторные `cargo test --no-run` / `cargo build` после GC | Риск пересборки / роста | **`0.27s`** / **`0.31s`**, `0` строк `Compiling` | 100% warm cache hit |

*\*Часть дополнительной разницы (~11 GiB на уровне `/ext` между замерами `77G free` после `task-2774` и `88G free` после `task-2789`) произошла вне каталога `tikzarium`. Непосредственный вклад очистки и пересборки `tikzarium`: `73G → 2.5G` (**−`70.5 GiB`**).*

---

## 2. Шесть мультипликаторов раздутия и что исправлено

1. **Мобильные `crate-type = ["staticlib", "cdylib", "rlib"]` в [Cargo.toml](../apps/tikzarium-studio-tauri/src-tauri/Cargo.toml):** десктопное приложение линкует `tikzarium_studio_tauri_lib` только через `rlib` (`src/main.rs`). Убраны лишние `staticlib` (`.a` ~667 МБ) и `cdylib` (`.so` ~191 МБ) → оставлен `crate-type = ["rlib"]`. Все 4 активных манифеста остаются на версии `1.0.1`, оба `Cargo.lock` не изменились.
2. **Полный DWARF (`debug=2`) и `CARGO_INCREMENTAL=1` на `shiny239`:** хотя CI (`tauri-primary.yml`) уже задавал `CARGO_INCREMENTAL=0`, `CARGO_PROFILE_DEV_DEBUG=0`, `CARGO_PROFILE_TEST_DEBUG=0`, в `/ext/ruser/sandbox/env-tikzarium.sh` и `scripts/shiny239_qa.sh` их не было. Теперь эти переменные выставляются по умолчанию и в `env-tikzarium.sh` на `shiny239`, и в `scripts/shiny239_qa.sh`.
3. **Два графа фич за один прогон `shiny239_qa.sh`:** `cargo test --locked` (без `tauri/custom-protocol`) и `cargo build --locked --features tauri/custom-protocol` собирают разные хэши; при `rlib` + `debug=0` каждый весит `29–34 MiB` вместо `1.05 GiB`.
4. **Отсутствие GC в постоянном `CARGO_TARGET_DIR` (Cargo 1.100):** добавлен [prune_cargo_target.py](../scripts/tools/prune_cargo_target.py) (+ 8 unit-тестов [test_prune_cargo_target.py](../scripts/tests/test_prune_cargo_target.py)):
   - берёт неблокирующий `flock` на `.cargo-build-lock`, `.cargo-lock` (и `.cargo-artifact-lock`, если существует); при активной сборке `cargo` безопасно пропускает профиль (`skipped_locked` / `partial_locked`), а на ОС без `flock` не удаляет файлы без явного `--allow-unlocked` (`skipped_unlocked`);
   - блокирует обход симлинков на уровне `target_dir`, `<profile>`, `build/`, `deps/`, `incremental/` и `fingerprint/`;
   - работает только с `--packages` (workspace-крейты TikZarium), не трогая сторонние зависимости;
   - поддерживает новую структуру Cargo 1.100 (`build/<pkg>/<16-hex>/{fingerprint,out}`) и legacy `deps/` (группировка по `(lib_prefix, stem, ext)`);
   - группирует по нормализованным `(json_name, target, profile, features, compile_kind)` (с защитой от non-dict/unhashable JSON и `bool`) и хранит `--keep 2` самых свежих каталога на группу;
   - сохраняет юниты, связанные hardlink (`st_ino`) с исполняемыми бинарниками верхнего уровня;
   - выполняет **межпакетное** транзитивное замыкание по ссылкам внутри `fingerprint/` (`deps` ID в `*.json` и `build[\\/]<pkg>[\\/]<16-hex>` в `dep-*`), чтобы сохранять `run-build-script` (`tauri-codegen-assets`), `build-script-build` и зависимые `tikzarium-core`/`tikzarium-extensions` юниты;
   - поддерживает `--purge-incremental`, `--keep-incremental` и `--dry-run`.
5. **Лишняя работа в [shiny239_qa.sh](../scripts/shiny239_qa.sh):**
   - добавлены флаги `--mode full|frontend|rust-shared|tauri` (по умолчанию `full`), `--force-npm-ci` и `--reuse-dist` (с валидацией значений флагов);
   - в `--mode tauri` фронтенд пересобирается по умолчанию (чтобы не вшить устаревший `dist/`), если явно не передан `--reuse-dist`;
   - `smart_npm_ci()` выполняется в subshell с `set -euo pipefail`, поэтому упавший `npm ci` никогда не записывает `.package-lock.sha256` и не маскируется под `PASS`; пропускает `npm ci`, если SHA-256 `package-lock.json` совпадает с `node_modules/.package-lock.sha256` и присутствуют `node_modules/.bin/{tsx,tsc,vite}`;
   - CLI собирается один раз (`cli_build_bin`) и вызывается напрямую только при успешном коде возврата `cli_build_bin` (как и `tauri_xvfb_*` только при успехе `tauri_rust_build`);
   - добавлен шаг `cargo_target_gc` после Rust-сборок (`--keep 2 --purge-incremental`).
6. **Правила скиллов `shiny239` (были рассчитаны только на Python/LaTeX/Wolfram):** обновлены **6 файлов**:
   - `D:/Users/Ilya/OneDrive/agent-global-skills/skills/shiny239/SKILL.md` (синхронизирован через junction `C:/Users/Ilya/.agents/skills/shiny239/SKILL.md`);
   - `D:/Users/Ilya/OneDrive/AI_skills/COMPUTE/Shiny-239/references/PREFLIGHT_CHECKLIST.md` (`B4`, `B6`, `R1–R4`);
   - `D:/Users/Ilya/OneDrive/AI_skills/COMPUTE/Shiny-239/references/DATA_TRANSFER.md` (TTL согласован: немедленное удаление после завершения задачи, жёсткий максимум 14 дней);
   - `D:/Users/Ilya/OneDrive/AI_skills/COMPUTE/Shiny-239/skills/shiny239-preflight/SKILL.md`;
   - `D:/Users/Ilya/OneDrive/AI_skills/COMPUTE/Shiny-239/skills/shiny239-data-staging/SKILL.md`;
   - `D:/Users/Ilya/OneDrive/AI_skills/COMPUTE/Shiny-239/skills/shiny239-job-runner/SKILL.md`.

   Закреплены: пороги `/ext` (`< 25 GiB` / `>= 90%` → GC своего проекта; `< 10 GiB` после GC → `BLOCKED`), запрет `mktemp -d` / `chmod 700` внутри `/ext/temp` (сохранение группы `ruser:science`, `0700`-сокеты — только в `$SANDBOX_TMP`), `CARGO_INCREMENTAL=0` / `debug=0` / `crate-type = ["rlib"]` / GC для `CARGO_TARGET_DIR > 5 GiB`, и уровни проверки по diff.

---

## 3. Верификация на `shiny239`

- `python3 -m unittest -v scripts/tests/test_prune_cargo_target.py`: **`8/8 OK`** (включая `.cargo-build-lock`, symlink-защиту, межпакетное замыкание и Windows-пути).
- `scripts/shiny239_qa.sh --mode full --job-id tikzarium-hygiene-verify-20261222 --source-sha 2cc0fff5a9132bc73f895da95be972e986c5c514`: **`19/19 = 0`, `FAILURES=0`** (`4m27s` холодной сборки с `debug=0`, включая `tauri_xvfb_startup`, `tauri_xvfb_viewports`, PDF-аудит CLI и `cargo_target_gc=0`). *(Примечание: `deleted_unit_dirs` был `0`, так как кэш только что пересоздан с `1–2` хэшами на группу; логика вытеснения старых хэшей, замыкания `run-build-script`, hardlink и `--purge-incremental` покрыта unit-тестами.)*
- `scripts/shiny239_qa.sh --mode frontend --job-id tikzarium-hygiene-fe-20261222`: **`4/4 = 0`**, лог `SKIP_NPM_CI: node_modules matches package-lock.json (f205da79877a581d2f49d248094ddf37a7d312d5fe4511cf76a6dfd08da140ca)`.
- После GC: `cargo test --locked --no-run` — **`0.27s`**, `cargo build --locked --features tauri/custom-protocol --bin tikzarium-studio-tauri` — **`0.31s`** (`0` строк `Compiling`).
- `Cargo.lock` не изменён (локальный `git diff --exit-code` = `0`; SHA-256 на `shiny239`: root `614d66303d683b3ab98b0b6b42ca48f567c0af74ccd1741f8ae2013dfbe9c3eb`, Tauri `5c43f81bb73d2c14853de31c253447796ca47d10f3bea514e7ed41faa4b4ebd6`). Временные каталоги `/ext/temp/tz-*` удалены.
- `scripts/qa_cargo_lock.py` на `shiny239` не применим напрямую, так как `/ext/ruser/sandbox/workspace/tikzarium` является snapshot без `.git`.

---

## 4. Что НЕ трогали (другие проекты на `/ext`) и команды владельцу по желанию

Из соображений изоляции проектов не удалялись чужие каталоги: `/ext/ruser/sandbox/workspace` (`~81G`, из них `tikzarium` лишь `278M`), `/ext/ruser/sandbox/artifacts` (`14G`, из них `tikzarium` `83M`), `/ext/ruser/bml` (`11G`), `/ext/temp` (`~11G`, ~180 папок), `cache/uv` (`4.8G`), `sandbox/tmp` (`2.0G`), `/ext/opt` (`26G`), `/ext/gpn` (`2.6G`), `/ext/shiny` (`314M`).

Готовые безопасные команды под `ruser` (выполнять только после проверки нужных активных задач):

```bash
# 1. Выровнять групповые права science на подкаталогах /ext/temp, созданных ruser
find /ext/temp -maxdepth 1 -user ruser -type d -exec chmod g+rwX {} +

# 2. Посмотреть кандидатов старше 7 дней в /ext/temp (без удаления)
find /ext/temp -maxdepth 1 -mindepth 1 -user ruser -mtime +7 -exec du -sh {} + | sort -hr

# 3. Очистить неиспользуемый кэш uv (4.8G)
source /ext/ruser/sandbox/env.sh && uv cache prune

# 4. Посмотреть крупнейшие подкаталоги sandbox/tmp (2.0G)
du -sh /ext/ruser/sandbox/tmp/* | sort -hr
```

> Напоминание о доступе: `/ext/ruser/sandbox` намеренно имеет права `0700` (`ruser:ruser`), чтобы хранить приватные runtime-каталоги (например, `XDG_RUNTIME_DIR`). Совместные staging-данные между `ruser` и `shiny` размещать в `/ext/temp/<id>` с правами `g+rwX` (группа `science`).
