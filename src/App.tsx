import { useCallback, useEffect, useState } from "react";
import {
  makeStyles,
  Title3,
  Toast,
  ToastBody,
  Toaster,
  ToastTitle,
  tokens,
  useId,
  useToastController,
} from "@fluentui/react-components";
import { api, type ApplyResult, type Monitor, type Settings } from "./api";
import { BrightnessPanel } from "./components/BrightnessPanel";
import { SchedulePanel } from "./components/SchedulePanel";
import { SettingsDialog } from "./components/SettingsDialog";
import { UpdateBanner } from "./components/UpdateBanner";
import { useUpdater } from "./hooks/useUpdater";

const useStyles = makeStyles({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingVerticalL,
    padding: tokens.spacingHorizontalXL,
    boxSizing: "border-box",
  },
  header: { display: "flex", justifyContent: "space-between", alignItems: "center" },
  detail: { whiteSpace: "pre-line" },
});

export default function App() {
  const styles = useStyles();
  const [monitors, setMonitors] = useState<Monitor[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const toasterId = useId("toaster");
  const { dispatchToast } = useToastController(toasterId);

  const notifyError = useCallback(
    (title: string, detail?: string) =>
      dispatchToast(
        <Toast>
          <ToastTitle>{title}</ToastTitle>
          {detail && <ToastBody className={styles.detail}>{detail}</ToastBody>}
        </Toast>,
        { intent: "error" },
      ),
    [dispatchToast, styles.detail],
  );

  const { update, progress, install } = useUpdater(settings?.auto_update_check ?? null, notifyError);

  const refreshMonitors = useCallback(() => {
    api
      .getMonitors()
      .then(setMonitors)
      .catch((e) => notifyError("Couldn't get monitors", String(e)));
  }, [notifyError]);

  useEffect(() => {
    refreshMonitors();
    api
      .getSettings()
      .then(setSettings)
      .catch((e) => notifyError("Couldn't load settings", String(e)));
    const unlisten = api.onMonitorsUpdated(setMonitors);
    return () => {
      unlisten.then((f) => f());
    };
  }, [refreshMonitors, notifyError]);

  const updateMonitors = useCallback(
    (update: (monitors: Monitor[]) => Monitor[]) => setMonitors((prev) => prev && update(prev)),
    [],
  );

  const reportApply = useCallback(
    (result: ApplyResult, expectedFailures?: ReadonlySet<string>) => {
      const failed = result.failed.filter((f) => !expectedFailures?.has(f.id));
      if (failed.length > 0) {
        notifyError("Couldn't apply to some monitors", failed.map((f) => `${f.name}: ${f.error}`).join("\n"));
      }
    },
    [notifyError],
  );

  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <Title3>Dimmer</Title3>
        <SettingsDialog settings={settings} onChange={setSettings} onError={notifyError} />
      </header>
      {update && <UpdateBanner version={update.version} progress={progress} onUpdate={install} />}
      <BrightnessPanel
        monitors={monitors}
        onMonitorsChange={updateMonitors}
        onApplied={reportApply}
        onRescan={refreshMonitors}
        onError={notifyError}
      />
      {settings && <SchedulePanel schedule={settings.schedule} onSaved={setSettings} onError={notifyError} />}
      <Toaster toasterId={toasterId} position="bottom" />
    </div>
  );
}
