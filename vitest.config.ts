import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["packages/*/test/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
    // 実際に git とサーバーのプロセスを起動するテストを含む
    testTimeout: 30_000,
    hookTimeout: 10_000,
  },
});
