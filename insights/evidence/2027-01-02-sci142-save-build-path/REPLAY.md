# Повтор первого Save+Build с относительным файлом данных

Распакуйте [комплект Win11](Win11-native-save-build-harness.zip). Из интерактивной сессии запустите `run-native-save-build.ps1` с EXE `bf8542f`, полным SHA исходника и SHA-256 EXE из [квитанции сборки](build-receipt.json). Укажите локальные MiKTeX, Poppler и запись пути к шрифтам. В выбранной папке заранее лежит `curve.dat`. Сам `.tex` появляется при первом Build после штатной записи Studio. Обвязка подставляет только выбранный путь диалога сохранения.

Для независимой сверки нужны Python, PyMuPDF и Pillow. Верификатор проверяет нативные Save, аудит зависимостей и Build, оригинальный `.fls`, байты обоих файлов и четыре векторные точки PDF.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-save-build-path'
$qa = 'insights/evidence/2027-01-02-sci142-axis-sequence/verify-sci142-axis-sequence-native.py'
$vectors = 'insights/evidence/2027-01-02-sci142-build-lifecycle/verify-current-pdf-export-native.py'
python -X utf8 -B "$proof/verify-native-save-build.py" --proof "$proof/Win11-bf8542f-save-build.zip" --receipt "$proof/build-receipt.json" --qa-helper $qa --vector-helper $vectors
```
