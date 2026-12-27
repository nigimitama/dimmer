// Thin wrappers around the updater, process, notification and log plugins
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { warn } from "@tauri-apps/plugin-log";

export type { Update };

/** Download progress: `total` is null when the server doesn't send the size */
export type Progress = { downloaded: number; total: number | null };

export function checkForUpdate(): Promise<Update | null> {
  return check();
}

export function nextProgress(progress: Progress, event: DownloadEvent): Progress {
  switch (event.event) {
    case "Started":
      return { downloaded: 0, total: event.data.contentLength ?? null };
    case "Progress":
      return { ...progress, downloaded: progress.downloaded + event.data.chunkLength };
    case "Finished":
      return { ...progress, downloaded: progress.total ?? progress.downloaded };
  }
}

/**
 * Download and install the update, then restart.
 * On Windows the installer closes the app and starts the new version itself, so relaunch() is a fallback
 */
export async function installUpdate(update: Update, onProgress: (progress: Progress) => void): Promise<void> {
  let progress: Progress = { downloaded: 0, total: null };
  await update.downloadAndInstall((event) => {
    progress = nextProgress(progress, event);
    onProgress(progress);
  });
  await relaunch();
}

/** Show a Windows notification. Failures are only logged */
export async function notify(title: string, body: string): Promise<void> {
  try {
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === "granted";
    if (granted) sendNotification({ title, body });
  } catch (e) {
    logWarning(`failed to show a notification: ${String(e)}`);
  }
}

/** Write to the app log file (and the devtools console) */
export function logWarning(message: string): void {
  console.warn(message);
  warn(message).catch(() => {});
}
