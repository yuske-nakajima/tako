import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "src/web",
  plugins: [react()],
  resolve: {
    alias: {
      // 画面に同梱するため、ビルド前の kit のソースを読む
      "@yuske-nakajima/tako-plugin-kit": fileURLToPath(
        new URL("../tako-plugin-kit/src/index.ts", import.meta.url),
      ),
    },
  },
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
  },
});
