# Иконки настольного приложения

[English](DESKTOP_ICON_PLAN.md) · [Italiano](DESKTOP_ICON_PLAN.it.md)

- [x] В `scripts/package-desktop.mjs` передать Electron Packager готовые иконки `icon/HarnessDesigner.ico` для Windows x64 и `icon/macOS/HarnessDesigner.icns` для macOS arm64. Включить оба ресурса в изменение.
- [x] В `scripts/package-mac-zip.py` заменить иконку приложения, указанную в `Info.plist`, при сборке ZIP для macOS в Windows. Проверить замену и сохранить существующие проверки остальных файлов Electron и приложения.
- [x] Выполнить `npm run package:win` и `npm run package:mac`. Проверить иконку в исполняемом файле Windows и иконку, указанную в plist пакета macOS. Запустить существующие тесты и обновить граф кода.

Пакет Windows успешно собран в локальной тестовой копии после ошибки `EPERM` при переименовании временного каталога Packager в рабочей папке проекта. Проверенный пакет скопирован в `dist-desktop/`, хеши всех файлов сверены. Все восемь кадров иконки Windows и ICNS в ZIP для macOS совпали с предоставленными ресурсами. Пройдены все 1001 тест редактора и 37 тестов настольного приложения. Нативный запуск на macOS не проверялся.
