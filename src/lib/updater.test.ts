import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadEvent, Update } from "@tauri-apps/plugin-updater";

const plugins = vi.hoisted(() => ({
  check: vi.fn(),
  relaunch: vi.fn(),
  isPermissionGranted: vi.fn(),
  requestPermission: vi.fn(),
  sendNotification: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-updater", () => ({ check: plugins.check }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: plugins.relaunch }));
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: plugins.isPermissionGranted,
  requestPermission: plugins.requestPermission,
  sendNotification: plugins.sendNotification,
}));
vi.mock("@tauri-apps/plugin-log", () => ({ warn: plugins.warn }));

const { checkForUpdate, installUpdate, nextProgress, notify } = await import("./updater");

beforeEach(() => {
  vi.resetAllMocks();
  plugins.warn.mockResolvedValue(undefined);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("checkForUpdate", () => {
  it("returns what the updater plugin finds", async () => {
    plugins.check.mockResolvedValue(null);
    await expect(checkForUpdate()).resolves.toBeNull();
    const update = { version: "1.1.0" };
    plugins.check.mockResolvedValue(update);
    await expect(checkForUpdate()).resolves.toBe(update);
  });
});

describe("nextProgress", () => {
  it("adds up chunks against the content length", () => {
    let p = nextProgress({ downloaded: 0, total: null }, { event: "Started", data: { contentLength: 100 } });
    expect(p).toEqual({ downloaded: 0, total: 100 });
    p = nextProgress(p, { event: "Progress", data: { chunkLength: 30 } });
    p = nextProgress(p, { event: "Progress", data: { chunkLength: 50 } });
    expect(p).toEqual({ downloaded: 80, total: 100 });
    expect(nextProgress(p, { event: "Finished" })).toEqual({ downloaded: 100, total: 100 });
  });

  it("keeps the total unknown when the server sends no length", () => {
    let p = nextProgress({ downloaded: 0, total: null }, { event: "Started", data: {} });
    p = nextProgress(p, { event: "Progress", data: { chunkLength: 10 } });
    expect(p).toEqual({ downloaded: 10, total: null });
    expect(nextProgress(p, { event: "Finished" })).toEqual({ downloaded: 10, total: null });
  });
});

describe("installUpdate", () => {
  it("downloads and installs with progress, then relaunches", async () => {
    const order: string[] = [];
    const update = {
      downloadAndInstall: vi.fn(async (onEvent: (e: DownloadEvent) => void) => {
        onEvent({ event: "Started", data: { contentLength: 4 } });
        onEvent({ event: "Progress", data: { chunkLength: 4 } });
        onEvent({ event: "Finished" });
        order.push("install");
      }),
    } as unknown as Update;
    plugins.relaunch.mockImplementation(async () => order.push("relaunch"));
    const onProgress = vi.fn();

    await installUpdate(update, onProgress);

    expect(order).toEqual(["install", "relaunch"]);
    expect(onProgress).toHaveBeenLastCalledWith({ downloaded: 4, total: 4 });
  });

  it("does not relaunch when the install fails", async () => {
    const update = {
      downloadAndInstall: vi.fn().mockRejectedValue(new Error("signature mismatch")),
    } as unknown as Update;
    await expect(installUpdate(update, () => {})).rejects.toThrow("signature mismatch");
    expect(plugins.relaunch).not.toHaveBeenCalled();
  });
});

describe("notify", () => {
  it("sends the notification when permission is granted", async () => {
    plugins.isPermissionGranted.mockResolvedValue(true);
    await notify("title", "body");
    expect(plugins.requestPermission).not.toHaveBeenCalled();
    expect(plugins.sendNotification).toHaveBeenCalledWith({ title: "title", body: "body" });
  });

  it("asks for permission first and respects a denial", async () => {
    plugins.isPermissionGranted.mockResolvedValue(false);
    plugins.requestPermission.mockResolvedValue("denied");
    await notify("title", "body");
    expect(plugins.sendNotification).not.toHaveBeenCalled();
  });

  it("only logs a failure", async () => {
    plugins.isPermissionGranted.mockRejectedValue(new Error("boom"));
    await expect(notify("title", "body")).resolves.toBeUndefined();
    expect(plugins.warn).toHaveBeenCalledWith(expect.stringContaining("boom"));
  });
});
