import { useState } from "react";

/** 見本に渡す値 1 つの入力欄。欄の種類は見本の最初の値の型で決め、文字・数・真偽でない値は JSON で書き換える。 */
export function ArgField({
  name,
  initial,
  value,
  choices,
  onChange,
}: {
  name: string;
  /** 見本の最初の値。JSON の欄で型の違う値を打っても、欄の種類を変えない。 */
  initial: unknown;
  value: unknown;
  choices?: readonly string[];
  onChange: (value: unknown) => void;
}) {
  if (typeof initial === "boolean")
    return (
      <label className="catalog-arg inline">
        <input
          type="checkbox"
          checked={value === true}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>{name}</span>
      </label>
    );
  if (choices)
    return (
      <label className="catalog-arg">
        <span>{name}</span>
        <select
          value={String(value)}
          onChange={(event) => onChange(event.target.value)}
        >
          {choices.map((choice) => (
            <option key={choice}>{choice}</option>
          ))}
        </select>
      </label>
    );
  if (typeof initial === "string")
    return (
      <label className="catalog-arg">
        <span>{name}</span>
        <textarea
          rows={Math.min(String(value).split("\n").length, 12)}
          value={String(value)}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    );
  if (typeof initial === "number")
    return (
      <label className="catalog-arg">
        <span>{name}</span>
        <input
          type="number"
          value={Number(value)}
          onChange={(event) => onChange(Number(event.target.value))}
        />
      </label>
    );
  return <JsonField name={name} value={value} onChange={onChange} />;
}

/** JSON の入力欄。打っている途中で JSON として読めない間は、見本を変えずに知らせる。 */
function JsonField({
  name,
  value,
  onChange,
}: {
  name: string;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const [draft, setDraft] = useState(() => JSON.stringify(value, null, 2));
  const [invalid, setInvalid] = useState(false);
  return (
    <label className="catalog-arg">
      <span>{name} (JSON)</span>
      <textarea
        className="catalog-json"
        rows={Math.min(draft.split("\n").length, 16)}
        spellCheck={false}
        aria-invalid={invalid}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          try {
            onChange(JSON.parse(event.target.value));
            setInvalid(false);
          } catch {
            setInvalid(true);
          }
        }}
      />
      {invalid && <span className="error">Not valid JSON</span>}
    </label>
  );
}
