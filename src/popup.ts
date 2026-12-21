// Each renderer has its own custom element registry. Load Web Awesome in
// this window before the owning editor constructs any controls in its DOM.
import "./styles/app.css";
import "./styles/production.css";
import "./styles/production-settings.css";
import "./styles/revisions.css";
import "./ui/webawesome";
import "./styles/popup.css";
import { initTooltips } from "./ui/tooltip";

document.documentElement.dataset["desktop"] = "true";
initTooltips(true);
document.documentElement.dataset["popupReady"] = "true";
