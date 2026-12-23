# Плагины

[English](PLUGINS.md) · [Italiano](PLUGINS.it.md)

Контракт плагинов определён в [src/plugins/api.ts](../src/plugins/api.ts).

Настольное приложение поставляется без плагинов, загрузка сторонних плагинов отключена. Здесь описан API расширений, сохранённый в исходном коде.

## Что такое плагин

Плагин представляет собой **ES-модуль** (`.js`), который редактор загружает через динамический `import()`. Плагины добавляют команды, пункты контекстного меню, правила проверки, экспорт, обозначения разъёмов, названия цветов, секции панели и переводы.

Плагин поставляется как готовый JavaScript и запускается без сборки. Он получает интерфейсы редактора из `api`, переданного в `activate`. Псевдонимы `@/...` и импорты внутренних модулей редактора недоступны.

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

1. **Загрузка.** Загрузчик импортирует модуль из ресурсов сборки и читает экспорт по умолчанию.
2. **`activate(api)`.** Зарегистрируйте здесь всё, что добавляет плагин. Метод может быть `async`. Загрузчик дождётся выполнения промиса.
3. **Работа.** Зарегистрированные возможности доступны, пока плагин включён.
4. **`deactivate()`** и функции из **`api.onDispose(fn)`** вызываются при отключении или удалении. Реализовывать `deactivate()` необязательно.

Загрузчик собирает функции, отменяющие регистрацию. При отключении он вызывает их, и команды, пункты меню, правила и форматы экспорта исчезают без перезагрузки. Передавайте в `api.onDispose` очистку ресурсов самого плагина, например таймеров, обработчиков на `document`, экземпляров `AbortController` и соединений.

Загрузчик перехватывает ошибки загрузки, `activate` и зарегистрированных обработчиков. В панели плагинов появится статус ошибки, а редактор продолжит работу.

- Пункт уже открытого меню может получить щелчок после отключения плагина. Установите флаг `disposed` в `onDispose` и проверяйте его в обработчике.
- `api.colors.registerName` пополняет словарь названий цветов: зарегистрированное название остаётся после отключения. Переводы `api.i18n.add` и `api.i18n.registerLocale` хранятся в отдельном слое плагина, отзываются при отключении и не могут перезаписать встроенные ключи.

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
  i18n: {
    /** Свои строки; встроенные ключи защищены и не перезаписываются. */
    add(locale: string, messages: Record<string, string>): void;
    /** Новый язык с названием и строками плагина. */
    registerLocale(locale: string, name: string, messages: Record<string, string>): void;
  };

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
  id: string; // Хранится в node.style и в файле чертежа
  labelKey: string; // Ключ перевода названия в меню
  tip: number; // Расстояние от начала координат до конца обозначения для размещения подписи
  draw(group: SVGGElement): void;
  hidden?: boolean;
  role?: "housing" | "termination"; // Категория обозначения компонента
}
```

Команды и пункты меню получают `AppContext` из `src/app/context.ts`. В нём доступны `store`, `renderer`, `schematic`, `t`, `dialogs`, `toast`, `commands`, `plugins`, `exporters`, `doc`, `version`, а также `refreshUi()`, `refreshProps()`, `showReport()`, `openFilePicker()` и `pickCsv()`. Границы чертежа можно получить через `app.renderer.contentBBox()`. Представление `app.schematic` предоставляет `fitView()`, `zoomBy()` и `centerOnBox(name)`. Метод `invalidate()` сбрасывает расчёты схемы после изменения документа в обход `store`. Редактируйте документ через `store` или `api.edit`, чтобы обновления обрабатывались автоматически.

### Соглашения

- Выводите текст через `t("key")`. Регистрируйте собственные ключи в `api.i18n.add` для всех языков редактора (`it`, `en` и `ru`). Используйте имена вида `plugin.<id>.<name>`. Встроенные ключи перезаписать нельзя, а переводы плагина удаляются при его отключении.
- Изменяйте документ только через `api.edit`. Прямое изменение обходит историю, автосохранение и перерисовку.
- Начинайте идентификаторы команд, правил и обозначений с `id` плагина, чтобы избежать совпадений.
- Для диалогов используйте `api.ui.confirm` и `api.ui.prompt`. Браузерные `alert`/`confirm`/`prompt` обходят оформление приложения.
- Поддерживайте работу офлайн. Плагину следует обходиться без внешних зависимостей.

## Загрузчик расширений

Настройки плагинов и данные `api.storage` хранятся в локальном профиле приложения отдельно от файлов чертежей.

### Полномочия плагинов

Плагины выполняются в контексте процесса отрисовки редактора и получают доступ к чертежу и ограниченному настольному интерфейсу. Загрузчик перехватывает ошибки плагинов. Устройство полномочий приложения описано в [политике безопасности](../SECURITY.ru.md).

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

## Обозначения разъёмов и цвета

Штатный отрисовщик определяет обозначение круглого корпуса `round`. Идентификатор хранится в `node.style` в существующих JSON-чертежах, а отрисовка работает независимо от прежних настроек плагина. Штатная палитра распознаёт коды DIN 47002, например `ge/sw`.

При разработке расширений `api.symbols.registerConnector` принимает функцию отрисовки `draw(g)`. SVG-группа повёрнута так, что провод подходит справа, а начало координат находится на узле. Обозначение рисуется в сторону отрицательной оси _x_. Расстояние `tip` используется при размещении подписи. Роли `housing` и `termination` относят обозначения к соответствующим формам компонентов. `api.colors.registerName` регистрирует дополнительные названия цветов.
