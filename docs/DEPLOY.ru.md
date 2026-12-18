# Сборка настольного приложения

[English](DEPLOY.md) · [Italiano](DEPLOY.it.md)

Установите Node.js 22.12 или новее. В корневой папке проекта выполните команды.

```bash
npm install
npm run desktop
```

Команда собирает интерфейс в `dist/` и запускает локальное приложение Electron.

## Windows 10/11 x64

```bash
npm run package:win
```

Пакет создаётся в папке `dist-desktop/Harness Designer-win32-x64/`. Запустите из неё `Harness Designer.exe`. При переносе приложения копируйте папку целиком.

## macOS на Apple Silicon (arm64)

```bash
npm run package:mac
```

Команда автоматически устанавливает зависимости проекта, включая зависимости для разработки, перед сборкой приложения. При сборке на macOS создаётся `dist-desktop/Harness Designer-darwin-arm64/Harness Designer.app`.

Пакет для macOS предпочтительно собирать на Mac. При сборке пакета macOS на Windows без прав на создание символических ссылок используется Python 3 и стандартный раннер для создания архива `dist-desktop/Harness Designer-darwin-arm64.zip`. Распакуйте архив на Mac.

Оба пакета создаются локально без подписи. Для проверки готового приложения macOS нужен Mac. Пакеты включают Electron и локальные ресурсы интерфейса, поэтому собранное приложение работает офлайн.
