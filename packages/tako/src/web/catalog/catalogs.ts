import type { Catalog } from "./defineCatalog.js";

export interface CatalogEntry extends Catalog {
  /** ファイル名から `.catalog.tsx` を除いたもの。 */
  id: string;
}

/** `*.catalog.tsx` は Vite が集めるので、ファイルを足すだけでカタログに並ぶ。 */
const modules = import.meta.glob<{ default: Catalog }>("../*.catalog.tsx", {
  eager: true,
});

export const catalogs: CatalogEntry[] = Object.entries(modules).map(
  ([path, module]) => ({
    ...module.default,
    id: path.slice("../".length, -".catalog.tsx".length),
  }),
);
