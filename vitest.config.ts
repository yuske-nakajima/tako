import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      // テストはビルドの前に動くため、kit のソースを読む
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
