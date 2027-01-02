# Повтор нативной проверки AK-F20_2

Распакуйте [комплект Win11](Win11-native-akf202-projection-harness-v2.zip). Запустите `run-native-akf202-projection.ps1` по README комплекта с EXE из `20a000f44c70ddfc5cd720f2acf154fa8f45ffcc`, его SHA-256 из [квитанции сборки](build-receipt.json), подготовленной конфигурацией MiKTeX и записью пути к шрифтам. В интерактивной сессии трекер проверит клик по видимому штриху и клик на линии за кубическим клипом, затем выполнит штатные Save, Build и Undo.

Для независимой сверки нужны Python, PyMuPDF и Pillow. Запустите из корня репозитория и укажите в `--fixture` каталог распакованного комплекта.

```powershell
$proof = 'insights/evidence/2027-01-02-sci142-akf202-projection'
$canonical = 'roadmap/Tikzarium_Scientific_142_R4/fixtures/AK/F20_2/figure.tex'
$archived = 'insights/evidence/2027-01-01-sci142-r4/Win11-cae40eb-AKF202-L3.zip'
$geometry = 'insights/evidence/2027-01-02-sci142-functional-review/ak-f20_2-vector-baseline.json'
$qa = 'insights/evidence/2027-01-02-sci142-axis-sequence/verify-sci142-axis-sequence-native.py'
python -X utf8 -B "$proof/verify-sci142-akf202-native.py" --fixture unpacked `
  --canonical $canonical --archive-baseline $archived --geometry-baseline $geometry `
  --qa-helper $qa --expected-commit 20a000f44c70ddfc5cd720f2acf154fa8f45ffcc `
  --native-proof "$proof/Win11-20a000f-AKF202-projection.zip" --receipt "$proof/build-receipt.json"
```

Сверка выводит три набора штрихов и кубический клип по оригинальным PDF, проверяет привязку SVG к источнику, исходные `.tex` и `.fls`, растр после Undo и происхождение EXE. [Результаты](results.json) · [Прогон на shiny239](shiny239-20a000f.log).
