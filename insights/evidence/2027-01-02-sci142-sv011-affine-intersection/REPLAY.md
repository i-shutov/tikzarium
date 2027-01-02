# Повтор нативной проверки SV-011

Распакуйте [комплект Win11](Win11-native-sv011-affine-intersection-harness-v2.zip). Запустите `run-native-sv011-affine-intersection.ps1` в интерактивной сессии с точным EXE `a101219`, полным SHA, SHA-256 из [квитанции](build-receipt.json), подготовленной конфигурацией MiKTeX и записью пути к шрифтам.

Для независимой сверки нужны Python, PyMuPDF и Pillow. Выполните из корня репозитория.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-sv011-affine-intersection'
$source = 'roadmap/Tikzarium_Scientific_142_R4/fixtures/SR/SV-011/figure.tex'
$helper = 'insights/evidence/2027-01-02-sci142-axis-sequence/verify-sci142-axis-sequence-native.py'
python -X utf8 -B "$proof/verify-sv011-affine-native.py" "$proof/Win11-a101219-SV011-affine-intersection.zip" "$proof/build-receipt.json" $source $helper
```

Сверка связывает три исходных PDF с ревизиями и тремя оригинальными `.fls`. Отдельно проверяются центры маркеров, обе синие кривые, радиус и неподвижная направляющая. [Машиночитаемый результат](results.json).
