import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  type Image,
  type PermissionMode,
  permissionModeSchema,
  type SlashCommand,
} from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import {
  appendImages,
  imageSource,
  isImagePaste,
  readImages,
} from "./images.js";
import { onModEnter } from "./keys.js";
import { ModelSelect } from "./ModelSelect.js";
import { CommandMenu, rankCommands, slashQuery } from "./slash.js";

/** `!` で始まる文は、Claude に送らずにシェルで動かす。 */
export function shellCommandOf(text: string): string | null {
  const value = text.trim();
  if (!value.startsWith("!")) return null;
  const command = value.slice(1).trim();
  return command || null;
}

/** 送る文の入力欄と、中断、許可のモードとモデルの切り替え。画像を貼るか落とすと添えられる。 */
export function Composer({
  running,
  stopped,
  permissionMode,
  unsupportedMode = null,
  model = null,
  waiting = 0,
  terminal,
  onSend,
  onShell,
  onInterrupt,
  onModeChange,
  onModelChange,
  onResume,
  onOpenTerminal,
  loadCommands,
  shell = true,
  starting = false,
  disabled = false,
  stoppedReason = null,
  attachment,
}: {
  running: boolean;
  stopped: boolean;
  /** null は、claude がまだモードを知らせていない。 */
  permissionMode: PermissionMode | null;
  /** claude が知らせた、tako が選べないモード。 */
  unsupportedMode?: string | null;
  /** 選んだモデル。null は、Claude Code の設定に任せている。 */
  model?: string | null;
  /** 答えを待っている確認の数。送った文は、その確認を断る理由になる。 */
  waiting?: number;
  /** ターミナルを開ける。 */
  terminal: boolean;
  onSend: (text: string, images: Image[]) => Promise<void> | void;
  onShell: (command: string) => Promise<void> | void;
  onInterrupt: () => void;
  onModeChange: (mode: PermissionMode) => void;
  onModelChange: (model: string | null) => void;
  onResume: () => void;
  onOpenTerminal: () => void;
  /** 候補に出すスラッシュコマンドを読む。`/` を初めて打ったときに呼ぶ。 */
  loadCommands?: () => Promise<SlashCommand[]>;
  /** `!` で始まる文をシェルで動かす。false なら、ほかの文と同じく送る。 */
  shell?: boolean;
  /** 会話を始める前の入力欄。 */
  starting?: boolean;
  disabled?: boolean;
  /** 続けられない理由。あれば、再開のボタンの代わりに出す。 */
  stoppedReason?: string | null;
  /** 入力欄の上に出す、文に添えるもの。 */
  attachment?: ReactNode;
}) {
  const t = useT();
  const [text, setText] = useState("");
  const menuId = useId();
  const [commands, setCommands] = useState<SlashCommand[] | null>(null);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const query = slashQuery(text);
  const wantsCommands = query !== null && commands === null;
  // 止まっている間と読めなかったときは /status だけになる。次に / を打ったときに読み直す
  const complete = useRef(false);
  const typingCommand = query !== null;
  useEffect(() => {
    if (!typingCommand && !complete.current) setCommands(null);
  }, [typingCommand]);
  useEffect(() => {
    if (stopped) return;
    complete.current = false;
    setCommands(null);
  }, [stopped]);
  useEffect(() => {
    if (!wantsCommands || starting) return;
    // tako が受ける /status を先に置き、claude のコマンドを後に続ける
    const own: SlashCommand[] = [
      {
        name: "status",
        description: t("sessionStatus.command"),
        argumentHint: "",
      },
    ];
    setCommands(own);
    loadCommands?.().then(
      (loaded) => {
        complete.current = loaded.length > 0;
        setCommands([...own, ...loaded]);
      },
      () => {},
    );
  }, [wantsCommands, loadCommands, starting, t]);
  const matches =
    query !== null && dismissed !== text
      ? rankCommands(commands ?? [], query)
      : [];
  const menuOpen = matches.length > 0;
  const pick = (picked: SlashCommand) => {
    setText(`/${picked.name} `);
    setActive(0);
  };
  const [images, setImages] = useState<Image[]>([]);
  // ファイルを読む間に貼り足し・外し・送信があっても、いちばん新しい添付に重ねる
  const imagesRef = useRef<Image[]>([]);
  const updateImages = (next: Image[]) => {
    imagesRef.current = next;
    setImages(next);
  };
  const [imageErrors, setImageErrors] = useState<string[]>([]);
  // 応答を待つ間の 2 回目の送信で、同じコマンドを 2 度動かさない
  const [submitting, setSubmitting] = useState(false);
  const command = shell ? shellCommandOf(text) : null;
  // 止まっている間も `!` は動かせる。結果は再開したあとの最初のメッセージに付ける
  const canSubmit =
    !disabled &&
    (command !== null ||
      (!stopped && (text.trim() !== "" || images.length > 0)));

  async function attach(files: File[]) {
    if (files.length === 0) return;
    const read = await readImages(files, t);
    const appended = appendImages(imagesRef.current, read.images, t);
    updateImages(appended.images);
    setImageErrors([...read.errors, ...appended.errors]);
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    try {
      if (command !== null) await onShell(command);
      else {
        const sent = imagesRef.current;
        await onSend(text.trim(), sent);
        updateImages(
          imagesRef.current.filter((image) => !sent.includes(image)),
        );
        setImageErrors([]);
      }
      setText("");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      className="composer"
      data-shell={command !== null || undefined}
      onSubmit={submit}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        void attach([...event.dataTransfer.files]);
      }}
    >
      {stopped && (
        <div className="actions composer-notice">
          <p>
            {stoppedReason ?? t(shell ? "composer.stopped" : "chat.stopped")}
          </p>
          {stoppedReason === null && (
            <button type="button" className="primary" onClick={onResume}>
              {t("composer.resume")}
            </button>
          )}
        </div>
      )}
      {!stopped && unsupportedMode && (
        <p className="composer-hint" role="status">
          {t("mode.unsupported", { mode: unsupportedMode })}
        </p>
      )}
      {!stopped && waiting > 0 && (
        <p className="composer-hint" role="status">
          {t(shell ? "composer.denyHint" : "chat.denyHint")}
        </p>
      )}
      {images.length > 0 && (
        <ul className="composer-images" aria-label={t("composer.images")}>
          {images.map((image, index) => (
            <li key={`${index}:${image.data.slice(0, 16)}`}>
              <img
                src={imageSource(image)}
                alt={t("composer.imageAlt", { number: index + 1 })}
              />
              <button
                type="button"
                className="small image-remove"
                aria-label={t("composer.removeImage", { number: index + 1 })}
                onClick={() =>
                  updateImages(
                    imagesRef.current.filter((other) => other !== image),
                  )
                }
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {imageErrors.map((error) => (
        <p key={error} className="error" role="alert">
          {error}
        </p>
      ))}
      {attachment}
      {menuOpen && (
        <CommandMenu
          id={menuId}
          label={t("composer.commands")}
          commands={matches}
          query={query ?? ""}
          active={Math.min(active, matches.length - 1)}
          onPick={pick}
        />
      )}
      <label className="composer-input">
        <span className="visually-hidden">{t("composer.message")}</span>
        <textarea
          value={text}
          rows={3}
          placeholder={
            stopped
              ? shell
                ? t("composer.placeholderStopped")
                : ""
              : waiting > 0
                ? t("composer.placeholderWaiting")
                : t(shell ? "composer.placeholder" : "chat.placeholder")
          }
          aria-autocomplete="list"
          aria-controls={menuOpen ? menuId : undefined}
          aria-activedescendant={menuOpen ? `${menuId}-${active}` : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (menuOpen && !event.nativeEvent.isComposing) {
              const picked = matches[active];
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                setActive(
                  (current) =>
                    (current + step + matches.length) % matches.length,
                );
                return;
              }
              if (
                picked &&
                (event.key === "Tab" ||
                  (event.key === "Enter" && !event.metaKey && !event.ctrlKey))
              ) {
                event.preventDefault();
                pick(picked);
                return;
              }
              if (event.key === "Escape") {
                event.preventDefault();
                setDismissed(text);
                return;
              }
            }
            onModEnter(() => void submit())(event);
          }}
          onPaste={(event) => {
            if (!isImagePaste(event.clipboardData)) return;
            const files = [...event.clipboardData.files];
            event.preventDefault();
            void attach(files);
          }}
        />
      </label>
      <div className="actions composer-actions">
        <label hidden={stopped}>
          <span>{t("composer.mode")}</span>
          <select
            value={unsupportedMode ?? permissionMode ?? ""}
            onChange={(event) =>
              onModeChange(permissionModeSchema.parse(event.target.value))
            }
          >
            {unsupportedMode ? (
              <option value={unsupportedMode} disabled>
                {unsupportedMode}
              </option>
            ) : (
              permissionMode === null && (
                <option value="" disabled>
                  {t(starting ? "mode.settings" : "mode.unknown")}
                </option>
              )
            )}
            {permissionModeSchema.options.map((mode) => (
              <option key={mode} value={mode}>
                {mode}
              </option>
            ))}
          </select>
        </label>
        <ModelSelect value={model} hidden={stopped} onChange={onModelChange} />
        {terminal && (
          <button type="button" onClick={onOpenTerminal}>
            {t("composer.terminal")}
          </button>
        )}
        {running && (
          <button type="button" onClick={onInterrupt}>
            {t("composer.interrupt")}
          </button>
        )}
        <button type="submit" disabled={!canSubmit || submitting}>
          {command !== null
            ? t("composer.run")
            : waiting > 0 && text.trim()
              ? t("composer.deny")
              : t("composer.send")}
        </button>
      </div>
    </form>
  );
}
