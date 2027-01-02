# Повтор нативной проверки относительных отрезков

Проверяемая сборка использует точный Git-коммит `2040fe162673b53ebc548e8db166c3e20b8d5b5d` и профиль `dev/custom-protocol` с вшитым фронтендом. Сценарий передаёт путь к отдельной копии `.tex` через подмену ответа файлового диалога. Открытие файла, перетаскивание в Sketch, Save, Build и Undo выполняет Studio.

Распакуйте [комплект сценария](Win11-native-sci142-relative-line-drag-harness.zip). Для повторного запуска используйте параметры из его `README.md`. `AK-DRAG_BOTH` проверяет `+` и `++` на одном исходнике с CRLF и вложенными `shift`, `rotate`, `scale`. `AK-F13_13` использует полный канонический рисунок R4 и выбирает строку 22.

Для офлайн-сверки поместите `verify-sci142-relative-line-drag-native.py` рядом с `fixtures.json` и каталогом `fixtures` из распакованного комплекта. Используйте оригинальные ZIP прогонов из [архива доказательств](Win11-2040fe1-relative-line-drag.zip) и отдельную [квитанцию сборки](build-receipt.json). В окружении Python должен быть установлен PyMuPDF.

```powershell
python -X utf8 -B verify-sci142-relative-line-drag-native.py `
  --receipt build-receipt.json `
  --proof <native-plus-and-plusplus.zip> --expect AK-DRAG_BOTH `
  --proof <native-ak-f13_13.zip> --expect AK-F13_13
```

Проверка сверяет цель реального жеста, матрицу SVG, байты исходника до и после Save, ревизию каждого Build, оригинальный `.fls`, концы отрезка и остальные контуры PDF. Повторный Save и Build после одного Undo должны вернуть исходник, векторы и растр.
