# Плагины

[English](PLUGINS.md) · [Italiano](PLUGINS.it.md)

Контракт плагинов определён в [src/plugins/api.ts](../src/plugins/api.ts).

## Что такое плагин

Плагин представляет собой **ES-модуль** (`.js`), который редактор загружает через динамический `import()`. Плагины добавляют команды, пункты контекстного меню, правила проверки, экспорт, обозначения разъёмов, названия цветов, секции панели и переводы.

Плагин поставляется как готовый JavaScript и запускается без сборки. Он получает интерфейсы редактора из `api`, переданного в `activate`. Псевдонимы `@/...` и импорты внутренних модулей редактора недоступны.

В `public/plugins/` есть два готовых примера.

| Файл                                 | Идентификатор      | Возможности                                                  |
| ------------------------------------ | ------------------ | ------------------------------------------------------------ |
| `public/plugins/metraggi.js`         | `metraggi`         | Подсчёт длин по типу оболочки и правило проверки длин ветвей |
| `public/plugins/connettore-tondo.js` | `connettore-tondo` | Обозначение круглого разъёма и коды цветов DIN 47002         |

## Экспортируемый объект

Модуль должен экспортировать объект `HarnessPlugin` по умолчанию.

```ts
interface HarnessPlugin {
  /** Уникальный постоянный идентификатор плагина и его хранилища. */
  id: string;
  /** Имя в панели Plugins. */
  name: string;
  version?: string;
  author?: string;
  description?: string;
  activate(api: PluginAPI): void | Promise<void>;
  deactivate?(): void;
}
```

Сохраняйте `id` после первого выпуска. По нему редактор находит плагин между запусками и связывает его с данными `api.storage`.

## Жизненный цикл

1. **Загрузка.** Загрузчик импортирует модуль по URL или из сохранённого исходника и читает экспорт по умолчанию.
2. **`activate(api)`.** Зарегистрируйте здесь всё, что добавляет плагин. Метод может быть `async`. Загрузчик дождётся выполнения промиса.
3. **Работа.** Зарегистрированные возможности доступны, пока плагин включён.
4. **`deactivate()`** и функции из **`api.onDispose(fn)`** вызываются при отключении или удалении. Реализовывать `deactivate()` необязательно.

Загрузчик собирает функции, отменяющие регистрацию. При отключении он вызывает их, и команды, пункты меню, правила и форматы экспорта исчезают без перезагрузки. Передавайте в `api.onDispose` очистку ресурсов самого плагина, например таймеров, обработчиков на `document`, экземпляров `AbortController` и соединений.

Загрузчик перехватывает ошибки загрузки, `activate` и зарегистрированных обработчиков. В панели плагинов появится статус ошибки, а редактор продолжит работу.

- Пункт уже открытого меню может получить щелчок после отключения плагина. Установите флаг `disposed` в `onDispose` и проверяйте его в обработчике. Так работают оба примера.
- `api.colors.registerName` и `api.i18n.add` пополняют словари. Зарегистрированные названия цветов и переводы распознаются после отключения.

## Интерфейс PluginAPI

```ts
interface PluginAPI {
  /** Идентификатор, указанный плагином. */
  readonly id: string;
  /** Версия редактора для совместимости с разными выпусками. */
  readonly appVersion: string;
  /** Перевод на активный язык: t("key", { name: "value" }). */
  readonly t: (key: string, params?: Record<string, string | number>) => string;

  /* --- документ --- */
  getDoc(): HarnessDoc;
  /** Один шаг отмены. Возвращает false, если документ не изменился. */
  edit(mutate: (doc: HarnessDoc) => void, reason?: string): boolean;
  getSelection(): Selection | null;
  select(selection: Selection | null): void;

  /* --- расширения --- */
  commands: {
    register(command: {
      id: string;
      /** Ключ перевода заголовка в палитре команд (Ctrl+K). */
      titleKey: string;
      /** Объявление сочетания клавиш, например "Ctrl+Alt+M". */
      shortcut?: string;
      run(app: AppContext): void | Promise<void>;
    }): void;
  };
  menu: {
    /** Вызывается при открытии контекстного меню и возвращает дополнительные пункты. */
    contribute(fn: (ctx: { target: Selection | null; world: Point; app: AppContext }) => MenuItem[]): void;
  };
  validation: { addRule(rule: ValidationRule): void };
  exporters: { register(exporter: Exporter): void };
  symbols: { registerConnector(symbol: ConnectorSymbol): void };
  colors: { registerName(name: string, hex: string): void };
  i18n: { add(locale: "it" | "en", messages: Record<string, string>): void };

  /* --- интерфейс --- */
  ui: {
    toast(message: string): void;
    confirm(options: {
      title: string;
      body: string;
      confirmLabel?: string;
      cancelLabel?: string;
      danger?: boolean;
    }): Promise<boolean>;
    prompt(options: {
      title: string;
      label: string;
      value?: string;
      placeholder?: string;
    }): Promise<string | null>;
    /** Дополнительная секция панели свойств. */
    sidebarSection(
      section: (container: HTMLElement, selection: Selection | null, app: AppContext) => void,
    ): void;
  };

  /* --- события, хранилище, очистка --- */
  events: { on(event: "doc" | "selection" | "load", fn: (payload: unknown) => void): () => void };
  storage: { get<T>(key: string, fallback: T): T; set(key: string, value: unknown): void };
  onDispose(fn: () => void): void;
}
```

### Используемые типы

```ts
type EntityType = "node" | "segment" | "inline" | "table";
interface Selection {
  type: EntityType;
  id: string;
}
interface Point {
  x: number;
  y: number;
}

type MenuItem =
  | { label: string; run: () => void; danger?: boolean; disabled?: boolean; shortcut?: string }
  | { separator: true }
  | { header: string };

interface ValidationRule {
  id: string;
  run(ctx: {
    doc: HarnessDoc;
    t: Translate;
    tables: CavityTable[]; // Уже распознанные таблицы контактов
    byOwner: Map<string, CavityTable>; // Индекс по имени разъёма
  }): Issue[];
}

interface Issue {
  rule: string;
  severity: "error" | "warning";
  message: string;
  target?: Selection; // Элемент, к которому можно перейти из отчёта
}

interface Exporter {
  id: string;
  labelKey: string;
  run(app: AppContext): void | Promise<void>;
}

interface ConnectorSymbol {
  id: string; // Хранится в node.style и в файле .json
  labelKey: string; // Ключ перевода названия в меню
  tip: number; // Расстояние от начала координат до конца обозначения для размещения подписи
  draw(group: SVGGElement): void;
  hidden?: boolean;
  role?: "housing" | "termination"; // Таблица корпусов или оконцеваний. Без role обозначение отсутствует в обеих
}
```

Команды и пункты меню получают `AppContext` из `src/app/context.ts`. В нём доступны `store`, `renderer`, `schematic`, `t`, `dialogs`, `toast`, `commands`, `plugins`, `exporters`, `doc`, `version`, а также `refreshUi()`, `refreshProps()`, `showReport()`, `openFilePicker()` и `pickCsv()`. Границы чертежа можно получить через `app.renderer.contentBBox()`. Представление `app.schematic` предоставляет `fitView()`, `zoomBy()` и `centerOnBox(name)`. Метод `invalidate()` сбрасывает расчёты схемы после изменения документа в обход `store`. Редактируйте документ через `store` или `api.edit`, чтобы обновления обрабатывались автоматически.

### Соглашения

- Выводите текст через `t("key")`. Регистрируйте ключи в `api.i18n.add` для обоих языков редактора, `it` и `en`. Используйте имена вида `plugin.<id>.<name>`.
- Изменяйте документ только через `api.edit`. Прямое изменение обходит историю, автосохранение и перерисовку.
- Начинайте идентификаторы команд, правил и обозначений с `id` плагина, чтобы избежать совпадений.
- Для диалогов используйте `api.ui.confirm` и `api.ui.prompt`. Браузерные `alert`/`confirm`/`prompt` обходят оформление приложения.
- Поддерживайте работу офлайн. Плагину следует обходиться без внешних зависимостей.

## Установка

Нажмите кнопку **Plugins** на верхней панели и выберите способ установки.

- **From URL.** Введите адрес ES-модуля. Для встроенных примеров можно указать `plugins/metraggi.js` или `plugins/connettore-tondo.js`. Файлы из `public/plugins/` попадают в папку `plugins/` в корне сайта. Внешний сервер должен быть доступен и отдавать заголовки CORS, разрешающие импорт.
- **From file.** Выберите файл `.js`. Редактор сохранит текст модуля в браузере, поэтому плагин будет работать офлайн и после перезапуска.

Список плагинов, состояния и данные `api.storage` хранятся в `localStorage` только в текущем браузере. При переносе чертежа в файле `.json` плагины и их данные остаются на прежнем устройстве.

### Полномочия плагинов

Плагин выполняется **в контексте страницы без песочницы**. Как и редактор, он имеет доступ к чертежу, DOM, `localStorage` и сети. Такой доступ позволяет плагину читать и рисовать на листе. Загрузчик перехватывает ошибки, а модуль исполняется с полномочиями страницы.

Устанавливайте плагины из известного источника и проверяйте код перед установкой. Установка из файла закрепляет проверенную копию. При установке по URL редактор загружает текущий модуль с этого адреса при запуске. Общие правила описаны в [политике безопасности](../SECURITY.ru.md).

## Шаблон плагина

```js
export default {
  id: "my-plugin",
  name: "My plugin",
  version: "1.0.0",
  author: "Your Name",
  description: "What it adds, in one line.",

  activate(api) {
    let disposed = false;
    api.onDispose(() => {
      disposed = true;
    });

    api.i18n.add("it", { "plugin.my-plugin.hello": "Ciao dal plugin" });
    api.i18n.add("en", { "plugin.my-plugin.hello": "Hello from the plugin" });

    api.commands.register({
      id: "my-plugin.hello",
      titleKey: "plugin.my-plugin.hello",
      run() {
        if (disposed) return;
        api.ui.toast(api.t("plugin.my-plugin.hello"));
      },
    });
  },
};
```

После включения команда сразу появится в палитре `Ctrl+K` с переведённым заголовком.

## Примеры

### `public/plugins/metraggi.js`

Пример показывает запись на лист по команде, проверку, переводы и работу с хранилищем плагина.

- `parseLengthMm(value)` переводит написанные вручную длины в миллиметры, например `"600 mm"`, `"1,2 m"`, `"30 cm"`, `"12 ft"` и `"18\""`. Нераспознанный текст, например `"tbd"`, даёт `null`. Число без единицы трактуется как миллиметры, единица чертежа.
- Оболочка обозначается меткой на ветви, например `COR ø13`, `GUAINA` или `NASTRO`. Плагин распознаёт метки защитного покрытия регулярным выражением. Ветви без подходящей метки, например с одной меткой `FUS 15A`, попадают в группу без оболочки.
- Команда суммирует длины по группам, сортирует их по убыванию, добавляет строку с ветвями без измеренной длины и подводит итог. Таблица записывается через `api.edit`. Её идентификатор хранится в `api.storage`, поэтому повторный вызов обновляет ту же таблицу. При первом запуске она ставится справа от чертежа с помощью `app.renderer.contentBBox()`.
- Правило `metraggi.missing-length` проверяет ветви и сообщает о длинах, которые не удалось прочитать. `target` позволяет перейти к ветви из отчёта.

### `public/plugins/connettore-tondo.js`

Пример добавляет обозначение разъёма, связывает его с таблицей корпусов и регистрирует названия цветов.

- `api.symbols.registerConnector` добавляет стиль `round`. SVG-группа, переданная в `draw(g)`, уже повёрнута так, что провод подходит **справа**, а начало координат находится на узле. Обозначение рисуется в сторону отрицательной оси _x_. Расстояние `tip` позволяет разместить подпись, не перекрыв обозначение.
- Идентификатор `"round"` хранится в `node.style` и в `.json`. При отключённом плагине редактор использует стандартное обозначение, сохраняя значение стиля в документе.
- `role: "housing"` помещает обозначение в таблицу корпусов, `"termination"` в таблицу оконцеваний. Без `role` оно доступно вне обеих таблиц. Разъём получает это обозначение при выборе соответствующего корпуса.
- `api.colors.registerName` регистрирует коды DIN 47002 `sw` (чёрный), `rt` (красный), `ge` (жёлтый), `gn` (зелёный), `bl` (синий), `br` (коричневый), `ws` (белый), `gr` (серый) с оттенками встроенной палитры. `ge/sw` даёт тот же двухцветный образец, что и `yellow/black`.
