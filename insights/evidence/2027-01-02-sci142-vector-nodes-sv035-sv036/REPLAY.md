# Повтор нативной проверки SV-035 и SV-036

Распакуйте [комплект Win11](Win11-native-sv035-sv036-vector-nodes-harness.zip). В интерактивной сессии дважды запустите `run-native-sv035-sv036-vector-nodes.ps1` с точным EXE `dd6303e`, значениями из [квитанции](build-receipt.json), конфигурацией MiKTeX и записью пути к шрифтам. Укажите по очереди `-Case SV-035` и `-Case SV-036`.

Для независимой сверки нужны Python, PyMuPDF и Pillow. Выполните из корня репозитория.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-vector-nodes-sv035-sv036'
$sv035 = "$proof/Win11-dd6303e-SV035-vector.zip"
$sv036 = "$proof/Win11-dd6303e-SV036-vector.zip"
$corpus = 'roadmap/Tikzarium_Scientific_142_R4'
$helper = 'insights/evidence/2027-01-02-sci142-axis-sequence/verify-sci142-axis-sequence-native.py'
python -X utf8 -B "$proof/verify-vector-nodes-native.py" $sv035 $sv036 "$proof/build-receipt.json" "$corpus/fixtures/SR" $helper
python -X utf8 -B "$proof/verify-vector-nodes.py" --corpus-root $corpus --sv035 $sv035 --sv035-before-pdf SV-035-canonical.pdf --sv036 $sv036
```

Первая сверка проверяет точный SHA, исходник, происхождение PDF, `.fls`, переходы к определению и Undo. Вторая сопоставляет координаты векторов с эталонными PDF корпуса. [Нативные проверки](native-results.json) · [Сравнение с эталонами](vector-results.json).
