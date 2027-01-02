# Повтор проверки SC-DATA-006

В каждом комплекте сценария есть исходник, обе версии ресурсов, инструкция запуска Win11 и `verify-native-sc-data-006.py`. Распакуйте соответствующий комплект в отдельный каталог. Запустите проверку, передав путь к оригинальному ZIP и отдельной квитанции сборки. Ключ `-X utf8` сохраняет символы Инспектора в выводе Windows.

| Сценарий | Комплект | Оригинальный архив | Квитанция |
| --- | --- | --- | --- |
| Исходное поведение | [1f5dd46 legacy](Win11-native-SC-DATA-006-1f5dd46-legacy.zip) | [Win11](Win11-1f5dd46-conditional-data.zip) | [Сборка](1f5dd46-build-receipt.json) |
| Исправление с `\ifnum0=1` | [2b80a46 recorder](Win11-native-SC-DATA-006-2b80a46-recorder.zip) | [Win11](Win11-2b80a46-conditional-data.zip) | [Сборка](2b80a46-build-receipt.json) |
| Исправление на исходном `\ifnum 0=1` | [2b80a46 spaced](Win11-native-SC-DATA-006-2b80a46-spaced-control.zip) | [Win11](Win11-2b80a46-conditional-data-spaced.zip) | [Сборка](2b80a46-build-receipt.json) |

```powershell
python -X utf8 -B <harness-dir>/verify-native-sc-data-006.py --receipt <build-receipt.json> --proof <native-proof.zip>
```

Оригинальные ZIP содержат ответы Rust, `.fls`, PDF, растр, кадры, байты исходника и ресурсов. Для одинакового входа сравните `build.source_sha256` в `1f5dd46-verification.json` и `2b80a46-spaced-verification.json`. В секции `audits` проверяются статусы после временной правки каждого ресурса и после его восстановления.
