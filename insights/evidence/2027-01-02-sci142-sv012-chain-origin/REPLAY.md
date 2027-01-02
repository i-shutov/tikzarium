# Повтор нативной проверки SV-012

Распакуйте [комплект Win11](Win11-native-sv012-chain-origin-harness-v2.zip). Запустите `run-native-sv012-chain-origin.ps1` в интерактивной сессии с точным EXE `06326e2`, полным SHA, SHA-256 из [квитанции](build-receipt.json), подготовленной конфигурацией MiKTeX и записью пути к шрифтам.

Для независимой сверки нужны Python, PyMuPDF и Pillow. Выполните из корня репозитория.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-sv012-chain-origin'
$source = 'roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-012/figure.tex'
$helper = 'insights/evidence/2027-01-02-sci142-axis-sequence/verify-sci142-axis-sequence-native.py'
python -X utf8 -B "$proof/verify-sv012-chain-native.py" "$proof/Win11-06326e2-SV012-chain-origin.zip" "$proof/build-receipt.json" $source $helper
```

Сверка включает положение каждой вершины, точки управления скруглениями, узел `z0`, направляющие, оси и синюю кривую относительно неподвижных осей. [Машиночитаемый результат](results.json).
