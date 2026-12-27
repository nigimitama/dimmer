import {
  Button,
  makeStyles,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
  ProgressBar,
  tokens,
} from "@fluentui/react-components";
import type { Progress } from "../lib/updater";

const useStyles = makeStyles({
  body: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS },
});

type Props = {
  version: string;
  /** null until the user starts the update */
  progress: Progress | null;
  onUpdate(): void;
};

export function UpdateBanner({ version, progress, onUpdate }: Props) {
  const styles = useStyles();
  const installing = progress !== null;
  // Without a known size the bar is indeterminate (value undefined)
  const value = progress?.total ? Math.min(progress.downloaded / progress.total, 1) : undefined;

  return (
    <MessageBar intent="info" layout="multiline">
      <MessageBarBody className={styles.body}>
        <MessageBarTitle>Update available</MessageBarTitle>
        {installing ? `Downloading version ${version}… Dimmer restarts when it's installed.` : `Version ${version} is ready to install.`}
        {installing && <ProgressBar value={value} aria-label="Download progress" />}
      </MessageBarBody>
      <MessageBarActions>
        <Button appearance="primary" disabled={installing} onClick={onUpdate}>
          Update
        </Button>
      </MessageBarActions>
    </MessageBar>
  );
}
