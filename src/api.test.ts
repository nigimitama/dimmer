import { describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const { api } = await import("./api");

describe("api.setAutoUpdateCheck", () => {
  it("saves the toggle through the set_auto_update_check command", async () => {
    const saved = { version: 1, autostart: true, schedule: [], auto_update_check: false };
    invoke.mockResolvedValue(saved);
    await expect(api.setAutoUpdateCheck(false)).resolves.toBe(saved);
    expect(invoke).toHaveBeenCalledWith("set_auto_update_check", { enabled: false });
  });
});
