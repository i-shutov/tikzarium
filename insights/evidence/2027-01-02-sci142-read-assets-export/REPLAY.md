# Повтор нативной проверки квитанции PDF

Распакуйте [комплект Win11](Win11-native-read-assets-export-harness.zip). Из интерактивной сессии запустите `run-native-read-assets-export.ps1` с EXE `ba3a059`, полным SHA исходника и SHA-256 EXE из [квитанции сборки](build-receipt.json). Укажите локальные MiKTeX, Poppler и запись пути к шрифтам. Тест использует штатные Open, Build и экспорт PDF. Обвязка подставляет только пути диалогов.

Верификатор проверяет оригинальные квитанции, нативные отказы, SHA-256 и время изменения файлов назначения, четыре `.fls`, а также текст, векторы и цвет изображения в PDF. Нужны Python, PyMuPDF и Pillow.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-read-assets-export'
$qa = 'insights/evidence/2027-01-02-sci142-axis-sequence/verify-sci142-axis-sequence-native.py'
python -X utf8 -B "$proof/verify-native-read-assets-export.py" --proof "$proof/Win11-ba3a059-read-assets-export.zip" --receipt "$proof/build-receipt.json" --expected-commit ba3a059a0346c7beba5373448652f4f3defc97bc --qa-helper $qa
```
