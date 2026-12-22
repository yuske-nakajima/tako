import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { request } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  APP_RESULT_LIMIT,
  APP_RESULTS_TOTAL_BYTES,
  AppResultStore,
} from "../src/server/app-results.js";
import { AppSandbox, sandboxCsp } from "../src/server/app-sandbox.js";

const TAKO_PORT = 4123;
let sandbox: AppSandbox | null = null;

afterEach(async () => {
  await sandbox?.close();
  sandbox = null;
});

/** Host と Origin を指定して送る。fetch は Host を変えさせない。 */
function get(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () =>
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body,
        }),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

async function listening(): Promise<string> {
  sandbox = new AppSandbox(() => TAKO_PORT);
  await sandbox.listen();
  return sandbox.url as string;
}

describe("AppSandbox", () => {
  it("枠のページを、宣言した通信先だけを許す CSP で返す", async () => {
    const url = new URL(await listening());
    url.searchParams.set(
      "csp",
      JSON.stringify({
        connectDomains: ["https://api.example"],
        resourceDomains: ["https://cdn.example"],
      }),
    );
    const response = await get(url.href);
    expect(response.status).toBe(200);
    const csp = String(response.headers["content-security-policy"]);
    expect(csp).toContain("connect-src 'self' https://api.example");
    expect(csp).toContain("img-src 'self' data: blob: https://cdn.example");
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain(
      `frame-ancestors http://127.0.0.1:${TAKO_PORT} http://localhost:${TAKO_PORT}`,
    );
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toContain("sandbox-proxy-ready");
    // 中の画面はオリジンを持たず、枠のページにもほかのプラグインの枠にも触れない
    expect(response.body).toContain(
      'inner.setAttribute("sandbox", "allow-scripts allow-forms")',
    );
    expect(response.body).toContain("inner.srcdoc = html");
    expect(response.body).toContain(`"http://127.0.0.1:${TAKO_PORT}"`);
  });

  it("ほかの Host と Origin、ほかのパスを断る", async () => {
    const url = await listening();
    const port = new URL(url).port;
    expect((await get(url, { host: "attacker.example" })).status).toBe(403);
    expect((await get(url, { origin: "http://attacker.example" })).status).toBe(
      403,
    );
    expect((await get(`http://127.0.0.1:${port}/other`)).status).toBe(404);
    // 読めない要求でも落ちず、そのあとも答える
    expect((await get(`http://127.0.0.1:${port}//[`)).status).toBe(400);
    expect((await get(url)).status).toBe(200);
  });

  it("指令を足す値と、読めない csp を捨てる", () => {
    const csp = sandboxCsp(
      {
        connectDomains: [
          "https://a.example; script-src *",
          "https://b.example",
          "'unsafe-eval'",
          "https://c.example\nx",
          42,
        ],
      },
      ["http://127.0.0.1:1"],
    );
    expect(csp).toContain("connect-src 'self' https://b.example;");
    expect(csp).not.toContain("a.example");
    expect(csp).not.toContain("c.example");
    expect(sandboxCsp(null, ["http://127.0.0.1:1"])).toContain(
      "connect-src 'self';",
    );
  });
});

describe("AppResultStore", () => {
  it("新しいものから上限の件数だけ残し、読めない記録は捨てて始める", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "tako-results-"));
    const file = path.join(directory, "app-results.json");
    const errors: unknown[] = [];
    const store = await AppResultStore.create(file, (error) =>
      errors.push(error),
    );
    for (let index = 0; index <= APP_RESULT_LIMIT; index += 1)
      store.record("s1", `t${index}`, { index });
    store.record("s2", "t0", { big: "x".repeat(300 * 1024) });
    await store.flush();
    const results = store.forSession("s1");
    expect(results.size).toBe(APP_RESULT_LIMIT);
    expect(results.has("t0")).toBe(false);
    expect(results.get(`t${APP_RESULT_LIMIT}`)).toEqual({
      index: APP_RESULT_LIMIT,
    });
    expect(store.forSession("s2").size).toBe(0);
    const saved = JSON.parse(await readFile(file, "utf8"));
    expect(saved.results).toHaveLength(APP_RESULT_LIMIT);

    await writeFile(file, "{");
    const broken = await AppResultStore.create(file, (error) =>
      errors.push(error),
    );
    expect(broken.forSession("s1").size).toBe(0);
    expect(errors).toHaveLength(1);
  });
});

describe("AppResultStore の大きさと枝", () => {
  it("全体の大きさでも古いものから捨て、変わらない結果は書き直さず、枝に写す", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "tako-results-"));
    const file = path.join(directory, "app-results.json");
    const store = await AppResultStore.create(file, () => {});
    const big = { text: "x".repeat(200 * 1024) };
    const count = Math.ceil(APP_RESULTS_TOTAL_BYTES / (200 * 1024)) + 5;
    for (let index = 0; index < count; index += 1)
      store.record("s1", `t${index}`, big);
    await store.flush();
    const kept = store.forSession("s1");
    expect(kept.size).toBeLessThan(count);
    expect(kept.has(`t${count - 1}`)).toBe(true);
    expect(kept.has("t0")).toBe(false);
    expect((await readFile(file)).byteLength).toBeLessThan(
      APP_RESULTS_TOTAL_BYTES + 64 * 1024,
    );

    store.record("s2", "a", { note: "one" });
    await store.flush();
    const before = await readFile(file, "utf8");
    await writeFile(file, "untouched");
    store.record("s2", "a", { note: "one" });
    await store.flush();
    expect(await readFile(file, "utf8")).toBe("untouched");
    await writeFile(file, before);

    store.copy("s2", "fork");
    expect(store.forSession("fork").get("a")).toEqual({ note: "one" });
  });
});
