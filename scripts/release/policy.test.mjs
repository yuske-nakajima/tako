import { spawnSync } from "node:child_process";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bundledRecord } from "./bundled-sources.mjs";
import { catalogRecords } from "./catalog-versions.mjs";
import {
  cleanupFixtures,
  createTarball,
  temporaryDirectory,
} from "./fixture.mjs";
import { PACKAGES } from "./packages.mjs";
import {
  compareVersions,
  extractReleaseNotes,
  parseTag,
  parseTags,
} from "./policy.mjs";
import { waitForArtifact, waitForVersion } from "./registry.mjs";
import { npmReleaseAgeArgs } from "./release-age.mjs";
import { inspectTarball, internalDependencies } from "./tarball.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (file) => readFileSync(path.join(ROOT, file), "utf8");
const [KIT, TAKO] = PACKAGES;

afterEach(() => {
  vi.unstubAllGlobals();
  cleanupFixtures();
});

describe("リポジトリの設定", () => {
  it("release-please の対象、版の記録、package.json が一致する", () => {
    const config = JSON.parse(read("release-please-config.json"));
    const manifest = JSON.parse(read(".release-please-manifest.json"));
    expect(
      Object.entries(config.packages).map(([directory, { component }]) => ({
        directory,
        component,
      })),
    ).toEqual(
      PACKAGES.map(({ directory, component }) => ({ directory, component })),
    );
    expect(manifest).toEqual(
      Object.fromEntries(
        PACKAGES.map(({ directory, name }) => {
          const value = JSON.parse(read(`${directory}/package.json`));
          expect(value.name).toBe(name);
          return [directory, value.version];
        }),
      ),
    );
  });

  it("workflow が、すべてのパッケージのタグとコミットを受け取る", () => {
    const workflow = read(".github/workflows/release.yml");
    for (const { directory } of PACKAGES)
      for (const key of ["tag_name", "sha"])
        expect(workflow).toContain(
          `steps.release.outputs['${directory}--${key}']`,
        );
  });

  it("npm に公開する権限を、依存のコードを動かすジョブに渡さない", () => {
    const [, ...jobs] = read(".github/workflows/release.yml")
      .split("\njobs:\n")[1]
      .split(/^ {2}(?=[\w-]+:$)/m);
    const privileged = jobs.filter((job) => job.includes("id-token: write"));
    expect(privileged).toHaveLength(1);
    expect(privileged[0]).not.toContain("pnpm");
    expect(privileged[0].match(/cache: false/g)).toHaveLength(
      privileged[0].match(/mise-action@/g).length,
    );
  });

  it("公開から 7 日経っていない版を、pnpm と npm の両方で使わない", () => {
    const workspace = read("pnpm-workspace.yaml");
    expect(workspace).toMatch(/^minimumReleaseAge: 10080$/m);
    expect(workspace).toMatch(/^minimumReleaseAgeStrict: true$/m);
    expect(npmReleaseAgeArgs(workspace)).toContain("--min-release-age=7");
  });

  it("catalog の版の記録が最新である (違うときは pnpm run sync:catalog)", () => {
    const records = catalogRecords();
    expect(records.length).toBeGreaterThan(0);
    for (const { file, content } of records)
      expect(readFileSync(file, "utf8")).toBe(content);
  });

  it("tako に同梱する、パッケージの外のファイルの記録が最新である (違うときは pnpm run sync:bundled)", () => {
    const { file, content } = bundledRecord();
    expect(Object.keys(JSON.parse(content))).toContain(
      "packages/tako-plugin-kit/src/theme.ts",
    );
    expect(readFileSync(file, "utf8")).toBe(content);
  });

  it("同梱元の記録に、.gitignore で外したファイルを数えない", () => {
    const ignored = path.join(ROOT, "packages/tako-plugin-kit/src/.DS_Store");
    writeFileSync(ignored, "");
    try {
      expect(bundledRecord().content).not.toContain(".DS_Store");
    } finally {
      unlinkSync(ignored);
    }
  });
});

describe("タグと版", () => {
  it("タグからパッケージと版を決める", () => {
    expect(parseTag("tako-v1.2.3")).toMatchObject({
      version: "1.2.3",
      item: TAKO,
    });
    expect(parseTag("tako-plugin-kit-v1.2.3")).toMatchObject({
      version: "1.2.3",
      item: KIT,
    });
  });

  it.each([
    "v1.2.3",
    "tako-v1.2",
    "tako-v01.2.3",
    "tako-v1.2.3-beta.1",
    "tako-plugin-v1.2.3",
    "tako-v1.2.3/../x",
    undefined,
  ])("%j を拒否する", (tag) => {
    expect(() => parseTag(tag)).toThrow();
  });

  it("同じパッケージの 2 つのタグを拒否する", () => {
    expect(() => parseTags("tako-v1.2.3 tako-v1.2.4")).toThrow();
  });

  it("版を数として比べる", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.2.3", "1.2.3")).toBe(0);
    expect(compareVersions("1.2.3", "1.2.10")).toBeLessThan(0);
  });
});

describe("変更履歴", () => {
  const changelog =
    "# Changelog\r\n\r\n## [0.2.0](https://example.com/a...b) (2026-01-02)\r\n\r\n\r\n### Features\r\n\r\n* x\r\n\r\n## 0.1.0 (2026-01-01)\r\n\r\n* y\r\n";

  it("指定した版の本文だけを取り出す", () => {
    expect(extractReleaseNotes(changelog, "0.2.0")).toBe("### Features\n\n* x");
    expect(extractReleaseNotes(changelog, "0.1.0")).toBe("* y");
  });

  it("節がないとき、重なるとき、空のときは失敗する", () => {
    expect(() => extractReleaseNotes(changelog, "0.3.0")).toThrow();
    expect(() => extractReleaseNotes(changelog.repeat(2), "0.2.0")).toThrow();
    expect(() =>
      extractReleaseNotes("## 0.1.0 (2026-01-01)\n", "0.1.0"),
    ).toThrow();
  });
});

describe("npm への反映", () => {
  const artifact = { name: KIT.name, version: "0.2.0", integrity: "sha512-a" };
  const published = {
    name: KIT.name,
    version: "0.2.0",
    dist: { integrity: "sha512-a" },
  };
  const options = { intervalMs: 1, timeoutMs: 30 };
  const missing = () => new Response(null, { status: 404 });

  it("一時的な失敗があっても、取得できるまで待つ", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(Response.json(published));
    vi.stubGlobal("fetch", fetch);
    await waitForArtifact(artifact, options);
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(fetch.mock.calls[0][0]).toBe(
      "https://registry.npmjs.org/@yuske-nakajima%2ftako-plugin-kit/0.2.0",
    );
  });

  it("取得した内容が違うときは、待たずに止まる", async () => {
    const fetch = vi.fn(async () => Response.json(published));
    vi.stubGlobal("fetch", fetch);
    await expect(
      waitForArtifact({ ...artifact, integrity: "sha512-b" }, options),
    ).rejects.toThrow("違います");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("時間内に取得できないときは、最後の理由を示して止まる", async () => {
    vi.stubGlobal("fetch", async () => missing());
    await expect(waitForArtifact(artifact, options)).rejects.toThrow(
      "時間内に",
    );
    await expect(waitForVersion(KIT.name, "0.2.0", options)).rejects.toThrow(
      "時間内に",
    );
    vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
    await expect(waitForVersion(KIT.name, "0.2.0", options)).rejects.toThrow(
      "503",
    );
  });
});

describe("tarball の検査", () => {
  const manifest = {
    name: KIT.name,
    version: "0.2.0",
    author: "yuske-nakajima",
  };
  const files = {
    LICENSE: "MIT",
    "README.md": "# kit",
    "README.ja.md": "# kit",
    "bin/tako-plugin-check.js": "export {};",
    "dist/check.js": "export {};",
    "dist/index.js": "export {};",
    "dist/index.d.ts": "export {};",
  };
  const inspect = (changes = {}, extra = {}) =>
    inspectTarball(
      createTarball(path.join(temporaryDirectory("inspect"), "a.tgz"), {
        ...files,
        "package.json": JSON.stringify({ ...manifest, ...changes }),
        ...extra,
      }),
      ["himitsu-go"],
    );
  const home = ["", "Users", "someone", "work"].join("/");
  const email = ["someone", "mail.test"].join("@");
  const key = ["ghp", "_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("");

  it("問題のない tarball を通す", () => {
    expect(inspect()).toEqual([]);
  });

  it.each([
    ["workspace:", { dependencies: { a: "workspace:*" } }, "実際の版"],
    ["catalog:", { dependencies: { a: "catalog:" } }, "実際の版"],
    ["author のメール", { author: `x <${email}>` }, "author"],
    ["npm が取り除く bin", { bin: { tako: "./bin/tako.js" } }, "bin"],
    ["別のパッケージ", { name: "other" }, "公開するパッケージではない"],
  ])("package.json の %s を見つける", (_name, changes, message) => {
    expect(inspect(changes).join("\n")).toContain(message);
  });

  it.each([
    ["ホームの絶対パス", { "dist/a.js": home }, "dist/a.js:1:"],
    ["メール", { "dist/a.js": email }, "メールアドレス"],
    ["禁止語", { "dist/a.js": "HIMITSU-GO" }, "禁止語"],
    ["秘密情報", { "dist/a.js": `const t = "${key}";` }, "秘密情報"],
    ["source map", { "dist/a.js.map": "{}" }, "公開の対象ではない"],
    [
      "埋め込んだ source map",
      { "dist/a.js": "//# sourceMappingURL=data:application/json;base64,e30=" },
      "source map",
    ],
    [
      "禁止語を含むファイル名",
      { "dist/himitsu-go.js": email },
      "ファイル名に禁止語",
    ],
    ["対象外のファイル", { "src/a.ts": "" }, "公開の対象ではない"],
  ])("%s を、値を出さずに見つける", (_name, extra, message) => {
    const output = inspect({}, extra).join("\n");
    expect(output).toContain(message);
    for (const value of [home, email, key, "HIMITSU-GO", "himitsu-go"])
      expect(output).not.toContain(value);
  });

  // 完成した形をソースに書くと、コミットの前の検査が止める
  const code = (value) => ["x=this.lexed.tok", `ens,${value};`].join("");

  it.each(["n=this.c.pos-1", "i=this.probe=new Map"])(
    "縮めたコードの変数への代入 %s を、秘密情報とみなさない",
    (value) => {
      expect(inspect({}, { "dist/a.js": code(value) })).toEqual([]);
    },
  );

  it.each([
    ["変数への代入に続く値", ["n=this.c", "q7Zk2Vx9Lm4Tp8Rw"].join("=")],
    ["代入の形でない値", ["q7Zk2Vx9", "Lm4Tp8Rw"].join("")],
  ])("縮めたコードの中でも、%s は秘密情報として見つける", (_name, value) => {
    expect(inspect({}, { "dist/a.js": code(value) }).join("\n")).toContain(
      "秘密情報",
    );
  });

  it("禁止語の一覧がないときは、GitHub Actions の外では失敗する", () => {
    const directory = temporaryDirectory("terms");
    const module = path.join(ROOT, "scripts/public-check/terms.mjs");
    const run = (actions) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { requirePackageTerms } from ${JSON.stringify(module)};
console.log(JSON.stringify(requirePackageTerms()));`,
        ],
        {
          // 検査を省く git の設定がある環境でも、同じ結果になる場所で動かす
          cwd: directory,
          encoding: "utf8",
          env: { ...process.env, HOME: directory, GITHUB_ACTIONS: actions },
        },
      );
    const missing = run("");
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain("1 行に 1 語ずつ書いてください");
    const skipped = run("true");
    expect(skipped.stdout.trim()).toBe("[]");
    expect(skipped.stderr).toContain("禁止語の検査を省きました");
  });

  it("このリポジトリのパッケージへの依存と、その版を取り出す", () => {
    expect(
      internalDependencies({
        dependencies: { [KIT.name]: "^0.2.0", zod: "4.0.0" },
      }),
    ).toEqual([{ name: KIT.name, version: "0.2.0" }]);
  });
});

describe("npmReleaseAgeArgs", () => {
  const workspace = (exclude) =>
    `packages:\n  - packages/*\nminimumReleaseAge: 10080\n${exclude}allowBuilds: {}\n`;

  it("分を日数に切り上げる", () => {
    expect(npmReleaseAgeArgs("minimumReleaseAge: 1441\n")).toEqual([
      "--min-release-age=2",
    ]);
  });

  it("例外の版の指定を外し、名前だけを npm に渡す", () => {
    expect(
      npmReleaseAgeArgs(
        workspace(
          "minimumReleaseAgeExclude:\n  - fastify@5.12.9\n  - '@scope/pkg@1.0.0 || 2.0.0'\n  - \"@myorg/*\"\n  - zod\n",
        ),
      ),
    ).toEqual([
      "--min-release-age=7",
      "--min-release-age-exclude=fastify",
      "--min-release-age-exclude=@scope/pkg",
      "--min-release-age-exclude=@myorg/*",
      "--min-release-age-exclude=zod",
    ]);
  });

  it("設定がないときと、読めない形の例外は失敗にする", () => {
    expect(() => npmReleaseAgeArgs("packages: []\n")).toThrow(
      "minimumReleaseAge がない",
    );
    expect(() =>
      npmReleaseAgeArgs(workspace("minimumReleaseAgeExclude: [fastify]\n")),
    ).toThrow("1 行に 1 項目");
  });
});
