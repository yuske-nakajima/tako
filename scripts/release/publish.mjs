import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { updateRelease } from "./github.mjs";
import { tarballName } from "./packages.mjs";
import { parseTags } from "./policy.mjs";
import {
  assertNewerThanLatest,
  checkPublication,
  waitForArtifact,
  waitForVersion,
} from "./registry.mjs";
import { internalDependencies, readManifest } from "./tarball.mjs";
import { validateCheckout } from "./validate.mjs";

const directory = process.env.TAKO_RELEASE_DIRECTORY;
if (!directory) throw new Error("検証した tarball の場所がありません");

async function publish(target) {
  const { version, item } = target;
  validateCheckout(target);
  const tarball = path.join(directory, tarballName(item.name, version));
  const manifest = readManifest(tarball);
  if (manifest.name !== item.name || manifest.version !== version)
    throw new Error(`${target.tag}: tarball の名前か版が違います`);
  const hash = createHash("sha512").update(readFileSync(tarball));
  const artifact = {
    name: item.name,
    version,
    integrity: `sha512-${hash.digest("base64")}`,
  };
  if ((await checkPublication(artifact)) === "publish") {
    await assertNewerThanLatest(artifact);
    // 依存する版がないまま公開すると、利用者が install できない
    for (const dependency of internalDependencies(manifest))
      await waitForVersion(dependency.name, dependency.version);
    execFileSync(
      "npm",
      [
        "publish",
        tarball,
        "--access",
        "public",
        "--provenance",
        "--ignore-scripts",
      ],
      { stdio: "inherit" },
    );
    await waitForArtifact(artifact);
  } else {
    console.log(`${item.name}@${version} は公開済みです`);
  }
  const { release, sha } = validateCheckout(target);
  if (release.draft)
    updateRelease(process.env.GITHUB_REPOSITORY, release, sha, {
      draft: false,
      make_latest: item.makeLatest,
    });
  console.log(`${target.tag} を公開しました`);
}

for (const target of parseTags(process.env.RELEASE_TAGS)) await publish(target);
