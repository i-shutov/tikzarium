# Повтор нативной проверки треугольного выреза

Распакуйте [комплект Win11](Win11-native-sc-geo-007-polygon-harness.zip). Для нового прогона запустите `run-native-sc-geo-007-polygon.ps1` по README комплекта с точным EXE `e416f40`, SHA коммита, SHA-256 EXE и подготовленными путями MiKTeX и шрифтов.

Для независимой сверки сохранённого прогона нужны Pillow и PyMuPDF. Параметр `--fixture` указывает на каталог распакованного комплекта. Из корня репозитория запустите следующую команду.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-polygon-clip'
$pixel = 'insights/evidence/2027-01-02-sci142-clip-paint-order/verify-sc-geo-007-native.py'
$qa = 'insights/evidence/2027-01-02-sci142-axis-sequence/verify-sci142-axis-sequence-native.py'
python -X utf8 -B "$proof/verify-sc-geo-007-polygon-native.py" --fixture unpacked --native-proof "$proof/Win11-e416f40-polygon-clip.zip" --receipt "$proof/build-receipt.json" --pixel-helper $pixel --qa-helper $qa
```

Верификатор независимо сверяет 12 кликов, текущий Build, исходный `.fls`, цвета и направленные векторные контуры. [Машиночитаемый отчёт](results.json) · [Отрицательные контроли](negative-controls.json).
