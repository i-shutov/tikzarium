# Повтор нативной проверки актуального экспорта PDF

Распакуйте [комплект Win11](Win11-native-current-pdf-export-harness.zip). В интерактивной сессии запустите `run-native-current-pdf-export.ps1` с точным EXE `6064ca6`, SHA из [квитанции сборки](build-receipt.json), конфигурацией MiKTeX и записью пути к шрифтам.

Верификатор читает исходный архив прогона и проверяет два Build, оригинальные `.fls`, записи IPC обоих экспортов, байты назначения и положение изменённой точки. Нужны Python, PyMuPDF и Pillow.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-build-lifecycle'
$helper = 'insights/evidence/2027-01-02-sci142-axis-sequence/verify-sci142-axis-sequence-native.py'
python -X utf8 -B "$proof/verify-current-pdf-export-native.py" --proof "$proof/Win11-6064ca6-current-pdf-export.zip" --receipt "$proof/build-receipt.json" --axis-helper $helper
```
