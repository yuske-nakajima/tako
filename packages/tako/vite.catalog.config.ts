import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * 部品のカタログの開発サーバー。見本は偽のサーバーで動くので、tako のサーバーを使わない。
 */
export default defineConfig({
  root: "src/web/catalog",
  publicDir: "../public",
  cacheDir: "../../../node_modules/.vite-catalog",
  plugins: [
    react(),
    {
      name: "watch-catalog-files",
      // 見本は root の外の src/web に置く。監視に加えないと、起動したあとに足した見本が並ばない
      configureServer(server) {
        server.watcher.add(fileURLToPath(new URL("src/web", import.meta.url)));
      },
    },
  ],
  resolve: {
    alias: {
      "@yuske-nakajima/tako-plugin-kit": fileURLToPath(
        new URL("../tako-plugin-kit/src/index.ts", import.meta.url),
      ),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 6400,
    strictPort: true,
    fs: { allow: ["../../.."] },
  },
});
