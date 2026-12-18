import { componentViewPath } from "@/core/component-library";

const artwork = import.meta.glob<string>("../../libs/x-components/**/*.svg", {
  eager: true,
  import: "default",
  query: "?raw",
});

/** Load the projection named by the component descriptor, independent of the article or ID. */
export function componentArtwork(id: string, role: string): string | undefined {
  const path = componentViewPath(id, role);
  return path ? artwork[`../../libs/x-components/${path}`] : undefined;
}

export function artworkUrl(source: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
}
