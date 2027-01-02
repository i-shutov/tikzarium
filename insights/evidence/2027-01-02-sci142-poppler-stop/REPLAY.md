# Повтор нативной остановки Poppler

Распакуйте [комплект Win11](Win11-native-poppler-stop-harness.zip). Из интерактивной сессии запустите `run-native-poppler-stop.ps1` с EXE `026df55`, полным SHA исходника и SHA-256 EXE из [квитанции сборки](build-receipt.json). Укажите локальные MiKTeX, Poppler и запись пути к шрифтам. Нагрузка содержит 60 000 векторных штрихов на первой странице. Наблюдатель связывает реальный процесс `pdftoppm` с PID Studio и входным PDF. Обвязка подставляет только пути диалога открытия.

Для независимой сверки оригинального архива, процесса, нативных ответов, исходников, растров и PDF нужны Python, PyMuPDF и Pillow.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-poppler-stop'
$helper = 'insights/evidence/2027-01-02-sci142-axis-sequence/verify-sci142-axis-sequence-native.py'
python -X utf8 -B "$proof/verify-poppler-stop-native.py" --proof "$proof/Win11-026df55-poppler-stop.zip" --receipt "$proof/build-receipt.json" --axis-helper $helper
```
