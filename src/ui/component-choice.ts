import type { LibraryComponentType } from "@/core/component-library";
import { componentKey, libraryComponentChoices, sourceComponentId } from "@/core/document-components";
import type { HarnessDoc } from "@/core/types";
import type { Translate } from "@/i18n";

export type ChoiceVersionLabel = (id: string, type: LibraryComponentType, label: string) => string;

/** A chooser holds its library revision until closed, so index its editions once. */
export function componentChoiceVersionLabels(doc: HarnessDoc, t: Translate): ChoiceVersionLabel {
  const current = libraryComponentChoices(doc);
  const currentIds = new Set(current.map(({ type, id }) => componentKey(type, id)));
  const choices = new Map(
    [...(doc.components ?? []), ...current].map((component) => [
      componentKey(component.type, component.id),
      component,
    ]),
  );
  const versions = new Map<string, number>();
  for (const component of choices.values()) {
    const source = componentKey(component.type, sourceComponentId(component));
    versions.set(source, (versions.get(source) ?? 0) + 1);
  }
  return (id, type, label) => {
    const key = componentKey(type, id);
    const choice = choices.get(key);
    if (!choice || (versions.get(componentKey(type, sourceComponentId(choice))) ?? 0) < 2) return label;
    return `${label} · ${currentIds.has(key) ? t("library.choice.currentVersion") : t("library.choice.savedVersion", { id })}`;
  };
}
