import { useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type { PluginSummary, Schedule } from "../shared/rpc-contract.js";
import { BandPopover } from "./BandPopover.js";
import { isLanguage, LANGUAGES, useI18n, useT } from "./i18n.js";
import {
  CheckIcon,
  ClockIcon,
  GlobeIcon,
  PluginIcon,
  PluginsIcon,
  SunMoonIcon,
} from "./icons.js";
import { PageLink } from "./PageLink.js";
import type { Page } from "./router.js";
import { describeFrequency } from "./SchedulePanel.js";
import { Switch } from "./Switch.js";
import { chooseTheme, useTheme } from "./theme.js";

/** 帯の小窓から、詳しい画面へ移るのに要るもの。 */
export interface BandPage {
  /** 今の画面。 */
  page: Page;
  params: URLSearchParams;
  onNavigate: (page: Page) => void;
}

const isRunning = ({ runs }: Schedule) =>
  runs.some(({ status }) => status === "running");
const isActive = (schedule: Schedule) =>
  isRunning(schedule) ||
  schedule.runs.some(({ status }) => status === "waiting");

/** 定期実行。実行している間は針が回る。 */
export function SchedulesPart({
  schedules,
  disabled,
  page,
  params,
  onNavigate,
}: BandPage & { schedules: Schedule[]; disabled: boolean }) {
  const t = useT();
  const [failure, setFailure] = useState<string | null>(null);
  const running = schedules.some(isRunning);
  const run = (scheduleId: string) =>
    rpcCall("schedule.run", { scheduleId }).then(
      () => setFailure(null),
      (reason) =>
        setFailure(reason instanceof Error ? reason.message : String(reason)),
    );
  return (
    <BandPopover
      label={t("nav.schedules")}
      icon={<ClockIcon running={running} />}
      text={t(running ? "run.running" : "nav.schedules")}
      current={page.view === "schedules"}
    >
      {(close) => (
        <>
          {failure && (
            <p className="error" role="alert">
              {failure}
            </p>
          )}
          {schedules.length === 0 ? (
            <p className="muted">{t("schedule.none")}</p>
          ) : (
            <ul>
              {schedules.map((schedule) => (
                <li key={schedule.id}>
                  <span>
                    {schedule.name}
                    <small>
                      {schedule.enabled
                        ? describeFrequency(schedule.frequency, t)
                        : t("schedule.off")}
                    </small>
                  </span>
                  <button
                    type="button"
                    className="small"
                    aria-label={`${t("schedule.runNow")}: ${schedule.name}`}
                    disabled={
                      disabled || schedule.cwd === null || isActive(schedule)
                    }
                    onClick={() => void run(schedule.id)}
                  >
                    {t(isRunning(schedule) ? "run.running" : "schedule.runNow")}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <PageLink
            className="band-link"
            page={{ view: "schedules" }}
            params={params}
            current={page.view === "schedules"}
            onNavigate={(next) => {
              close();
              onNavigate(next);
            }}
          >
            {t("band.openSchedules")}
          </PageLink>
        </>
      )}
    </BandPopover>
  );
}

/** プラグイン。タブを出すかを選び、管理の画面へ移る。 */
export function PluginsPart({
  plugins,
  hidden,
  onShow,
  page,
  params,
  onNavigate,
}: BandPage & {
  /** まだ読めていなければ null。 */
  plugins: PluginSummary[] | null;
  /** タブを出さないプラグインの名前。 */
  hidden: readonly string[];
  onShow: (plugin: string, shown: boolean) => void;
}) {
  const t = useT();
  const withViews = plugins?.filter(({ views }) => views.length > 0) ?? [];
  return (
    <BandPopover
      label={t("nav.plugins")}
      icon={<PluginsIcon />}
      text={t("nav.plugins")}
      current={page.view === "plugins"}
    >
      {(close) => (
        <>
          {plugins === null ? (
            <p className="muted">{t("main.loading")}</p>
          ) : withViews.length === 0 ? (
            <p className="muted">{t("band.noPlugins")}</p>
          ) : (
            <ul>
              {withViews.map(({ name }) => (
                <li key={name}>
                  <PluginIcon plugin={name} />
                  <span>{name}</span>
                  <Switch
                    checked={!hidden.includes(name)}
                    label={t("band.showPlugin", { plugin: name })}
                    onChange={(shown) => onShow(name, shown)}
                  />
                </li>
              ))}
            </ul>
          )}
          <PageLink
            className="band-link"
            page={{ view: "plugins" }}
            params={params}
            current={page.view === "plugins"}
            onNavigate={(next) => {
              close();
              onNavigate(next);
            }}
          >
            {t("band.openPlugins")}
          </PageLink>
        </>
      )}
    </BandPopover>
  );
}

/** 言語を選ぶ。 */
export function LanguagePart() {
  const { language, setLanguage, t } = useI18n();
  return (
    <BandPopover
      label={t("language.label")}
      icon={<GlobeIcon />}
      text={LANGUAGES[language].label}
    >
      {(close) =>
        Object.entries(LANGUAGES).map(([key, { label }]) => (
          <button
            key={key}
            type="button"
            className="band-choice"
            lang={key}
            aria-pressed={key === language}
            onClick={() => {
              if (isLanguage(key)) setLanguage(key);
              close();
            }}
          >
            {label}
            {key === language && <CheckIcon />}
          </button>
        ))
      }
    </BandPopover>
  );
}

/** 明るい画面と暗い画面を切り替える。 */
export function ThemePart() {
  const t = useT();
  const dark = useTheme() === "dark";
  const label = t(dark ? "theme.toLight" : "theme.toDark");
  return (
    <button
      type="button"
      className="band-cell"
      aria-label={label}
      title={label}
      onClick={() => chooseTheme(dark ? "light" : "dark")}
    >
      <SunMoonIcon dark={dark} />
    </button>
  );
}
