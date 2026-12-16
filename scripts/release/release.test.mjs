import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  cleanupFixtures,
  createReleaseFixture,
  KIT_TAG,
  NOTES,
  TAKO_TAG,
} from "./fixture.mjs";
import { PACKAGES } from "./packages.mjs";

const [KIT, TAKO] = PACKAGES.map(({ name }) => name);
const PUBLISH_KIT = [
  `npm ${KIT}@0.2.0 provenance`,
  `release ${KIT_TAG} latest=false`,
];
const PUBLISH_TAKO = [
  `npm ${TAKO}@0.2.0 provenance`,
  `release ${TAKO_TAG} latest=legacy`,
];
const FIELDS = [
  "id",
  "tag_name",
  "target_commitish",
  "draft",
  "prerelease",
  "body",
];

afterEach(cleanupFixtures);

describe("公開", () => {
  it("両方のとき、kit、tako の順に公開し、タグと対象のコミットを保つ", () => {
    const fixture = createReleaseFixture();
    expect(fixture.run("publish.mjs").status).toBe(0);
    expect(fixture.readState().log).toEqual([...PUBLISH_KIT, ...PUBLISH_TAKO]);
    for (const tag of [KIT_TAG, TAKO_TAG])
      expect(fixture.release(tag)).toMatchObject({
        draft: false,
        tag_name: tag,
        target_commitish: fixture.sha,
      });
  });

  it("kit だけを公開し、tako に触れない", () => {
    const fixture = createReleaseFixture();
    expect(fixture.run("publish.mjs", { RELEASE_TAGS: KIT_TAG }).status).toBe(
      0,
    );
    expect(fixture.readState().log).toEqual(PUBLISH_KIT);
    expect(fixture.release(TAKO_TAG).draft).toBe(true);
  });

  it("tako だけを公開し、kit に触れない", () => {
    const fixture = createReleaseFixture();
    // 依存する kit の版は、前のリリースで公開済み
    fixture.update(({ npm }) => ({
      npm: { ...npm, [KIT]: { "0.2.0": { name: KIT, version: "0.2.0" } } },
    }));
    expect(fixture.run("publish.mjs", { RELEASE_TAGS: TAKO_TAG }).status).toBe(
      0,
    );
    expect(fixture.readState().log).toEqual(PUBLISH_TAKO);
    expect(fixture.release(KIT_TAG).draft).toBe(true);
  });

  it("kit のあとに tako が失敗したら、両方のタグの再試行で tako だけを公開する", () => {
    const fixture = createReleaseFixture({ npmFails: TAKO });
    expect(fixture.run("publish.mjs").status).not.toBe(0);
    expect(fixture.release(KIT_TAG).draft).toBe(false);
    expect(fixture.release(TAKO_TAG).draft).toBe(true);

    fixture.update(() => ({ npmFails: null, log: [] }));
    expect(fixture.run("publish.mjs").status).toBe(0);
    expect(fixture.readState().log).toEqual(PUBLISH_TAKO);
  });

  it("kit が失敗したら、tako を公開しない", () => {
    const fixture = createReleaseFixture({ npmFails: KIT });
    expect(fixture.run("publish.mjs").status).not.toBe(0);
    expect(fixture.readState().log).toEqual([
      `npm ${KIT}@0.2.0 provenance failed`,
    ]);
  });

  it("npm の公開のあとに Release の更新が失敗したら、Release だけを再開する", () => {
    const fixture = createReleaseFixture({ corruptResponse: "body" });
    const onlyKit = { RELEASE_TAGS: KIT_TAG };
    expect(fixture.run("publish.mjs", onlyKit).status).not.toBe(0);
    fixture.update(({ releases }) => ({
      corruptResponse: null,
      log: [],
      releases: releases.map((release) => ({ ...release, draft: true })),
    }));
    expect(fixture.run("publish.mjs", onlyKit).status).toBe(0);
    expect(fixture.readState().log).toEqual([
      `release ${KIT_TAG} latest=false`,
    ]);
  });

  it.each([
    [
      "公開済みの内容が違う",
      ({ npm }) => ({
        npm: {
          ...npm,
          [KIT]: {
            ...npm[KIT],
            "0.2.0": {
              name: KIT,
              version: "0.2.0",
              dist: { integrity: "sha512-other" },
            },
          },
        },
      }),
    ],
    [
      "latest のほうが新しい",
      ({ npm }) => ({
        npm: { ...npm, [KIT]: { latest: { name: KIT, version: "0.10.0" } } },
      }),
    ],
    ["最初の版が未公開", ({ npm }) => ({ npm: { ...npm, [KIT]: {} } })],
    ["npm が応答しない", () => ({ registryStatus: 503 })],
    [
      "プレリリースになっている",
      ({ releases }) => ({
        releases: releases.map((r) => ({ ...r, prerelease: true })),
      }),
    ],
    [
      "承認した変更履歴と本文が違う",
      ({ releases }) => ({
        releases: releases.map((r) => ({ ...r, body: "別の本文" })),
      }),
    ],
  ])("%s ときは、何も書き込まずに止まる", (_name, change) => {
    const fixture = createReleaseFixture();
    fixture.update(change);
    expect(fixture.run("publish.mjs").status).not.toBe(0);
    expect(fixture.readState().log).toEqual([]);
  });

  it("main に含まれないコミットは公開しない", () => {
    const fixture = createReleaseFixture();
    writeFileSync(
      path.join(fixture.repository, ".git/refs/remotes/origin/main"),
      "",
    );
    expect(fixture.run("publish.mjs").status).not.toBe(0);
    expect(fixture.readState().log).toEqual([]);
  });
});

describe("検証", () => {
  it("下書きの本文を CHANGELOG.md に合わせ、タグを保つ", () => {
    const fixture = createReleaseFixture();
    fixture.update(({ releases }) => ({
      releases: releases.map((release) => ({ ...release, body: "PR の本文" })),
    }));
    expect(fixture.run("validate.mjs").status).toBe(0);
    expect(fixture.readState().log).toEqual([
      `notes ${KIT_TAG}`,
      `notes ${TAKO_TAG}`,
    ]);
    expect(fixture.release(TAKO_TAG)).toMatchObject({
      body: NOTES,
      draft: true,
      target_commitish: fixture.sha,
    });
  });

  it.each(
    FIELDS.flatMap((field) => [
      ["更新の応答", "corruptResponse", field],
      ["保存後の状態", "corruptStored", field],
    ]),
  )("%s (%s) で %s が変わったら止まる", (_name, kind, field) => {
    const fixture = createReleaseFixture({ [kind]: field });
    fixture.update(({ releases }) => ({
      releases: releases.map((release) => ({ ...release, body: "PR の本文" })),
    }));
    expect(fixture.run("validate.mjs").status).not.toBe(0);
    expect(fixture.readState().log).toHaveLength(1);
  });
});

describe("リリースの対象", () => {
  it("公開の順番に並べたタグと、コミットを渡す", () => {
    const fixture = createReleaseFixture();
    const result = fixture.run("resolve.mjs", {
      RELEASE_SHA: fixture.sha,
      RELEASED_PATHS: JSON.stringify(PACKAGES.map((item) => item.directory)),
    });
    expect(result.status).toBe(0);
    expect(fixture.output()).toBe(
      `tags=${KIT_TAG} ${TAKO_TAG}\nsha=${fixture.sha}\n`,
    );
  });

  it("片方だけのとき、空のタグを除く", () => {
    const fixture = createReleaseFixture();
    const result = fixture.run("resolve.mjs", {
      RELEASE_TAGS: ` ${TAKO_TAG}`,
      RELEASED_PATHS: '["packages/tako"]',
    });
    expect(result.status).toBe(0);
    expect(fixture.output()).toContain(`tags=${TAKO_TAG}\n`);
  });

  it("release-please の出力が空でも、コミットを指す下書きを対象にする", () => {
    const fixture = createReleaseFixture();
    const result = fixture.run("resolve.mjs", {
      RELEASE_TAGS: " ",
      RELEASE_SHA: fixture.sha,
    });
    expect(result.status).toBe(0);
    expect(fixture.output()).toContain(`tags=${KIT_TAG} ${TAKO_TAG}\n`);
  });

  it("片方の下書きだけが残っているときは、それだけを対象にする", () => {
    const fixture = createReleaseFixture();
    fixture.update(({ releases }) => ({
      releases: releases.map((release) => ({
        ...release,
        draft: release.tag_name === TAKO_TAG,
      })),
    }));
    const result = fixture.run("resolve.mjs", {
      RELEASE_TAGS: " ",
      RELEASE_SHA: fixture.sha,
    });
    expect(result.status).toBe(0);
    expect(fixture.output()).toContain(`tags=${TAKO_TAG}\n`);
  });

  it("コミットを指す下書きがなければ、何も渡さずに成功する", () => {
    const fixture = createReleaseFixture();
    const result = fixture.run("resolve.mjs", {
      RELEASE_TAGS: " ",
      RELEASE_SHA: "b".repeat(40),
    });
    expect(result.status).toBe(0);
    expect(result.output).toContain("公開するリリースはありません");
  });

  it.each([
    [
      "リリースしたパスのタグがない",
      {
        RELEASE_TAGS: TAKO_TAG,
        RELEASED_PATHS: '["packages/tako-plugin-kit"]',
      },
    ],
    ["release-please のコミットと違う", { RELEASE_SHA: "b".repeat(40) }],
    ["タグがない", { RELEASE_TAGS: " " }],
    ["Release がない", { RELEASE_TAGS: "tako-v9.9.9" }],
  ])("%s ときは止まる", (_name, environment) => {
    const fixture = createReleaseFixture();
    expect(fixture.run("resolve.mjs", environment).status).not.toBe(0);
  });

  it("タグのコミットが違うときは、分けて実行するよう示す", () => {
    const fixture = createReleaseFixture();
    fixture.update(({ tags }) => ({
      tags: { ...tags, [KIT_TAG]: "b".repeat(40) },
    }));
    const result = fixture.run("resolve.mjs");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("分けて実行");
  });
});

describe("リリース PR の CI", () => {
  const pull = {
    state: "open",
    base: { ref: "main" },
    head: {
      ref: "release-please--branches--main",
      sha: "a".repeat(40),
      repo: { full_name: "owner/repo" },
    },
    labels: [{ name: "autorelease: pending" }],
  };

  it("PR の先頭のコミットを指定して起動する", () => {
    const fixture = createReleaseFixture({ pull });
    const result = fixture.run("dispatch-ci.mjs", {
      RELEASE_PRS: '[{"number":5}]',
    });
    expect(result.status).toBe(0);
    expect(fixture.readState().log).toEqual([
      `workflow run ci.yml --repo owner/repo --ref ${pull.head.ref} -f expected_sha=${pull.head.sha}`,
    ]);
  });

  it.each([
    ["閉じた PR", { ...pull, state: "closed" }],
    ["ラベルのない PR", { ...pull, labels: [] }],
    [
      "別のリポジトリの PR",
      { ...pull, head: { ...pull.head, repo: { full_name: "fork/repo" } } },
    ],
  ])("%s では起動しない", (_name, value) => {
    const fixture = createReleaseFixture({ pull: value });
    const result = fixture.run("dispatch-ci.mjs", {
      RELEASE_PRS: '[{"number":5}]',
    });
    expect(result.status).not.toBe(0);
    expect(fixture.readState().log).toEqual([]);
  });
});
