import type { ApplyResult, Monitor } from "../api";

/**
 * Reflect a brightness write in the monitor list.
 * A monitor that accepted the write now has a known brightness, even if reading it failed earlier.
 * A monitor that rejected it has an unknown brightness.
 * `targets` is the ids the write was sent to, or "all".
 */
export function withApplyResult(
  monitors: Monitor[],
  targets: readonly string[] | "all",
  value: number,
  result: ApplyResult,
): Monitor[] {
  const failed = new Set(result.failed.map((f) => f.id));
  return monitors.map((m) => {
    if (targets !== "all" && !targets.includes(m.id)) return m;
    return { ...m, brightness: failed.has(m.id) ? null : value };
  });
}
