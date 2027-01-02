# Повтор нативной проверки прямых полей оси PGFPlots

Распакуйте [комплект Win11](Win11-native-sc-plot-004-axis-sequence-ae70ffe-harness-v2.zip). Запустите `run-native-sci142-axis-sequence.ps1` по инструкции из комплекта, передав точный EXE, SHA `ae70ffe8e3562e75a283ec6952c176ab7d3f9e15`, SHA-256 EXE и подготовленные пути MiKTeX и шрифтов. Режим `SV-AXIS_SEQUENCE` выполняет семь правок, семь Undo и три Build.

Распакуйте [архив доказательств](Win11-ae70ffe-PGFPlots-axis-sequence.zip). Положите `verify-sci142-axis-sequence-native.py` рядом с `fixtures.json` и каталогом `fixtures` из комплекта. Для сверки оригинального ZIP нужен PyMuPDF.

```powershell
python -X utf8 -B verify-sci142-axis-sequence-native.py --proof proofs/native-run.zip --receipt build-receipt.json
```

Верификатор сверяет все сохранённые версии исходника, реальные ответы Rust, `.fls`, извлечённые подписи, векторные координаты делений и кривой, растр до правки и после каждого итогового Build.
