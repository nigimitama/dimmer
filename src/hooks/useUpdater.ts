import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { createUpdateChecker, type UpdateChecker } from "../lib/updateCheck";
import { checkForUpdate, installUpdate, logWarning, notify, type Progress, type Update } from "../lib/updater";

/** Emitted by the tray menu's "Check for updates" item (src-tauri/src/tray.rs) */
const CHECK_FOR_UPDATES_EVENT = "check-for-updates";

/**
 * Check for updates in the background and from the tray menu.
 * `autoCheck` is null until the settings are loaded; automatic checks only run when it is true
 */
export function useUpdater(autoCheck: boolean | null, onError: (title: string, detail?: string) => void) {
  const [update, setUpdate] = useState<Update | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const updateRef = useRef<Update | null>(null);
  const checkerRef = useRef<UpdateChecker | null>(null);
  const installingRef = useRef(false);

  useEffect(() => {
    const checker = createUpdateChecker<Update>({
      check: checkForUpdate,
      onUpdate: (found) => {
        // Keep the update being installed: closing it would break the running download
        if (installingRef.current) {
          found.close().catch(() => {});
          return;
        }
        const previous = updateRef.current;
        updateRef.current = found;
        setUpdate(found);
        if (previous && previous !== found) previous.close().catch(() => {});
        void notify("Dimmer update available", `Version ${found.version} is available. Open Dimmer to update.`);
      },
      onUpToDate: () => void notify("Dimmer is up to date", "You have the latest version."),
      discard: (found) => void found.close().catch(() => {}),
      log: logWarning,
    });
    checkerRef.current = checker;
    const unlisten = listen(CHECK_FOR_UPDATES_EVENT, () => void checker.checkNow(true));
    return () => {
      checker.dispose();
      unlisten.then((f) => f());
    };
  }, []);

  useEffect(() => {
    checkerRef.current?.setAutoCheck(autoCheck === true);
  }, [autoCheck]);

  const install = useCallback(() => {
    const target = updateRef.current;
    if (!target || installingRef.current) return;
    installingRef.current = true;
    setProgress({ downloaded: 0, total: null });
    installUpdate(target, setProgress).catch((e) => {
      installingRef.current = false;
      setProgress(null);
      logWarning(`update install failed: ${String(e)}`);
      onError("Couldn't install the update", String(e));
    });
  }, [onError]);

  return { update, progress, install };
}
