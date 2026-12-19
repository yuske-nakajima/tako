import { type FormEvent, useRef, useState } from "react";
import {
  type Image,
  type PermissionMode,
  permissionModeSchema,
} from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import { appendImages, hasText, imageSource, readImages } from "./images.js";
import { onModEnter } from "./keys.js";

/** `!` で始まる文は、Claude に送らずにシェルで動かす。 */
export function shellCommandOf(text: string): string | null {
  const value = text.trim();
  if (!value.startsWith("!")) return null;
  const command = value.slice(1).trim();
  return command || null;
}

/** 送る文の入力欄と、中断、許可のモードの切り替え。画像を貼るか落とすと添えられる。 */
export function Composer({
  running,
  stopped,
  permissionMode,
  unsupportedMode = null,
  waiting = 0,
  terminal,
  onSend,
  onShell,
  onInterrupt,
  onModeChange,
  onResume,
  onOpenTerminal,
}: {
  running: boolean;
  stopped: boolean;
  /** null は、claude がまだモードを知らせていない。 */
  permissionMode: PermissionMode | null;
  /** claude が知らせた、tako が選べないモード。 */
  unsupportedMode?: string | null;
  /** 答えを待っている確認の数。送った文は、その確認を断る理由になる。 */
  waiting?: number;
  /** ターミナルを開ける。 */
  terminal: boolean;
  onSend: (text: string, images: Image[]) => Promise<void> | void;
  onShell: (command: string) => Promise<void> | void;
  onInterrupt: () => void;
  onModeChange: (mode: PermissionMode) => void;
  onResume: () => void;
  onOpenTerminal: () => void;
}) {
  const t = useT();
  const [text, setText] = useState("");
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
  const command = shellCommandOf(text);
  // 止まっている間も `!` は動かせる。結果は再開したあとの最初のメッセージに付ける
  const canSubmit =
    command !== null || (!stopped && (text.trim() !== "" || images.length > 0));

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
          <p>{t("composer.stopped")}</p>
          <button type="button" className="primary" onClick={onResume}>
            {t("composer.resume")}
          </button>
        </div>
      )}
      {!stopped && unsupportedMode && (
        <p className="composer-hint" role="status">
          {t("mode.unsupported", { mode: unsupportedMode })}
        </p>
      )}
      {!stopped && waiting > 0 && (
        <p className="composer-hint" role="status">
          {t("composer.denyHint")}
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
      <label className="composer-input">
        <span className="visually-hidden">{t("composer.message")}</span>
        <textarea
          value={text}
          rows={3}
          placeholder={
            stopped
              ? t("composer.placeholderStopped")
              : waiting > 0
                ? t("composer.placeholderWaiting")
                : t("composer.placeholder")
          }
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onModEnter(() => void submit())}
          onPaste={(event) => {
            const files = [...event.clipboardData.files];
            if (files.length === 0 || hasText(event.clipboardData)) return;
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
                  {t("mode.unknown")}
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
