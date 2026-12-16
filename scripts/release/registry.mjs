import { setTimeout as delay } from "node:timers/promises";
import { compareVersions, publicationAction } from "./policy.mjs";

const REGISTRY = "https://registry.npmjs.org";
const REQUEST_TIMEOUT_MS = 30_000;
const WAIT_TIMEOUT_MS = 5 * 60_000;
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

async function waitUntil(label, isReady, options = {}) {
  const deadline = Date.now() + (options.timeoutMs ?? WAIT_TIMEOUT_MS);
  while (!(await isReady())) {
    if (Date.now() >= deadline)
      throw new Error(`${label} を、時間内に npm から取得できませんでした`);
    await delay(options.intervalMs ?? WAIT_INTERVAL_MS);
  }
}

/**
 * 検証した tarball と同じものを npm から取得できるまで待つ。
 * @throws {Error} 時間内に取得できないとき、内容が違うとき
 */
export function waitForArtifact(artifact, options) {
  return waitUntil(
    `${artifact.name}@${artifact.version}`,
    async () => (await checkPublication(artifact)) === "skip",
    options,
  );
}

/**
 * 依存するパッケージの版を npm から取得できるまで待つ。
 * @throws {Error} 時間内に取得できないとき、npm が失敗を返したとき
 */
export function waitForVersion(name, version, options) {
  return waitUntil(
    `${name}@${version}`,
    async () => {
      const { status } = await fetchVersion(name, version);
      if (status !== 200 && status !== 404)
        throw new Error(`npm が HTTP ${status} を返しました`);
      return status === 200;
    },
    options,
  );
}
