import { describe, expect, it } from "vitest";
import type { Monitor } from "../api";
import { withApplyResult } from "./monitors";

const monitors: Monitor[] = [
  { id: "a", name: "A", brightness: 60 },
  { id: "old", name: "Old", brightness: null },
  { id: "lap", name: "Laptop", brightness: null },
];
const fail = (id: string) => ({ id, name: id, error: "x" });

describe("withApplyResult", () => {
  it("marks monitors that accepted an all-write as known, even if unreadable before", () => {
    const r = withApplyResult(monitors, "all", 30, { attempted: 3, failed: [fail("lap")] });
    expect(r.map((m) => m.brightness)).toEqual([30, 30, null]);
  });

  it("marks a monitor that rejected the write as unknown", () => {
    const r = withApplyResult(monitors, ["a"], 30, { attempted: 1, failed: [fail("a")] });
    expect(r.map((m) => m.brightness)).toEqual([null, null, null]);
  });

  it("only touches the targets of a single write", () => {
    const r = withApplyResult(monitors, ["old"], 40, { attempted: 1, failed: [] });
    expect(r.map((m) => m.brightness)).toEqual([60, 40, null]);
  });
});
