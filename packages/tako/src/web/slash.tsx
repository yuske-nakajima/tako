import type { SlashCommand } from "../shared/rpc-contract.js";

const MENU_LIMIT = 8;

/** 入力が `/` で始まる 1 語なら、`/` のあとの文字。ほかは null。 */
export function slashQuery(text: string): string | null {
  const match = /^\/(\S*)$/.exec(text);
  return match ? (match[1] ?? "") : null;
}

/** 名前が query で始まるものを先に、名前に含むものを後に並べる。 */
export function rankCommands(
  commands: SlashCommand[],
  query: string,
): SlashCommand[] {
  const needle = query.toLowerCase();
  const seen = new Set<string>();
  const unique = commands.filter((command) => {
    if (seen.has(command.name)) return false;
    seen.add(command.name);
    return true;
  });
  const starts = unique.filter((command) =>
    command.name.toLowerCase().startsWith(needle),
  );
  const contains = unique.filter(
    (command) =>
      !command.name.toLowerCase().startsWith(needle) &&
      command.name.toLowerCase().includes(needle),
  );
  return [...starts, ...contains].slice(0, MENU_LIMIT);
}

/** 打った文字に合う部分を太くする。 */
function Highlighted({ name, query }: { name: string; query: string }) {
  const start = query ? name.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (start < 0) return <>{name}</>;
  return (
    <>
      {name.slice(0, start)}
      <strong>{name.slice(start, start + query.length)}</strong>
      {name.slice(start + query.length)}
    </>
  );
}

/** 入力欄の上に出す、スラッシュコマンドの候補。 */
export function CommandMenu({
  id,
  label,
  commands,
  query,
  active,
  onPick,
}: {
  id: string;
  label: string;
  commands: SlashCommand[];
  query: string;
  active: number;
  onPick: (command: SlashCommand) => void;
}) {
  return (
    <div id={id} className="command-menu" role="listbox" aria-label={label}>
      {commands.map((command, index) => (
        <div
          key={command.name}
          id={`${id}-${index}`}
          role="option"
          tabIndex={-1}
          aria-selected={index === active}
          // 入力欄の選択と文字の位置を保つため、押した時点では入力欄から外さない
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(command)}
          onKeyDown={() => {}}
        >
          <span className="command-name">
            /<Highlighted name={command.name} query={query} />
            {command.argumentHint && (
              <span className="command-hint"> {command.argumentHint}</span>
            )}
          </span>
          <span className="command-description">{command.description}</span>
        </div>
      ))}
    </div>
  );
}
