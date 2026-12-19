import { type FormEvent, useRef, useState } from "react";

/** 新しいセッションを、作業するディレクトリーと最初の文で始める。 */
export function NewSessionForm({
  disabled,
  onStart,
}: {
  disabled: boolean;
  onStart: (cwd: string, prompt: string) => Promise<void> | void;
}) {
  const [cwd, setCwd] = useState("");
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  // 描き直す前に 2 回目の送信が届いても、セッションを 2 つ始めない
  const startingRef = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    try {
      await onStart(cwd.trim(), prompt.trim());
      setPrompt("");
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }

  return (
    <form className="new-session" onSubmit={submit}>
      <h2>New session</h2>
      <label>
        <span>Directory</span>
        <input
          value={cwd}
          placeholder="/path/to/project"
          onChange={(event) => setCwd(event.target.value)}
        />
      </label>
      <label>
        <span>First message</span>
        <textarea
          value={prompt}
          rows={3}
          onChange={(event) => setPrompt(event.target.value)}
        />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={disabled || starting || !cwd.trim() || !prompt.trim()}
      >
        Start
      </button>
    </form>
  );
}
