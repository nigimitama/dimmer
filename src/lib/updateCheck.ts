// Scheduling and reporting of update checks. The plugin calls are injected so this can be unit tested

export const INITIAL_CHECK_DELAY_MS = 30_000;
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export type FoundUpdate = { version: string };

export type UpdateCheckDeps<U extends FoundUpdate> = {
  /** Returns the available update, or null when the app is up to date */
  check(): Promise<U | null>;
  /** Called when an update is found: on every manual check, but only once per version for automatic checks */
  onUpdate(update: U, manual: boolean): void;
  /** Called when a manual check finds no update */
  onUpToDate(): void;
  /** Called with an update that is not passed to onUpdate, so its resources can be released */
  discard(update: U): void;
  /** Check failures (usually network errors) are only logged */
  log(message: string): void;
  initialDelayMs?: number;
  intervalMs?: number;
};

export type UpdateChecker = {
  /** Run a check now. Manual checks ignore the automatic-check setting */
  checkNow(manual: boolean): Promise<void>;
  /** Turn automatic checks on or off. Turning them on schedules a check after the initial delay, then every interval */
  setAutoCheck(enabled: boolean): void;
  dispose(): void;
};

export function createUpdateChecker<U extends FoundUpdate>(deps: UpdateCheckDeps<U>): UpdateChecker {
  const initialDelayMs = deps.initialDelayMs ?? INITIAL_CHECK_DELAY_MS;
  const intervalMs = deps.intervalMs ?? CHECK_INTERVAL_MS;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let interval: ReturnType<typeof setInterval> | undefined;
  let inFlight: Promise<void> | null = null;
  let manualRequested = false;
  let lastNotifiedVersion: string | null = null;
  let disposed = false;

  const stop = () => {
    clearTimeout(timeout);
    clearInterval(interval);
    timeout = undefined;
    interval = undefined;
  };

  const run = async () => {
    let update: U | null;
    try {
      update = await deps.check();
    } catch (e) {
      deps.log(`update check failed: ${String(e)}`);
      return;
    }
    // A manual request that arrived while this check was running is answered by its result
    const manual = manualRequested;
    if (disposed) {
      if (update) deps.discard(update);
      return;
    }
    if (update === null) {
      if (manual) deps.onUpToDate();
    } else if (manual || update.version !== lastNotifiedVersion) {
      lastNotifiedVersion = update.version;
      deps.onUpdate(update, manual);
    } else {
      deps.discard(update);
    }
  };

  const checkNow = (manual: boolean) => {
    if (manual) manualRequested = true;
    // Don't overlap checks (e.g. the tray item clicked while the timer check is still running)
    if (inFlight) return inFlight;
    inFlight = run().finally(() => {
      inFlight = null;
      manualRequested = false;
    });
    return inFlight;
  };

  return {
    checkNow,
    setAutoCheck(enabled) {
      stop();
      if (!enabled || disposed) return;
      timeout = setTimeout(() => {
        void checkNow(false);
        interval = setInterval(() => void checkNow(false), intervalMs);
      }, initialDelayMs);
    },
    dispose() {
      disposed = true;
      stop();
    },
  };
}
