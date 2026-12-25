import { type FormEvent, useEffect, useRef, useState } from "react";
import { versionLabel } from "../shared/plugin-version.js";
import { rpcCall } from "../shared/rpc-client.js";
import type {
  PluginDisclosure,
  PluginSummary,
  StagedPlugin,
} from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";

/** 入れる前に確認を待っているプラグイン。 */
export type PendingPlugin =
  | {
      kind: "link";
      disclosure: PluginDisclosure;
      enabledSchedules: string[];
    }
  | { kind: "staged"; staged: StagedPlugin; update: boolean };

/** 手元のディレクトリーか。`/` か `~` で始まるものと、Windows のドライブ名で始まるもの。 */
export function isLocalPath(text: string): boolean {
  return /^(?:[/~\\]|[A-Za-z]:[\\/])/.test(text);
}

/** 空白や記号を含む引数は引用符で囲み、1 つの引数の境目を見せる。 */
function commandText(command: readonly string[]): string {
  return command
    .map((arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : JSON.stringify(arg)))
    .join(" ");
}

/** 入れる前に、プラグインが行うことを示して確かめる。 */
export function PluginConfirm({
  pending,
  disabled,
  onConfirm,
  onCancel,
}: {
  pending: PendingPlugin;
  disabled: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const staged = pending.kind === "staged" ? pending.staged : null;
  const update = pending.kind === "staged" && pending.update;
  const disclosure =
    pending.kind === "staged" ? pending.staged.disclosure : pending.disclosure;
  const {
    name,
    command,
    mcp,
    automatic,
    access,
    events,
    renderers,
    schedules,
  } = disclosure;
  const { enabledSchedules } =
    pending.kind === "staged" ? pending.staged : pending;
  const none = t("pluginAdmin.none");
  const replaced = staged?.replaces;
  return (
    <section className="schedule-form" aria-label={name}>
      <h3>
        {t(update ? "pluginAdmin.confirmUpdate" : "pluginAdmin.confirmAdd", {
          name,
        })}
      </h3>
      <dl className="plugin-facts">
        <dt>{t("pluginAdmin.source")}</dt>
        <dd>{staged ? staged.source.url : disclosure.path}</dd>
        {staged && (
          <>
            <dt>{t("pluginAdmin.version")}</dt>
            <dd>
              {replaced?.source.kind === "git" &&
                `${versionLabel(replaced.source)} → `}
              {versionLabel(staged.source)}
            </dd>
          </>
        )}
        {replaced &&
          (!update ||
            (replaced.source.kind === "git" &&
              replaced.source.url !== staged?.source.url)) && (
            <>
              <dt>{t("pluginAdmin.replaces")}</dt>
              <dd>
                {replaced.source.kind === "git"
                  ? replaced.source.url
                  : replaced.path}
              </dd>
            </>
          )}
        {staged && (
          <>
            <dt>{t("pluginAdmin.install")}</dt>
            <dd>{staged.install.map(commandText).join(", ") || none}</dd>
          </>
        )}
        <dt>{t("pluginAdmin.command")}</dt>
        <dd>{command ? commandText(command) : none}</dd>
        <dt>{t("pluginAdmin.mcp")}</dt>
        <dd>{mcp.map(commandText).join(", ") || none}</dd>
        <dt>{t("pluginAdmin.automatic")}</dt>
        <dd>{automatic.map(commandText).join(", ") || none}</dd>
        <dt>{t("pluginAdmin.access")}</dt>
        <dd>
          {t(access === "write" ? "pluginAdmin.writes" : "pluginAdmin.reads")}
        </dd>
        <dt>{t("pluginAdmin.events")}</dt>
        <dd>{events.join(", ") || none}</dd>
        <dt>{t("pluginAdmin.renderers")}</dt>
        <dd>
          {renderers
            .map((item) =>
              commandText(
                item.command === null ? [item.tool] : [item.tool, item.command],
              ),
            )
            .join(", ") || none}
        </dd>
        <dt>{t("pluginAdmin.schedules")}</dt>
        <dd>
          {schedules.length === 0
            ? none
            : schedules.map((schedule) => (
                <div key={schedule.name}>
                  <p>
                    {commandText([schedule.name])}
                    {" · "}
                    {t("pluginAdmin.scheduleTools", {
                      tools:
                        schedule.tools
                          .map((tool) => commandText([tool]))
                          .join(", ") || none,
                    })}
                  </p>
                  {enabledSchedules.includes(schedule.name) && (
                    <p>
                      <strong>{t("pluginAdmin.scheduleEnabled")}</strong>
                    </p>
                  )}
                  <pre>{schedule.prompt}</pre>
                </div>
              ))}
        </dd>
      </dl>
      <div className="plugin-actions">
        <button type="button" disabled={disabled} onClick={onConfirm}>
          {t(update ? "pluginAdmin.update" : "pluginAdmin.add")}
        </button>
        <button type="button" disabled={disabled} onClick={onCancel}>
          {t("pluginAdmin.cancel")}
        </button>
      </div>
    </section>
  );
}

/** 入れたプラグインの一覧。 */
export function PluginList({
  plugins,
  disabled,
  onUpdate,
  onRemove,
}: {
  plugins: PluginSummary[];
  disabled: boolean;
  onUpdate: (name: string) => void;
  onRemove: (name: string) => void;
}) {
  const t = useT();
  if (plugins.length === 0)
    return <p className="muted">{t("pluginAdmin.empty")}</p>;
  return (
    <ul className="schedule-list">
      {plugins.map(({ name, source, path, server, problem }) => (
        <li key={name} className="schedule-item">
          <div className="schedule-head">
            <div>
              <p className="schedule-name">{name}</p>
              <p className="session-meta plugin-source">
                {source.kind === "git"
                  ? `${versionLabel(source)} · ${source.url}`
                  : path}
              </p>
              <p className="session-meta">
                {t(`pluginAdmin.server.${server}`)}
              </p>
            </div>
            <div className="plugin-actions">
              {source.kind === "git" && (
                <button
                  type="button"
                  className="small"
                  disabled={disabled}
                  aria-label={t("pluginAdmin.updateName", { name })}
                  onClick={() => onUpdate(name)}
                >
                  {t("pluginAdmin.update")}
                </button>
              )}
              <button
                type="button"
                className="small"
                disabled={disabled}
                aria-label={t("pluginAdmin.removeName", { name })}
                onClick={() => onRemove(name)}
              >
                {t("pluginAdmin.remove")}
              </button>
            </div>
          </div>
          {problem && <p className="error">{problem}</p>}
        </li>
      ))}
    </ul>
  );
}

/** プラグインを追加、更新、削除する画面。 */
export function PluginsPane({
  plugins,
  connected,
}: {
  plugins: PluginSummary[] | null;
  connected: boolean;
}) {
  const t = useT();
  const [source, setSource] = useState("");
  /** 進んでいる操作の説明。 */
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingPlugin | null>(null);
  /** データを消すかを尋ねている、外したプラグイン。 */
  const [leftData, setLeftData] = useState<
    Array<{ name: string; directory: string }>
  >([]);
  const answerData = (name: string) =>
    setLeftData((left) => left.filter((item) => item.name !== name));
  const disabled = !connected || busy !== null;

  // 画面を離れたら、答えていない取得を捨てる
  const mounted = useRef(true);
  const waiting = useRef<string | null>(null);
  waiting.current = pending?.kind === "staged" ? pending.staged.stageId : null;
  const discard = (stageId: string) =>
    rpcCall("plugin.discard", { stageId }).catch(() => {});
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (waiting.current)
        rpcCall("plugin.discard", { stageId: waiting.current }).catch(() => {});
    };
  }, []);

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(label);
    setNotice(null);
    setFailure(null);
    try {
      await action();
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };
  /** 取得したものの確認を求める。待つ間に画面を離れていたら捨てる。 */
  const ask = async (staged: StagedPlugin, update: boolean) => {
    if (mounted.current) setPending({ kind: "staged", staged, update });
    else await discard(staged.stageId);
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    const text = source.trim();
    if (disabled || pending || !text) return;
    void run(t("pluginAdmin.fetching"), async () => {
      if (isLocalPath(text)) {
        const { enabledSchedules, ...disclosure } = await rpcCall(
          "plugin.inspect",
          { path: text },
        );
        setPending({ kind: "link", disclosure, enabledSchedules });
      } else await ask(await rpcCall("plugin.fetch", { source: text }), false);
    });
  };
  const confirm = () => {
    if (!pending) return;
    void run(t("pluginAdmin.installing"), async () => {
      setPending(null);
      if (pending.kind === "link") {
        const { path, ...approved } = pending.disclosure;
        const { name } = approved;
        await rpcCall("plugin.link", {
          path,
          approved,
        });
        setNotice(t("pluginAdmin.added", { name }));
      } else {
        const { stageId } = pending.staged;
        // 送ったあとは、画面を離れても捨てない
        waiting.current = null;
        const { name } = await rpcCall("plugin.install", {
          stageId,
          confirmed: true,
        });
        setNotice(
          t(pending.update ? "pluginAdmin.updated" : "pluginAdmin.added", {
            name,
          }),
        );
      }
      setSource("");
    });
  };
  const cancel = () => {
    if (pending?.kind === "staged") void discard(pending.staged.stageId);
    setPending(null);
  };
  const update = (name: string) =>
    void run(t("pluginAdmin.fetching"), async () => {
      const { staged } = await rpcCall("plugin.fetchUpdate", { name });
      if (!staged) {
        setNotice(t("pluginAdmin.current", { name }));
        return;
      }
      if (staged.confirm) {
        await ask(staged, true);
        return;
      }
      setBusy(t("pluginAdmin.installing"));
      await rpcCall("plugin.install", {
        stageId: staged.stageId,
        confirmed: false,
      });
      setNotice(t("pluginAdmin.updated", { name }));
    });
  const remove = (name: string) =>
    void run(t("pluginAdmin.removing"), async () => {
      const { dataDirectory, hasData } = await rpcCall("plugin.remove", {
        name,
      });
      setNotice(t("pluginAdmin.removed", { name }));
      if (hasData)
        setLeftData((left) => [
          ...left.filter((item) => item.name !== name),
          { name, directory: dataDirectory },
        ]);
    });

  return (
    <section className="schedules" aria-label={t("nav.plugins")}>
      <h2>{t("nav.plugins")}</h2>
      <form className="schedule-form" onSubmit={add}>
        <label>
          <span>{t("pluginAdmin.sourceField")}</span>
          <input
            value={source}
            placeholder="https://github.com/owner/plugin.git"
            onChange={(event) => setSource(event.target.value)}
          />
        </label>
        <p className="muted">{t("pluginAdmin.sourceHint")}</p>
        <button
          type="submit"
          disabled={disabled || pending !== null || !source.trim()}
        >
          {t("pluginAdmin.check")}
        </button>
      </form>
      <p role="status" className="muted">
        {busy ?? notice}
      </p>
      {failure && (
        <p className="error plugin-failure" role="alert">
          {failure}
        </p>
      )}
      {pending && (
        <PluginConfirm
          pending={pending}
          disabled={disabled}
          onConfirm={confirm}
          onCancel={cancel}
        />
      )}
      {leftData.map(({ name, directory }) => (
        <section key={name} className="schedule-form" aria-label={directory}>
          <p>{t("pluginAdmin.dataLeft", { directory })}</p>
          <div className="plugin-actions">
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                void run(t("pluginAdmin.removing"), async () => {
                  await rpcCall("plugin.removeData", { name });
                  answerData(name);
                  setNotice(t("pluginAdmin.dataRemoved", { name }));
                })
              }
            >
              {t("pluginAdmin.removeData")}
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => answerData(name)}
            >
              {t("pluginAdmin.keepData")}
            </button>
          </div>
        </section>
      ))}
      {plugins === null ? (
        <p className="muted">{t("main.loading")}</p>
      ) : (
        <PluginList
          plugins={plugins}
          disabled={disabled || pending !== null}
          onUpdate={update}
          onRemove={remove}
        />
      )}
    </section>
  );
}
