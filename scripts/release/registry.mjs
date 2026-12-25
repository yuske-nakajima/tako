import { setTimeout as delay } from "node:timers/promises";
import { compareVersions, publicationAction } from "./policy.mjs";

const REGISTRY = "https://registry.npmjs.org";
const REQUEST_TIMEOUT_MS = 30_000;
/** npm は公開を受け付けたあと、取得できるまでに数分以上かかることがある。 */
const WAIT_TIMEOUT_MS = 15 * 60_000;
const WAIT_INTERVAL_MS = 5_000;

async function fetchVersion(name, version) {
  const response = await fetch(
    `${REGISTRY}/${name.replace("/", "%2f")}/${version}`,
    { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
  );
  return {
    status: response.status,
    metadata: response.ok ? await response.json() : null,
  };
}

/** 検証した tarball を公開するか、公開済みとして省くかを npm に問い合わせる。 */
export async function checkPublication(artifact) {
  const { status, metadata } = await fetchVersion(
    artifact.name,
    artifact.version,
  );
  return publicationAction(status, metadata, artifact);
}

/** @throws {Error} 手動の初回公開がないとき、npm の latest が古い版へ戻るとき */
export async function assertNewerThanLatest({ name, version }) {
  const { status, metadata } = await fetchVersion(name, "latest");
  if (status === 404)
    throw new Error(`${name} の最初の版は、手動で公開してください`);
  if (status !== 200)
    throw new Error(`npm の latest を確かめられません (HTTP ${status})`);
  if (compareVersions(version, metadata.version) <= 0)
    throw new Error(`${name} の latest を、古い版へ戻せません`);
}

/** npm の一時的な失敗は、期限まで待って問い合わせ直す。 */
async function waitForMetadata(name, version, options = {}) {
  const deadline = Date.now() + (options.timeoutMs ?? WAIT_TIMEOUT_MS);
  while (true) {
    let reason;
    try {
      const { status, metadata } = await fetchVersion(name, version);
      if (status === 200) return metadata;
      reason = `HTTP ${status}`;
    } catch (error) {
      reason = error.message;
    }
    if (Date.now() >= deadline)
      throw new Error(
        `${name}@${version} を、時間内に npm から取得できませんでした (${reason})`,
      );
    await delay(options.intervalMs ?? WAIT_INTERVAL_MS);
  }
}

/**
 * 検証した tarball と同じものを npm から取得できるまで待つ。
 * @throws {Error} 時間内に取得できないとき、内容が違うとき
 */
export async function waitForArtifact(artifact, options) {
  const { name, version } = artifact;
  publicationAction(
    200,
    await waitForMetadata(name, version, options),
    artifact,
  );
}

/**
 * 依存するパッケージの版を npm から取得できるまで待つ。
 * @throws {Error} 時間内に取得できないとき
 */
export async function waitForVersion(name, version, options) {
  await waitForMetadata(name, version, options);
}
