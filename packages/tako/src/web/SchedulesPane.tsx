import { useEffect, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type { PluginSummary, Schedule } from "../shared/rpc-contract.js";
import { SchedulePanel } from "./SchedulePanel.js";
import { onServerEvent } from "./server-events.js";

/** 定期実行の一覧を読み、サーバーが変化を知らせるたびに読み直す。 */
export function useSchedules(connection: number | null): Schedule[] {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  useEffect(() => {
    if (connection === null) return;
    let disposed = false;
    // 遅れて届いた古い応答で、新しい一覧を上書きしない
    let latest = 0;
    const load = async () => {
      const request = ++latest;
      try {
        const result = await rpcCall("schedule.list", {});
        if (!disposed && request === latest) setSchedules(result.schedules);
      } catch {}
    };
    void load();
    const off = onServerEvent((event) => {
      if (event.type === "schedules") void load();
    });
    return () => {
      disposed = true;
      off();
    };
  }, [connection]);
  return schedules;
}

/** 定期実行の画面。操作をサーバーに送る。 */
export function SchedulesPane({
  connection,
  plugins,
  onOpenSession,
}: {
  connection: number | null;
  /** 読み終えるまでは null。 */
  plugins: PluginSummary[] | null;
  onOpenSession: (sessionId: string) => void;
}) {
  const schedules = useSchedules(connection);
  const [failure, setFailure] = useState<string | null>(null);
  const quiet = (action: () => Promise<unknown>) => {
    action()
      .then(() => setFailure(null))
      .catch((reason) =>
        setFailure(reason instanceof Error ? reason.message : String(reason)),
      );
  };
  return (
    <>
      {failure && (
        <p className="error" role="alert">
          {failure}
        </p>
      )}
      <SchedulePanel
        schedules={schedules}
        plugins={plugins?.map((plugin) => plugin.name) ?? null}
        disabled={connection === null}
        onCreate={async (input) => {
          await rpcCall("schedule.create", input);
        }}
        onUpdate={(scheduleId, enabled) =>
          quiet(() => rpcCall("schedule.update", { scheduleId, enabled }))
        }
        onSave={async (scheduleId, settings) => {
          await rpcCall("schedule.update", { scheduleId, ...settings });
        }}
        onDelete={(scheduleId) =>
          quiet(() => rpcCall("schedule.delete", { scheduleId }))
        }
        onRun={(scheduleId) =>
          quiet(() => rpcCall("schedule.run", { scheduleId }))
        }
        onOpenSession={onOpenSession}
      />
    </>
  );
}
