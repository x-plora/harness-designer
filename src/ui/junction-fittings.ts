import type { AppContext } from "@/app/context";
import { componentChoiceLabel } from "@/core/document-components";
import { findNode, findSegment, nodeDegree } from "@/core/doc";
import {
  inferJunctionOutlets,
  junctionFittingChoices,
  junctionRoutes,
  setJunctionProtection,
} from "@/core/junction-fittings";
import type {
  HarnessDoc,
  JunctionFittingAssignment,
  JunctionOutlet,
  JunctionOutletSegments,
} from "@/core/types";
import { junctionFittingPreview } from "@/render/junction-fittings";
import type WaSelect from "@awesome.me/webawesome/dist/components/select/select.js";
import { componentChoiceVersionLabels } from "./component-choice";
import { openDialog } from "./dialogs";
import { createSelect, getSelectValue, setSelectValue, type SelectChoice } from "./form-controls";

export function canEditJunctionFitting(doc: HarnessDoc, id: string): boolean {
  const node = findNode(doc, id);
  return !!node && (!!node.junctionProtection || (node.kind === "junction" && nodeDegree(doc, id) === 3));
}

function selectField(select: WaSelect, text: string): HTMLElement {
  const field = document.createElement("div");
  field.className = "field";
  select.label = text;
  field.append(select);
  return field;
}

export async function openJunctionFitting(app: AppContext, id: string, opened: HarnessDoc): Promise<void> {
  const { t, store } = app;
  const node = findNode(opened, id);
  if (app.doc !== opened || !node || !canEditJunctionFitting(opened, id)) {
    app.toast.error(t("junctionFitting.stale"));
    return;
  }

  const versionLabel = componentChoiceVersionLabels(opened, t);
  const products = new Map(junctionFittingChoices(opened).map((product) => [product.id, product]));
  const routes = junctionRoutes(opened, id);
  const canAssign = node.kind === "junction" && routes.length === 3;
  const neighbor = (segment: ReturnType<typeof findSegment>) =>
    segment && findNode(opened, segment.a === id ? segment.b : segment.a);
  const signature = (current = junctionRoutes(opened, id)): string =>
    JSON.stringify([
      findNode(opened, id),
      current.map((route) => {
        const segment = findSegment(opened, route.segmentId);
        const near = neighbor(segment);
        return [route, segment?.a, segment?.b, findNode(opened, route.endId), near?.x, near?.y];
      }),
    ]);
  const before = signature(routes);
  const initial = node.junctionProtection;
  let productId = initial?.productId ?? "";
  let outletSegments: JunctionOutletSegments = { ...initial?.outletSegments };
  const routesById = new Map(routes.map((route) => [route.segmentId, route]));
  const names = routes.map(({ endId }) => findNode(opened, endId));
  const labelledRoutes = routes.map(({ segmentId, endId, conduitNw }, index) => {
    const endNode = names[index];
    const name = endNode?.name.trim();
    const location = endNode ? `(${endNode.x}, ${endNode.y})` : endId;
    const end = name
      ? names.some((other, otherIndex) => otherIndex !== index && other?.name.trim() === name)
        ? `${name} ${location}`
        : name
      : location;
    const near = neighbor(findSegment(opened, segmentId));
    return {
      segmentId,
      direction: near ? `(${near.x}, ${near.y})` : "",
      label:
        conduitNw === undefined
          ? t("junctionFitting.routeUnknown", { end })
          : t("junctionFitting.route", { end, nw: conduitNw }),
    };
  });
  const routeOptions = labelledRoutes.map((route) => {
    const others = labelledRoutes.filter((other) => other !== route && other.label === route.label);
    if (!others.length) return route;
    const showId = !route.direction || others.some(({ direction }) => direction === route.direction);
    return {
      segmentId: route.segmentId,
      label: [route.label, route.direction, showId ? route.segmentId : ""].filter(Boolean).join(" · "),
    };
  });

  const assignmentError = (): string => {
    const chosen = Object.values(outletSegments);
    if (new Set(chosen).size !== chosen.length) return t("junctionFitting.duplicate");
    const disconnected = chosen.find((segmentId) => !routesById.has(segmentId));
    return disconnected ? t("junctionFitting.disconnectedRoute", { id: disconnected }) : "";
  };

  const result = await openDialog<JunctionFittingAssignment | null | undefined>({
    title: t("junctionFitting.title"),
    confirmLabel: t("dialog.confirm"),
    cancelLabel: t("dialog.cancel"),
    canConfirm: () => !productId || (canAssign && products.has(productId) && !assignmentError()),
    confirmValue: () => (productId ? { productId, outletSegments } : null),
    cancelValue: () => undefined,
    fillBody: (body) => {
      const productChoices: SelectChoice[] = [{ value: "", label: t("catalog.none") }];
      for (const product of products.values()) {
        if (!canAssign && product.id !== initial?.productId) continue;
        const sizes = product.outlets.map(({ nw }) => nw).join("–");
        productChoices.push({
          value: product.id,
          label: versionLabel(
            product.id,
            "fitting",
            componentChoiceLabel(opened, product.id, "fitting", "name") ?? `${product.kind} · NW ${sizes}`,
          ),
          partNumber: product.partNumber,
        });
      }
      if (initial && !products.has(initial.productId)) {
        productChoices.push({
          value: initial.productId,
          label: t("junctionFitting.unknownProduct", { id: initial.productId }),
        });
      }
      const productSelect = createSelect(productChoices, productId);

      const previews = document.createElement("div");
      previews.className = "junction-fitting__previews";
      const hint = document.createElement("p");
      const fields = document.createElement("div");
      const outletSelects = new Map<JunctionOutlet, WaSelect>();
      const clearedOutlets = new Set<JunctionOutlet>();
      const status = document.createElement("p");
      status.className = "small junction-fitting__status";
      status.setAttribute("role", "status");

      const updateStatus = (): void => {
        const product = products.get(productId);
        const mismatch = product?.outlets.some(({ id: outlet, nw }) => {
          const route = outletSegments[outlet];
          return route && routesById.get(route)?.conduitNw !== nw;
        });
        status.textContent = assignmentError() || (mismatch ? t("junctionFitting.incompatible") : "");
      };

      const draw = (): void => {
        fields.replaceChildren();
        outletSelects.clear();
        previews.replaceChildren();
        const product = products.get(productId);
        const images = junctionFittingPreview(productId, opened);
        if (images) {
          for (const [src, key] of [
            [images[0], "junctionFitting.frontView"],
            [images[1], "junctionFitting.endView"],
          ] as const) {
            const figure = document.createElement("figure");
            const image = document.createElement("img");
            image.src = src;
            image.alt = t(key);
            const caption = document.createElement("figcaption");
            caption.textContent = t(key);
            caption.setAttribute("aria-hidden", "true");
            figure.append(image, caption);
            previews.append(figure);
          }
        }

        hint.hidden = canAssign && !product;
        hint.textContent = t(
          canAssign ? "junctionFitting.assignmentHint" : "junctionFitting.invalidJunction",
        );
        status.textContent = "";
        if (!canAssign || !product) return;
        for (const { id: outlet, nw } of product.outlets) {
          const choices: SelectChoice[] = [{ value: "", label: t("catalog.none") }];
          for (const { segmentId, label } of routeOptions) choices.push({ value: segmentId, label });
          const assigned = outletSegments[outlet];
          if (assigned && !routesById.has(assigned)) {
            choices.push({
              value: assigned,
              label: t("junctionFitting.disconnectedRoute", { id: assigned }),
              disabled: true,
            });
          }
          const select = createSelect(choices, assigned ?? "");
          select.addEventListener("change", () => {
            const value = getSelectValue(select);
            if (value) {
              clearedOutlets.delete(outlet);
              outletSegments[outlet] = value;
              outletSegments = inferJunctionOutlets(opened, id, productId, outletSegments);
              for (const cleared of clearedOutlets) delete outletSegments[cleared];
              for (const [key, control] of outletSelects) setSelectValue(control, outletSegments[key] ?? "");
            } else {
              clearedOutlets.add(outlet);
              delete outletSegments[outlet];
            }
            updateStatus();
          });
          outletSelects.set(outlet, select);
          fields.append(selectField(select, t("junctionFitting.outlet", { outlet, nw })));
        }
        updateStatus();
      };

      productSelect.addEventListener("change", () => {
        productId = getSelectValue(productSelect);
        clearedOutlets.clear();
        if (!productId) outletSegments = {};
        else if (productId === initial?.productId) outletSegments = { ...initial.outletSegments };
        else outletSegments = inferJunctionOutlets(opened, id, productId);
        draw();
      });
      body.append(selectField(productSelect, t("junctionFitting.product")), previews, hint, fields, status);
      draw();
      return productSelect;
    },
  });

  if (result === undefined) return;
  if (app.doc !== opened || signature() !== before) {
    app.toast.error(t("junctionFitting.stale"));
    return;
  }
  if (store.edit((doc) => void setJunctionProtection(doc, id, result), "junction-fitting"))
    app.refreshProps();
}
