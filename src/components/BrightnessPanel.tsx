import { useState } from "react";
import {
  Button,
  Caption1,
  Card,
  Divider,
  makeStyles,
  Slider,
  Spinner,
  Text,
  tokens,
} from "@fluentui/react-components";
import { api, type ApplyResult, type Monitor } from "../api";
import { useDebouncedCallback } from "../hooks/useDebouncedCallback";
import { createCoalescingQueue } from "../lib/coalescingQueue";
import { withApplyResult } from "../lib/monitors";

// Send brightness changes one at a time across the whole app, and drop stale changes to the same target
const brightnessQueue = createCoalescingQueue();

const useStyles = makeStyles({
  card: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalS },
  row: { display: "grid", gridTemplateColumns: "140px 1fr 48px", alignItems: "center", gap: tokens.spacingHorizontalM },
  label: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  value: { textAlign: "right" },
  muted: { color: tokens.colorNeutralForeground3 },
  unknown: { opacity: 0.5 },
  control: { display: "flex", flexDirection: "column", minWidth: 0 },
  note: { color: tokens.colorPaletteRedForeground1, paddingLeft: tokens.spacingHorizontalS },
  empty: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: tokens.spacingVerticalS },
});

const UNKNOWN_POSITION = 50;
const UNKNOWN_HINT = "Couldn't read the current brightness. Moving the slider still tries to change it.";

type RowProps = {
  label: string;
  value: number | null;
  strong?: boolean;
  /** Error from the last failed write, shown under the slider instead of as a toast */
  failure?: string;
  onChange(value: number): void;
  onCommit(value: number): void;
};

function BrightnessRow({ label, value, strong, failure, onChange, onCommit }: RowProps) {
  const styles = useStyles();
  const commit = useDebouncedCallback(onCommit, 100);
  return (
    <div className={styles.row}>
      <Text className={styles.label} weight={strong ? "semibold" : "regular"} title={label}>
        {label}
      </Text>
      <div className={styles.control}>
        {/* Some monitors (often older ones) fail to report their brightness but still accept changes, so keep the slider usable */}
        <Slider
          className={value === null ? styles.unknown : undefined}
          min={0}
          max={100}
          step={10}
          value={value ?? UNKNOWN_POSITION}
          aria-label={label}
          title={value === null ? UNKNOWN_HINT : undefined}
          onChange={(_, data) => {
            onChange(data.value);
            commit(data.value);
          }}
        />
        {failure && (
          <Caption1 className={styles.note} title={failure}>
            Couldn't change brightness
          </Caption1>
        )}
      </div>
      <Text
        className={value === null ? `${styles.value} ${styles.muted}` : styles.value}
        weight="semibold"
        title={value === null ? UNKNOWN_HINT : undefined}
      >
        {value === null ? "?" : `${value}%`}
      </Text>
    </div>
  );
}

type Props = {
  monitors: Monitor[] | null;
  onMonitorsChange(update: (monitors: Monitor[]) => Monitor[]): void;
  /** expectedFailures: ids whose failure shouldn't be reported */
  onApplied(result: ApplyResult, expectedFailures?: ReadonlySet<string>): void;
  onRescan(): void;
  onError(title: string, detail?: string): void;
};

export function BrightnessPanel({ monitors, onMonitorsChange, onApplied, onRescan, onError }: Props) {
  const styles = useStyles();
  // Last write error per monitor. Shown only while the brightness is unknown, so a later successful write or read hides it
  const [failures, setFailures] = useState<Record<string, string>>({});
  const recordFailures = (result: ApplyResult) => {
    if (result.failed.length === 0) return;
    setFailures((prev) => ({ ...prev, ...Object.fromEntries(result.failed.map((f) => [f.id, f.error])) }));
  };

  if (monitors === null) return <Spinner label="Detecting monitors…" />;
  if (monitors.length === 0) {
    return (
      <Card className={styles.empty}>
        <Text>No DDC/CI-compatible monitors found</Text>
        <Button onClick={onRescan}>Rescan</Button>
      </Card>
    );
  }

  const readable = monitors.flatMap((m) => (m.brightness === null ? [] : [m.brightness]));
  const average = readable.length ? Math.round(readable.reduce((a, b) => a + b, 0) / readable.length) : null;
  const fail = (e: unknown) => onError("Couldn't change brightness", String(e));

  return (
    <Card className={styles.card}>
      <BrightnessRow
        label="All"
        value={average}
        strong
        onChange={(v) => onMonitorsChange((ms) => ms.map((m) => (m.brightness === null ? m : { ...m, brightness: v })))}
        onCommit={(v) => {
          // Monitors with unknown brightness may not support DDC/CI at all (e.g. a laptop's built-in display),
          // so their failures are expected when changing all monitors at once
          const unknown = new Set(monitors.filter((m) => m.brightness === null).map((m) => m.id));
          brightnessQueue.enqueue("all", () =>
            api
              .setBrightnessAll(v)
              .then((result) => {
                onMonitorsChange((ms) => withApplyResult(ms, "all", v, result));
                recordFailures(result);
                onApplied(result, unknown);
              })
              .catch(fail),
          );
        }}
      />
      <Divider />
      {monitors.map((m) => (
        <BrightnessRow
          key={m.id}
          label={m.name}
          value={m.brightness}
          failure={m.brightness === null ? failures[m.id] : undefined}
          onChange={(v) => onMonitorsChange((ms) => ms.map((x) => (x.id === m.id ? { ...x, brightness: v } : x)))}
          onCommit={(v) =>
            brightnessQueue.enqueue(m.id, () =>
              api
                .setBrightness(m.id, v)
                .then((result) => {
                  // The user is looking at this row, so show the failure there instead of as a toast
                  onMonitorsChange((ms) => withApplyResult(ms, [m.id], v, result));
                  recordFailures(result);
                })
                .catch(fail),
            )
          }
        />
      ))}
    </Card>
  );
}
