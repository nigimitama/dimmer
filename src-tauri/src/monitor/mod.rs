//! Monitor enumeration and brightness reads/writes. OS-specific code stays inside MonitorBackend implementations

#[cfg(test)]
pub mod mock;
pub mod win32;

use serde::Serialize;
use std::time::Duration;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MonitorIdent {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct MonitorInfo {
    pub id: String,
    pub name: String,
    /// None if it couldn't be read (e.g. a monitor without DDC/CI support)
    pub brightness: Option<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ApplyFailure {
    pub id: String,
    pub name: String,
    pub error: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct ApplyResult {
    pub attempted: usize,
    pub failed: Vec<ApplyFailure>,
}

impl ApplyResult {
    pub fn any_succeeded(&self) -> bool {
        self.failed.len() < self.attempted
    }
}

pub trait MonitorBackend: Send + Sync {
    /// List connected monitors. Does not talk DDC
    fn list(&self) -> Vec<MonitorIdent>;
    fn get_brightness(&self, id: &str) -> Result<u8, String>;
    fn set_brightness(&self, id: &str, value: u8) -> Result<(), String>;
}

pub const RETRY_DELAYS: [Duration; 2] = [Duration::from_secs(5), Duration::from_secs(15)];

/// Older monitors reply to DDC/CI unreliably, so reads (but not writes) fail now and then. Retry them at short intervals
pub const READ_RETRY_DELAYS: [Duration; 2] =
    [Duration::from_millis(100), Duration::from_millis(250)];

/// Read the brightness, retrying at the given delays on failure
fn read_brightness(
    backend: &dyn MonitorBackend,
    m: &MonitorIdent,
    delays: &[Duration],
    sleep: &dyn Fn(Duration),
) -> Option<u8> {
    let mut result = backend.get_brightness(&m.id);
    let mut attempts = 1;
    for delay in delays {
        if result.is_ok() {
            break;
        }
        sleep(*delay);
        result = backend.get_brightness(&m.id);
        attempts += 1;
    }
    match result {
        Ok(b) => {
            if attempts > 1 {
                log::info!(
                    "read brightness of {} ({}) on attempt {attempts}",
                    m.name,
                    m.id
                );
            }
            Some(b)
        }
        Err(e) => {
            log::warn!(
                "failed to read brightness of {} ({}) after {attempts} attempts: {e}",
                m.name,
                m.id
            );
            None
        }
    }
}

pub fn read_all(backend: &dyn MonitorBackend) -> Vec<MonitorInfo> {
    read_all_with(backend, &READ_RETRY_DELAYS, &std::thread::sleep)
}

pub fn read_all_with(
    backend: &dyn MonitorBackend,
    delays: &[Duration],
    sleep: &dyn Fn(Duration),
) -> Vec<MonitorInfo> {
    backend
        .list()
        .into_iter()
        .map(|m| {
            let brightness = read_brightness(backend, &m, delays, sleep);
            MonitorInfo {
                id: m.id,
                name: m.name,
                brightness,
            }
        })
        .collect()
}

/// While some monitor is unreadable, read again at the given delays and pass changed results to emit.
/// Right after resume or a monitor being connected, a monitor may not answer DDC/CI yet
pub fn reread_while_unreadable(
    backend: &dyn MonitorBackend,
    initial: &[MonitorInfo],
    delays: &[Duration],
    sleep: &dyn Fn(Duration),
    emit: &mut dyn FnMut(&[MonitorInfo]),
) {
    let mut last = initial.to_vec();
    for delay in delays {
        if last.iter().all(|m| m.brightness.is_some()) {
            break;
        }
        sleep(*delay);
        let next = read_all_with(backend, &READ_RETRY_DELAYS, sleep);
        if next != last {
            emit(&next);
        }
        last = next;
    }
}

fn apply_to(backend: &dyn MonitorBackend, targets: &[MonitorIdent], value: u8) -> ApplyResult {
    let failed = targets
        .iter()
        .filter_map(|m| {
            backend
                .set_brightness(&m.id, value)
                .err()
                .map(|error| ApplyFailure {
                    id: m.id.clone(),
                    name: m.name.clone(),
                    error,
                })
        })
        .collect();
    ApplyResult {
        attempted: targets.len(),
        failed,
    }
}

pub fn apply_all(backend: &dyn MonitorBackend, value: u8) -> ApplyResult {
    apply_to(backend, &backend.list(), value)
}

pub fn apply_one(backend: &dyn MonitorBackend, id: &str, value: u8) -> ApplyResult {
    let targets: Vec<_> = backend.list().into_iter().filter(|m| m.id == id).collect();
    if targets.is_empty() {
        return ApplyResult {
            attempted: 0,
            failed: vec![ApplyFailure {
                id: id.into(),
                name: id.into(),
                error: "Monitor not found".into(),
            }],
        };
    }
    apply_to(backend, &targets, value)
}

/// Apply to all monitors, retrying only the failed ones at the given delays
pub fn apply_with_retry(
    backend: &dyn MonitorBackend,
    value: u8,
    delays: &[Duration],
    sleep: &dyn Fn(Duration),
) -> ApplyResult {
    let all = backend.list();
    let mut result = apply_to(backend, &all, value);
    for delay in delays {
        if result.failed.is_empty() {
            break;
        }
        sleep(*delay);
        let retry: Vec<_> = all
            .iter()
            .filter(|m| result.failed.iter().any(|f| f.id == m.id))
            .cloned()
            .collect();
        result = ApplyResult {
            attempted: all.len(),
            failed: apply_to(backend, &retry, value).failed,
        };
    }
    result
}

#[cfg(test)]
mod tests {
    use super::mock::MockBackend;
    use super::*;
    use std::cell::RefCell;

    fn no_sleep(_: Duration) {}

    #[test]
    fn read_all_reports_unreadable_monitor_as_none() {
        let b = MockBackend::new(&[("a", "Ext", Some(60)), ("lap", "Laptop", None)]);
        let all = read_all_with(&b, &READ_RETRY_DELAYS, &no_sleep);
        assert_eq!(
            all[0],
            MonitorInfo {
                id: "a".into(),
                name: "Ext".into(),
                brightness: Some(60)
            }
        );
        assert_eq!(all[1].brightness, None);
    }

    #[test]
    fn read_retries_transient_failures() {
        let b = MockBackend::new(&[("a", "Ext", Some(60))]);
        b.fail_gets("a", 2);
        let slept = RefCell::new(Vec::new());
        let all = read_all_with(&b, &READ_RETRY_DELAYS, &|d| slept.borrow_mut().push(d));
        assert_eq!(all[0].brightness, Some(60));
        assert_eq!(slept.into_inner(), READ_RETRY_DELAYS.to_vec());
        assert_eq!(b.get_calls(), 3);
    }

    #[test]
    fn read_does_not_retry_after_success() {
        let b = MockBackend::new(&[("a", "Ext", Some(60))]);
        read_all_with(&b, &READ_RETRY_DELAYS, &|_| panic!("must not sleep"));
        assert_eq!(b.get_calls(), 1);
    }

    #[test]
    fn read_gives_up_after_all_delays() {
        let b = MockBackend::new(&[("a", "Ext", Some(60))]);
        b.fail_gets("a", 3);
        let all = read_all_with(&b, &READ_RETRY_DELAYS, &no_sleep);
        assert_eq!(all[0].brightness, None);
        assert_eq!(b.get_calls(), 3);
    }

    #[test]
    fn reread_emits_once_monitor_becomes_readable() {
        let b = MockBackend::new(&[("a", "Ext", Some(60)), ("lap", "Laptop", None)]);
        // Fail the initial read (3 attempts with retries) and the first re-read
        b.fail_gets("a", 6);
        let initial = read_all_with(&b, &READ_RETRY_DELAYS, &no_sleep);
        assert_eq!(initial[0].brightness, None);
        let mut emitted = Vec::new();
        let slept = RefCell::new(Vec::new());
        reread_while_unreadable(
            &b,
            &initial,
            &RETRY_DELAYS,
            &|d| slept.borrow_mut().push(d),
            &mut |m| emitted.push(m.to_vec()),
        );
        // The first re-read changes nothing, so no emit. The second one succeeds, so it emits
        assert_eq!(emitted.len(), 1);
        assert_eq!(emitted[0][0].brightness, Some(60));
        assert_eq!(emitted[0][1].brightness, None);
        let long_sleeps: Vec<_> = slept
            .into_inner()
            .into_iter()
            .filter(|d| RETRY_DELAYS.contains(d))
            .collect();
        assert_eq!(long_sleeps, RETRY_DELAYS.to_vec());
    }

    #[test]
    fn reread_does_nothing_when_all_readable() {
        let b = MockBackend::new(&[("a", "Ext", Some(60))]);
        let initial = read_all_with(&b, &READ_RETRY_DELAYS, &no_sleep);
        reread_while_unreadable(
            &b,
            &initial,
            &RETRY_DELAYS,
            &|_| panic!("must not sleep"),
            &mut |_| panic!("must not emit"),
        );
    }

    #[test]
    fn apply_all_continues_after_a_failure() {
        let b = MockBackend::new(&[("lap", "Laptop", None), ("a", "Ext", Some(60))]);
        let r = apply_all(&b, 30);
        assert_eq!(r.attempted, 2);
        assert_eq!(r.failed.len(), 1);
        assert_eq!(r.failed[0].id, "lap");
        assert_eq!(r.failed[0].name, "Laptop");
        assert!(r.any_succeeded());
        assert_eq!(b.get_brightness("a"), Ok(30));
    }

    #[test]
    fn apply_one_only_touches_target() {
        let b = MockBackend::new(&[("a", "A", Some(60)), ("b", "B", Some(60))]);
        let r = apply_one(&b, "b", 20);
        assert!(r.failed.is_empty());
        assert_eq!(b.set_calls(), vec![("b".to_string(), 20)]);
    }

    #[test]
    fn apply_one_unknown_id_fails() {
        let b = MockBackend::new(&[("a", "A", Some(60))]);
        let r = apply_one(&b, "zzz", 20);
        assert_eq!(r.attempted, 0);
        assert_eq!(r.failed.len(), 1);
        assert!(b.set_calls().is_empty());
    }

    #[test]
    fn retry_only_retries_failed_monitors_and_sleeps_given_delays() {
        let b = MockBackend::new(&[("a", "A", Some(60)), ("b", "B", Some(60))]);
        b.fail_sets("b", 1);
        let slept = RefCell::new(Vec::new());
        let r = apply_with_retry(&b, 40, &RETRY_DELAYS, &|d| slept.borrow_mut().push(d));
        assert!(r.failed.is_empty());
        assert_eq!(r.attempted, 2);
        assert_eq!(slept.into_inner(), vec![Duration::from_secs(5)]);
        assert_eq!(
            b.set_calls(),
            vec![
                ("a".to_string(), 40),
                ("b".to_string(), 40),
                ("b".to_string(), 40)
            ]
        );
    }

    #[test]
    fn retry_gives_up_after_all_delays() {
        let b = MockBackend::new(&[("lap", "Laptop", None)]);
        let slept = RefCell::new(Vec::new());
        let r = apply_with_retry(&b, 40, &RETRY_DELAYS, &|d| slept.borrow_mut().push(d));
        assert_eq!(r.failed.len(), 1);
        assert!(!r.any_succeeded());
        assert_eq!(slept.into_inner(), RETRY_DELAYS.to_vec());
        assert_eq!(b.set_calls().len(), 3);
    }

    #[test]
    fn no_monitors_is_not_a_success_but_not_a_failure() {
        let b = MockBackend::new(&[]);
        let r = apply_with_retry(&b, 40, &RETRY_DELAYS, &|_| panic!("must not sleep"));
        assert_eq!(r, ApplyResult::default());
        assert!(!r.any_succeeded());
    }
}
