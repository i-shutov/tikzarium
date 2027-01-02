# Повтор нативной проверки составного клипа

Распакуйте [комплект Win11](Win11-native-sc-geo-007-compound-harness.zip). Для нового прогона запустите `run-native-sc-geo-007-compound.ps1` по README комплекта с точным EXE `514810f`, SHA коммита, SHA-256 EXE и подготовленными путями MiKTeX и шрифтов.

Для независимой сверки сохранённого прогона нужны Pillow и PyMuPDF. Параметр `--fixture` указывает на каталог распакованного комплекта. Из корня репозитория запустите следующую команду.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-compound-clip'
$pixel = 'insights/evidence/2027-01-02-sci142-clip-paint-order/verify-sc-geo-007-native.py'
$qa = 'insights/evidence/2027-01-02-sci142-axis-sequence/verify-sci142-axis-sequence-native.py'
python -X utf8 -B "$proof/verify-sc-geo-007-compound-native.py" --fixture unpacked --native-proof "$proof/Win11-514810f-compound-clip.zip" --receipt "$proof/build-receipt.json" --pixel-helper $pixel --qa-helper $qa
```

Верификатор сверяет фактический кадр Sketch, события указателя, строки Инспектора, геометрию и видимые цвета из нативного PDF. [Машиночитаемый отчёт](results.json) · [Отрицательные контроли](negative-controls.json).
