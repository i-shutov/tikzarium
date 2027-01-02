# Повтор нативной проверки порядка заливок

Распакуйте [комплект Win11](Win11-native-sc-geo-007-harness.zip). По его README запустите `run-native-sc-geo-007.ps1` с `-Case SC-GEO-007`, точным EXE и квитанцией его сборки. Сценарий открывает свою копию `.tex` в Studio, сверяет семь точек Sketch и выполняет один Build.

Для независимой сверки оригинального ZIP нужны Pillow и PyMuPDF. Положите `verify-sc-geo-007-native.py` рядом с `fixtures.json` и каталогом `fixtures` из комплекта. Передайте пути к [оригинальному ZIP](Win11-683d541-clip-paint-order.zip) и [квитанции](build-receipt.json).

```powershell
python -X utf8 -B verify-sc-geo-007-native.py Win11-683d541-clip-paint-order.zip --receipt build-receipt.json
```

Верификатор читает кадр Sketch, проверяет привязку точек и событий к строкам Инспектора, сверяет хеши исходника и артефактов и растрирует оригинальный PDF при 144 dpi. [Диагностический ZIP ae70ffe](Win11-ae70ffe-clip-paint-diagnostic.zip) содержит кадр и остановку проверки допуска цвета до выбора команд.
