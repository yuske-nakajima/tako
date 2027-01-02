import type { PluginSummary } from "../shared/rpc-contract.js";
import {
  type BandPage,
  LanguagePart,
  PluginsPart,
  SchedulesPart,
  ThemePart,
} from "./BandParts.js";
import { ConnectionPart } from "./ConnectionPart.js";
import { useSchedules } from "./SchedulesPane.js";
import type { ServerStatus } from "./useServerStatus.js";

/** 最下段の帯。左に接続の様子、右に定期実行、プラグイン、言語、明暗を置く。 */
export function StatusBand({
  status,
  thinking,
  plugins,
  hiddenPlugins,
  onShowPlugin,
  ...page
}: BandPage & {
  status: ServerStatus;
  /** Claude が返答を作っている間は true。 */
  thinking: boolean;
  /** まだ読めていなければ null。 */
  plugins: PluginSummary[] | null;
  /** タブを出さないプラグインの名前。 */
  hiddenPlugins: readonly string[];
  onShowPlugin: (plugin: string, shown: boolean) => void;
}) {
  const connection = status.state === "connected" ? status.connection : null;
  const schedules = useSchedules(connection);
  return (
    <footer className="status-band">
      <ConnectionPart status={status} thinking={thinking} />
      <div className="band-tools">
        <SchedulesPart
          schedules={schedules}
          disabled={connection === null}
          {...page}
        />
        <PluginsPart
          plugins={plugins}
          hidden={hiddenPlugins}
          onShow={onShowPlugin}
          {...page}
        />
        <LanguagePart />
        <ThemePart />
      </div>
    </footer>
  );
}
