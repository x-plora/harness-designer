import type { AppContext } from "@/app/context";
import { findNode, findSegment, nodeDegree } from "@/core/doc";
import {
  inferJunctionOutlets,
  JUNCTION_FITTING_CATALOGUE,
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
import { openDialog } from "./dialogs";

const products = new Map(JUNCTION_FITTING_CATALOGUE.map((product) => [product.id, product]));

export function canEditJunctionFitting(doc: HarnessDoc, id: string): boolean {
  const node = findNode(doc, id);
  return !!node && (!!node.junctionProtection || (node.kind === "junction" && nodeDegree(doc, id) === 3));
}

function selectField(select: HTMLSelectElement, text: string): HTMLLabelElement {
  const label = document.createElement("label");
  label.className = "field";
  const caption = document.createElement("span");
  caption.className = "field__label";
  caption.textContent = text;
  label.append(caption, select);
  select.addEventListener("keydown", (event) => {
    if (event.key === "Enter") event.stopPropagation();
  });
  return label;
}

export async function openJunctionFitting(app: AppContext, id: string, opened: HarnessDoc): Promise<void> {
  const { t, store } = app;
  const node = findNode(opened, id);
  if (app.doc !== opened || !node || !canEditJunctionFitting(opened, id)) {
    app.toast.error(t("junctionFitting.stale"));
    return;
  }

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
    scrollBody: true,
    confirmLabel: t("dialog.confirm"),
    cancelLabel: t("dialog.cancel"),
    canConfirm: () => !productId || (canAssign && products.has(productId) && !assignmentError()),
    confirmValue: () => (productId ? { productId, outletSegments } : null),
    cancelValue: () => undefined,
    fillBody: (body) => {
      const productSelect = document.createElement("select");
      productSelect.add(new Option(t("catalog.none"), ""));
      for (const product of products.values()) {
        if (!canAssign && product.id !== initial?.productId) continue;
        const sizes = product.outlets.map(({ nw }) => nw).join("–");
        productSelect.add(new Option(`Schlemmer ${product.id} · ${product.kind} · NW ${sizes}`, product.id));
      }
      if (initial && !products.has(initial.productId)) {
        productSelect.add(
          new Option(t("junctionFitting.unknownProduct", { id: initial.productId }), initial.productId),
        );
      }
      productSelect.value = productId;

      const previews = document.createElement("div");
      previews.className = "junction-fitting__previews";
      const hint = document.createElement("p");
      const fields = document.createElement("div");
      const outletSelects = new Map<JunctionOutlet, HTMLSelectElement>();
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
        const images = junctionFittingPreview(productId);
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
          const select = document.createElement("select");
          select.add(new Option(t("catalog.none"), ""));
          for (const { segmentId, label } of routeOptions) select.add(new Option(label, segmentId));
          const assigned = outletSegments[outlet];
          if (assigned && !routesById.has(assigned)) {
            const removed = new Option(t("junctionFitting.disconnectedRoute", { id: assigned }), assigned);
            removed.disabled = true;
            select.add(removed);
          }
          select.value = assigned ?? "";
          select.addEventListener("change", () => {
            if (select.value) {
              clearedOutlets.delete(outlet);
              outletSegments[outlet] = select.value;
              outletSegments = inferJunctionOutlets(opened, id, productId, outletSegments);
              for (const cleared of clearedOutlets) delete outletSegments[cleared];
              for (const [key, control] of outletSelects) control.value = outletSegments[key] ?? "";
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
        productId = productSelect.value;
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
