import { type ReactNode, useEffect, useRef } from "react";
import dbSource from "../../../../design/plugin-icons/db.svg?raw";
import editorSource from "../../../../design/plugin-icons/editor.svg?raw";
import gitGraphSource from "../../../../design/plugin-icons/git-graph.svg?raw";
import markdownSource from "../../../../design/plugin-icons/markdown.svg?raw";
import pluginSource from "../../../../design/plugin-icons/plugin.svg?raw";
import terminalSource from "../../../../design/plugin-icons/terminal.svg?raw";
import todoSource from "../../../../design/plugin-icons/todo.svg?raw";
import { useReducedMotion } from "./media.js";
import { playClock, playDraw, playHighlight } from "./motion.js";

const PLUGIN_ICONS: Record<string, string> = {
  db: dbSource,
  editor: editorSource,
  "git-graph": gitGraphSource,
  markdown: markdownSource,
  terminal: terminalSource,
  todo: todoSource,
};

/** プラグインのアイコン。selected が true に変わるたびに、線を描き直す。 */
export function PluginIcon({
  plugin,
  selected = false,
}: {
  plugin: string;
  selected?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();
  const wasSelected = useRef(selected);
  useEffect(() => {
    const changed = selected && !wasSelected.current;
    wasSelected.current = selected;
    const icon = ref.current?.firstElementChild;
    return changed && icon ? playDraw(icon, reduced) : undefined;
  }, [selected, reduced]);
  return (
    <span
      ref={ref}
      className="icon"
      aria-hidden="true"
      // 埋め込むのは、リポジトリの中の SVG だけ
      dangerouslySetInnerHTML={{
        __html: (Object.hasOwn(PLUGIN_ICONS, plugin)
          ? (PLUGIN_ICONS[plugin] as string)
          : pluginSource
        ).trim(),
      }}
    />
  );
}

function Lines({ name, children }: { name?: string; children: ReactNode }) {
  return (
    <span className={name ? `icon ${name}` : "icon"} aria-hidden="true">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {children}
      </svg>
    </span>
  );
}

/** 会話の一覧と会話の画面。 */
export function SessionsIcon() {
  return (
    <Lines>
      <path d="M4 5h16v11H11l-5 4v-4H4z" />
      <path d="M8 10.5h8" />
    </Lines>
  );
}

/** 定期実行。running の間は針が回り、終わると一度だけ弾む。 */
export function ClockIcon({ running }: { running: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  const reduced = useReducedMotion();
  const wasRunning = useRef(running);
  useEffect(() => {
    const clock = ref.current;
    const finished = wasRunning.current && !running;
    wasRunning.current = running;
    if (!clock) return;
    if (running) return playClock(clock, reduced);
    return finished ? playHighlight(clock, reduced) : undefined;
  }, [running, reduced]);
  return (
    <span className="icon icon-clock" aria-hidden="true">
      <svg ref={ref} viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path className="clock-minute" d="M12 12V6.5" />
        <path className="clock-hour" d="M12 12h3.5" />
      </svg>
    </span>
  );
}

/** プラグイン。指すか開くと、外れた 1 つがはまる。 */
export function PluginsIcon() {
  return (
    <Lines name="icon-plugins">
      <rect x="3" y="13" width="8" height="8" />
      <rect x="13" y="13" width="8" height="8" />
      <rect x="3" y="3" width="8" height="8" />
      <rect className="piece" x="13" y="3" width="8" height="8" />
    </Lines>
  );
}

/** 言語。指すか開くと、経線が回る。 */
export function GlobeIcon() {
  return (
    <Lines name="icon-globe">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <ellipse className="meridian" cx="12" cy="12" rx="4" ry="9" />
    </Lines>
  );
}

/** 明暗。切り替えると、片方が沈み、もう片方が昇る。 */
export function SunMoonIcon({ dark }: { dark: boolean }) {
  return (
    <span
      className="icon icon-sky"
      data-sky={dark ? "moon" : "sun"}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <g className="sun">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.5 1.5M16.9 16.9l1.5 1.5M5.6 18.4l1.5-1.5M16.9 7.1l1.5-1.5" />
        </g>
        <path
          className="moon"
          d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"
        />
      </svg>
    </span>
  );
}

export function CheckIcon() {
  return (
    <Lines>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Lines>
  );
}

export function CloseIcon() {
  return (
    <Lines>
      <path d="M6 6l12 12M18 6L6 18" />
    </Lines>
  );
}

export function ArrowIcon({ to }: { to: "left" | "right" }) {
  return (
    <Lines>
      <path d={to === "left" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
    </Lines>
  );
}
