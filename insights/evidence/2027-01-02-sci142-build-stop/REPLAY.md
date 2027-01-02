# Повтор нативной проверки Stop

Распакуйте [комплект Win11](Win11-native-build-stop-harness.zip). Из интерактивной сессии запустите `run-native-build-stop.ps1` с EXE `6064ca6`, полным SHA исходника и SHA-256 EXE из [квитанции сборки](build-receipt.json). Укажите локальные MiKTeX, Poppler и запись пути к шрифтам. В сценарии используются тестовые копии двух исходников, штатные кнопки Build, Stop и Save и переключатель документов. Обвязка подставляет только пути диалога открытия. Драйвер наблюдается через дескриптор процесса в той же сессии.

Верификатор читает неизменённый архив прогона и проверяет порядок событий, завершение обоих процессов, исходные байты, три оригинальных `.fls` и векторы трёх PDF. Для проверки нужны Python, PyMuPDF и Pillow.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-build-stop'
$helper = 'insights/evidence/2027-01-02-sci142-axis-sequence/verify-sci142-axis-sequence-native.py'
python -X utf8 -B "$proof/verify-build-stop-native.py" --proof "$proof/Win11-6064ca6-build-stop.zip" --receipt "$proof/build-receipt.json" --axis-helper $helper
```
