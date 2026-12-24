import { randomBytes } from "node:crypto";
import { mkdir, readdir, realpath, rename, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import {
  cloneSource,
  type GitCheckout,
  type GitSource,
  runInstall,
} from "./plugin-source.js";

const STAGING = ".staging";
/** tako が作った版のディレクトリーの名前。`<commit>-<乱数>`。 */
const VERSION_PATTERN = /^[0-9a-f]{40,64}-[0-9a-f]{8}$/;

function removeTree(directory: string): Promise<void> {
  return rm(directory, { recursive: true, force: true, maxRetries: 3 });
}

/**
 * git から取得したプラグインの置き場所。`<directory>/<name>/<commit>-<乱数>/` に版ごとに置く。
 * 動いているセッションが前の版を使うので、使わなくなった版は次の起動のときに消す。
 */
export class PluginStore {
  readonly #directory: string;
  readonly #abort = new AbortController();
  #ready: Promise<void> = Promise.resolve();

  constructor(directory: string) {
    this.#directory = directory;
  }

  get signal(): AbortSignal {
    return this.#abort.signal;
  }

  /** 進んでいる取得とインストールをやめる。 */
  close(): void {
    this.#abort.abort();
  }

  /**
   * 確認を待っていた取得と、used にない版を消す。終わるまで、新しい取得を待たせる。
   * keepVersions が true になれば、版は消さない。
   */
  sweep(
    used: readonly string[],
    keepVersions: Promise<boolean>,
    logError: (error: unknown) => void,
  ): Promise<void> {
    this.#ready = this.#sweep(used, keepVersions).catch(logError);
    return this.#ready;
  }

  async #sweep(
    paths: readonly string[],
    keepVersions: Promise<boolean>,
  ): Promise<void> {
    let root: string;
    try {
      root = await realpath(this.#directory);
    } catch {
      return;
    }
    await removeTree(path.join(root, STAGING));
    if (await keepVersions) return;
    // 置き場所を移してリンクにしたときも、同じ場所とわかるようにする
    const used = new Set(
      await Promise.all(paths.map((item) => realpath(item).catch(() => item))),
    );
    for (const plugin of await readdir(root, { withFileTypes: true })) {
      if (!plugin.isDirectory()) continue;
      const parent = path.join(root, plugin.name);
      let removed = false;
      for (const version of await readdir(parent, { withFileTypes: true })) {
        const directory = path.join(parent, version.name);
        // 利用者が置いたものには触れない
        if (
          !version.isDirectory() ||
          !VERSION_PATTERN.test(version.name) ||
          used.has(directory)
        )
          continue;
        await removeTree(directory);
        removed = true;
      }
      // 中身が残っていれば失敗する
      if (removed) await rmdir(parent).catch(() => {});
    }
  }

  /** 取得元を、確認を待つ場所に置く。 */
  async fetch(
    source: GitSource,
  ): Promise<{ directory: string; checkout: GitCheckout }> {
    await this.#ready;
    const staging = path.join(this.#directory, STAGING);
    await mkdir(staging, { recursive: true });
    const directory = path.join(
      await realpath(staging),
      randomBytes(8).toString("hex"),
    );
    try {
      return {
        directory,
        checkout: await cloneSource(source, directory, this.signal),
      };
    } catch (error) {
      await removeTree(directory);
      throw error;
    }
  }

  /** 確認を待っていたものを版の場所に移し、そこでインストールとビルドをする。失敗したら消す。 */
  async install(
    staged: string,
    name: string,
    commit: string,
    commands: readonly string[][],
  ): Promise<string> {
    const parent = path.join(await realpath(this.#directory), name);
    const directory = path.join(
      parent,
      `${commit}-${randomBytes(4).toString("hex")}`,
    );
    try {
      await mkdir(parent, { recursive: true });
      // ビルドの結果に絶対パスが残っても使えるよう、移してからビルドする
      await rename(staged, directory);
      await runInstall(directory, commands, this.signal);
      return directory;
    } catch (error) {
      await removeTree(staged);
      await removeTree(directory);
      throw error;
    }
  }

  discard(directory: string): Promise<void> {
    return removeTree(directory);
  }
}
