// Register only the Web Awesome components and local resources used by the app.
// This module is imported by the browser entry point, so headless model and UI
// unit tests never need to evaluate the custom element definitions.
import "./webawesome-icons";
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/textarea/textarea.js";
import "@awesome.me/webawesome/dist/components/select/select.js";
import "@awesome.me/webawesome/dist/components/checkbox/checkbox.js";
import "@awesome.me/webawesome/dist/components/toast-item/toast-item.js";
import "@awesome.me/webawesome/dist/components/tooltip/tooltip.js";
import "@awesome.me/webawesome/dist/components/popup/popup.js";
import "@awesome.me/webawesome/dist/translations/it.js";
import "@awesome.me/webawesome/dist/translations/ru.js";
import "@awesome.me/webawesome/dist/styles/themes/default.css";
import "@/styles/webawesome.css";
