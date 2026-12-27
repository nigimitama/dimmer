import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUpdateChecker, type FoundUpdate } from "./updateCheck";

const DELAY = 1_000;
const INTERVAL = 10_000;

function setup(check: () => Promise<FoundUpdate | null>) {
  const deps = {
    check: vi.fn(check),
    onUpdate: vi.fn(),
    onUpToDate: vi.fn(),
    discard: vi.fn(),
    log: vi.fn(),
    initialDelayMs: DELAY,
    intervalMs: INTERVAL,
  };
  return { deps, checker: createUpdateChecker(deps) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("createUpdateChecker", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("checks after the initial delay, then every interval", async () => {
    const { deps, checker } = setup(async () => null);
    checker.setAutoCheck(true);

    await vi.advanceTimersByTimeAsync(DELAY - 1);
    expect(deps.check).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(deps.check).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(deps.check).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(INTERVAL * 3);
    expect(deps.check).toHaveBeenCalledTimes(5);
    // Automatic checks don't report "up to date"
    expect(deps.onUpToDate).not.toHaveBeenCalled();
    checker.dispose();
  });

  it("does not check automatically while the setting is off", async () => {
    const { deps, checker } = setup(async () => null);
    checker.setAutoCheck(false);
    await vi.advanceTimersByTimeAsync(DELAY + INTERVAL * 2);
    expect(deps.check).not.toHaveBeenCalled();
  });

  it("stops checking when turned off and starts over when turned back on", async () => {
    const { deps, checker } = setup(async () => null);
    checker.setAutoCheck(true);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(deps.check).toHaveBeenCalledTimes(1);

    checker.setAutoCheck(false);
    await vi.advanceTimersByTimeAsync(INTERVAL * 3);
    expect(deps.check).toHaveBeenCalledTimes(1);

    checker.setAutoCheck(true);
    await vi.advanceTimersByTimeAsync(DELAY - 1);
    expect(deps.check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(deps.check).toHaveBeenCalledTimes(2);
    checker.dispose();
  });

  it("does not schedule twice when turned on twice", async () => {
    const { deps, checker } = setup(async () => null);
    checker.setAutoCheck(true);
    checker.setAutoCheck(true);
    await vi.advanceTimersByTimeAsync(DELAY + INTERVAL);
    expect(deps.check).toHaveBeenCalledTimes(2);
    checker.dispose();
  });

  it("stops all timers on dispose", async () => {
    const { deps, checker } = setup(async () => null);
    checker.setAutoCheck(true);
    checker.dispose();
    await vi.advanceTimersByTimeAsync(DELAY + INTERVAL * 2);
    expect(deps.check).not.toHaveBeenCalled();
    checker.setAutoCheck(true);
    await vi.advanceTimersByTimeAsync(DELAY + INTERVAL * 2);
    expect(deps.check).not.toHaveBeenCalled();
  });

  it("reports a found update once per version on automatic checks", async () => {
    let version = "1.1.0";
    const { deps, checker } = setup(async () => ({ version }));
    checker.setAutoCheck(true);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(deps.onUpdate).toHaveBeenCalledTimes(1);
    expect(deps.onUpdate).toHaveBeenLastCalledWith({ version: "1.1.0" }, false);

    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(deps.onUpdate).toHaveBeenCalledTimes(1);
    expect(deps.discard).toHaveBeenCalledWith({ version: "1.1.0" });

    version = "1.2.0";
    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(deps.onUpdate).toHaveBeenCalledTimes(2);
    expect(deps.onUpdate).toHaveBeenLastCalledWith({ version: "1.2.0" }, false);
    checker.dispose();
  });

  it("reports the result of a manual check even when the setting is off", async () => {
    const { deps, checker } = setup(async () => null);
    checker.setAutoCheck(false);
    await checker.checkNow(true);
    expect(deps.onUpToDate).toHaveBeenCalledTimes(1);

    deps.check.mockResolvedValue({ version: "1.1.0" });
    await checker.checkNow(true);
    await checker.checkNow(true);
    // Manual checks always report, even the same version again
    expect(deps.onUpdate).toHaveBeenCalledTimes(2);
    expect(deps.onUpdate).toHaveBeenLastCalledWith({ version: "1.1.0" }, true);
  });

  it("only logs check failures", async () => {
    const { deps, checker } = setup(async () => {
      throw new Error("error sending request");
    });
    checker.setAutoCheck(true);
    await vi.advanceTimersByTimeAsync(DELAY);
    await checker.checkNow(true);
    expect(deps.log).toHaveBeenCalledTimes(2);
    expect(deps.log).toHaveBeenLastCalledWith(expect.stringContaining("error sending request"));
    expect(deps.onUpdate).not.toHaveBeenCalled();
    expect(deps.onUpToDate).not.toHaveBeenCalled();

    // Later checks still run after a failure
    deps.check.mockResolvedValue(null);
    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(deps.check).toHaveBeenCalledTimes(3);
    checker.dispose();
  });

  it("does not overlap checks and answers a manual request made during an automatic check", async () => {
    const gate = deferred<FoundUpdate | null>();
    const { deps, checker } = setup(() => gate.promise);
    checker.setAutoCheck(true);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(deps.check).toHaveBeenCalledTimes(1);

    const manual = checker.checkNow(true);
    expect(deps.check).toHaveBeenCalledTimes(1);
    gate.resolve(null);
    await manual;
    expect(deps.onUpToDate).toHaveBeenCalledTimes(1);

    // The manual flag doesn't leak into the next automatic check
    deps.check.mockResolvedValue(null);
    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(deps.check).toHaveBeenCalledTimes(2);
    expect(deps.onUpToDate).toHaveBeenCalledTimes(1);
    checker.dispose();
  });

  it("releases an update found after dispose", async () => {
    const gate = deferred<FoundUpdate | null>();
    const { deps, checker } = setup(() => gate.promise);
    const pending = checker.checkNow(true);
    checker.dispose();
    gate.resolve({ version: "1.1.0" });
    await pending;
    expect(deps.onUpdate).not.toHaveBeenCalled();
    expect(deps.discard).toHaveBeenCalledWith({ version: "1.1.0" });
  });
});
