# Повтор нативной проверки SVG и PNG

Распакуйте [комплект Win11](Win11-native-publication-receipt-harness.zip). Из интерактивной сессии запустите `run-native-publication-receipt.ps1` с EXE `6b52d48`, полным SHA исходника и SHA-256 EXE из [квитанции сборки](build-receipt.json). Укажите локальные MiKTeX, Poppler и запись пути к шрифтам. Сценарий открывает панель публикации Studio, выполняет Build, экспорт SVG и двух вариантов PNG и проверяет отказ после правки прочитанного ресурса. Обвязка подставляет только пути диалогов.

Для независимой сверки оригинального архива, квитанций и ответов экспорта нужны Python, PyMuPDF и Pillow.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-publication-receipt'
$qa = 'insights/evidence/2027-01-02-sci142-axis-sequence/verify-sci142-axis-sequence-native.py'
python -X utf8 -B "$proof/verify-native-publication-receipt.py" --proof "$proof/Win11-6b52d48-publication-receipt.zip" --receipt "$proof/build-receipt.json" --expected-commit 6b52d484a563f340eb15514c22ca47e02501a689 --qa-helper $qa
```
