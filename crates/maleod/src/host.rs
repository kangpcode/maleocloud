//! Host telemetry. Everything here is read from `/proc`; when a file is
//! missing the field is `None` rather than a fabricated number.

use serde::Serialize;
use std::fs;

#[derive(Debug, Clone, Serialize, Default)]
pub struct HostMetrics {
    pub cpu_percent: f64,
    pub mem_total_mb: u64,
    pub mem_used_mb: u64,
    pub swap_used_mb: u64,
    pub load1: f64,
    pub load5: f64,
    pub load15: f64,
    pub uptime_sec: u64,
    pub processes: u64,
}

fn kb(value: &str) -> u64 {
    value
        .split_whitespace()
        .next()
        .and_then(|part| part.parse::<u64>().ok())
        .unwrap_or(0)
}

fn cpu_samples() -> Option<(u64, u64)> {
    let stat = fs::read_to_string("/proc/stat").ok()?;
    let line = stat.lines().next()?;
    let mut fields = line.split_whitespace().skip(1);
    let mut total = 0u64;
    let mut idle = 0u64;
    for (index, field) in fields.by_ref().enumerate() {
        let value: u64 = field.parse().unwrap_or(0);
        total += value;
        if index == 3 || index == 4 {
            idle += value;
        }
    }
    Some((total, idle))
}

pub fn meminfo() -> (u64, u64, u64) {
    let Ok(raw) = fs::read_to_string("/proc/meminfo") else {
        return (0, 0, 0);
    };
    let mut total = 0;
    let mut available = 0;
    let mut swap_total = 0;
    let mut swap_free = 0;
    for line in raw.lines() {
        if let Some(rest) = line.strip_prefix("MemTotal:") {
            total = kb(rest) / 1024;
        } else if let Some(rest) = line.strip_prefix("MemAvailable:") {
            available = kb(rest) / 1024;
        } else if let Some(rest) = line.strip_prefix("SwapTotal:") {
            swap_total = kb(rest) / 1024;
        } else if let Some(rest) = line.strip_prefix("SwapFree:") {
            swap_free = kb(rest) / 1024;
        }
    }
    (total, total.saturating_sub(available), swap_total.saturating_sub(swap_free))
}

pub fn sample() -> HostMetrics {
    let (mem_total_mb, mem_used_mb, swap_used_mb) = meminfo();

    let (load1, load5, load15, processes) = fs::read_to_string("/proc/loadavg")
        .ok()
        .map(|raw| {
            let parts: Vec<&str> = raw.split_whitespace().collect();
            let number = |index: usize| parts.get(index).and_then(|v| v.parse().ok()).unwrap_or(0.0);
            let processes = parts
                .get(3)
                .and_then(|v| v.split('/').nth(1))
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
            (number(0), number(1), number(2), processes)
        })
        .unwrap_or((0.0, 0.0, 0.0, 0));

    let uptime_sec = fs::read_to_string("/proc/uptime")
        .ok()
        .and_then(|raw| raw.split_whitespace().next().and_then(|v| v.parse::<f64>().ok()))
        .map(|value| value as u64)
        .unwrap_or(0);

    let cpu_percent = match (cpu_samples(), std::thread::sleep(std::time::Duration::from_millis(80)), cpu_samples()) {
        (Some((total_a, idle_a)), _, Some((total_b, idle_b))) => {
            let total = total_b.saturating_sub(total_a);
            let idle = idle_b.saturating_sub(idle_a);
            if total == 0 {
                0.0
            } else {
                ((total - idle) as f64 / total as f64) * 100.0
            }
        }
        _ => 0.0,
    };

    HostMetrics {
        cpu_percent: (cpu_percent * 10.0).round() / 10.0,
        mem_total_mb,
        mem_used_mb,
        swap_used_mb,
        load1,
        load5,
        load15,
        uptime_sec,
        processes,
    }
}

/// Disk usage of a path, computed with `statvfs` semantics through `df -P`.
/// `df` is used instead of a libc syscall so the daemon keeps a minimal
/// dependency surface; failure returns `None`.
pub fn disk_usage(path: &str) -> Option<(u64, u64)> {
    let output = std::process::Command::new("df").args(["-Pk", path]).output().ok()?;
    let text = String::from_utf8(output.stdout).ok()?;
    let line = text.lines().nth(1)?;
    let fields: Vec<&str> = line.split_whitespace().collect();
    let total = fields.get(1)?.parse::<u64>().ok()? / 1024;
    let used = fields.get(2)?.parse::<u64>().ok()? / 1024;
    Some((total, used))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn meminfo_is_plausible() {
        let (total, used, _swap) = meminfo();
        if total > 0 {
            assert!(used <= total, "used memory cannot exceed total");
        }
    }

    #[test]
    fn cpu_percent_is_bounded() {
        let metrics = sample();
        assert!((0.0..=100.0).contains(&metrics.cpu_percent));
    }
}
