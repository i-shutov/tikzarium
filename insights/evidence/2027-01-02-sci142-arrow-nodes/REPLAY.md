# Повтор нативной проверки стрелочных узлов

Распакуйте [комплект Win11](Win11-native-sc-geo-010-harness-v2.zip). Запустите `run-native-sc-geo-010.ps1` согласно README комплекта с точным EXE `8e6da92`, SHA коммита, SHA-256 EXE и подготовленными путями MiKTeX и шрифтов.

Для независимой сверки оригинального ZIP нужен PyMuPDF. Параметр `--fixture` указывает на каталог распакованного комплекта. Из корня репозитория запустите следующую команду.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-arrow-nodes'
$axis = 'insights/evidence/2027-01-02-sci142-axis-sequence'
python -X utf8 -B "$proof/verify-sc-geo-010-native.py" --fixture unpacked --native-proof "$proof/Win11-8e6da92-arrow-nodes.zip" --receipt "$proof/build-receipt.json" --qa-helper "$axis/verify-sci142-axis-sequence-native.py"
```

Верификатор сверяет реальные фигуры Sketch, доверенные события указателя, два Undo, байты исходника и ревизии Build, оригинальные PDF и `.fls`. [Машиночитаемый отчёт](results.json) · [Отрицательные контроли](negative-controls.json).
