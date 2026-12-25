import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      // テストはビルドの前に動くため、kit のソースを読む。長い名前を先に照合させる
      "@yuske-nakajima/tako-plugin-kit/declarations": fileURLToPath(
        new URL(
          "packages/tako-plugin-kit/src/declarations.ts",
          import.meta.url,
        ),
      ),
      "@yuske-nakajima/tako-plugin-kit/runtime": fileURLToPath(
        new URL("packages/tako-plugin-kit/src/runtime.ts", import.meta.url),
      ),
      "@yuske-nakajima/tako-plugin-kit": fileURLToPath(
        new URL("packages/tako-plugin-kit/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    environment: "node",
    include: ["packages/*/test/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
    // 実際に git とサーバーのプロセスを起動するテストを含む
    testTimeout: 30_000,
    hookTimeout: 10_000,
  },
});
