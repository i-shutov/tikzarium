# Повтор нативной проверки осей SV-001 и SV-003

Распакуйте комплекты [SV-001](SV-001-harness.zip) и [SV-003](SV-003-harness.zip) в отдельные каталоги. В каждом запустите `run-native-sci142-axis-sequence.ps1` с точным EXE `ae70ffe`, его SHA и подготовленными путями MiKTeX и шрифтов. Запускайте сценарии последовательно. Каждый комплект содержит канонический `.tex`, ожидаемую версию после Apply и манифест с одной операцией.

Из корня репозитория запустите независимую проверку. Параметр `fixture` указывает на каталог распакованного комплекта. Для обоих архивов используется одна [квитанция сборки](../2027-01-02-sci142-axis-sequence/build-receipt.json). Нужен PyMuPDF.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-axis-corpus'
$axis = 'insights/evidence/2027-01-02-sci142-axis-sequence'
$corpus = 'roadmap/Tikzarium_Scientific_142_R4/fixtures/SR'
foreach ($key in @('SV-001', 'SV-003')) {
    python -X utf8 -B "$proof/verify-axis-corpus.py" "$proof/Win11-ae70ffe-$key.zip" "unpacked/$key" $corpus "$axis/build-receipt.json" "$axis/verify-sci142-axis-sequence-native.py"
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
```

Верификатор сверяет каждый сохранённый `.tex` с манифестом и рабочим корпусом, Build IPC с ревизией и `.fls`, геометрию кривых, нужную правку оси и растр после Undo. [Сверка SV-001](SV-001-results.json) · [Сверка SV-003](SV-003-results.json).
