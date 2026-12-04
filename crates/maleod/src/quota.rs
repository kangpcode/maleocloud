//! cgroup v2 quota enforcement.
//!
//! Each hosted project becomes one systemd-style unit under
//! `/sys/fs/cgroup/maleocloud/<unit>`. Quotas are the platform's only hard
//! isolation boundary, so failures are reported, never silently ignored.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

const CGROUP_ROOT: &str = "/sys/fs/cgroup";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Quota {
    /// Fractional vCPU allowance (0.5 → 50000/100000 of one core).
    pub vcpu: f64,
    pub ram_mb: u64,
    /// Relative IO weight, 1..=10000.
    pub io_weight: u32,
    pub pids_max: u32,
}

impl Default for Quota {
    fn default() -> Self {
        Self {
            vcpu: 0.5,
            ram_mb: 512,
            io_weight: 100,
            pids_max: 256,
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum QuotaError {
    #[error("cgroup v2 is not mounted at {0}")]
    Unavailable(String),
    #[error("invalid unit name: {0}")]
    InvalidUnit(String),
    #[error("cannot write {path}: {source}")]
    Write {
        path: String,
        #[source]
        source: std::io::Error,
    },
}

fn valid_unit(unit: &str) -> bool {
    !unit.is_empty()
        && unit.len() <= 96
        && unit
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        && !unit.contains("..")
}

fn write_file(path: &Path, value: &str) -> Result<(), QuotaError> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .truncate(true)
        .open(path)
        .map_err(|source| QuotaError::Write {
            path: path.display().to_string(),
            source,
        })?;
    file.write_all(value.as_bytes())
        .map_err(|source| QuotaError::Write {
            path: path.display().to_string(),
            source,
        })
}

pub fn unit_path(unit: &str) -> Result<PathBuf, QuotaError> {
    if !valid_unit(unit) {
        return Err(QuotaError::InvalidUnit(unit.to_string()));
    }
    Ok(Path::new(CGROUP_ROOT).join("maleocloud").join(unit))
}

/// Creates (or reuses) the unit's cgroup and applies the quota.
pub fn apply(unit: &str, quota: &Quota) -> Result<PathBuf, QuotaError> {
    let controllers = Path::new(CGROUP_ROOT).join("cgroup.controllers");
    if !controllers.exists() {
        return Err(QuotaError::Unavailable(CGROUP_ROOT.to_string()));
    }

    let base = Path::new(CGROUP_ROOT).join("maleocloud");
    fs::create_dir_all(&base).map_err(|source| QuotaError::Write {
        path: base.display().to_string(),
        source,
    })?;

    // Delegate the controllers we enforce to child groups.
    for controller in ["cpu", "memory", "pids", "io"] {
        let subtree = base.join(format!("cgroup.subtree_control"));
        if subtree.exists() {
            let _ = write_file(&subtree, &format!("+{controller}"));
        }
    }

    let dir = unit_path(unit)?;
    fs::create_dir_all(&dir).map_err(|source| QuotaError::Write {
        path: dir.display().to_string(),
        source,
    })?;

    // cpu.max is "<quota> <period>"; 100000µs = one full core.
    let quota_us = ((quota.vcpu.clamp(0.1, 64.0)) * 100_000.0).round() as u64;
    write_file(&dir.join("cpu.max"), &format!("{quota_us} 100000"))?;

    write_file(&dir.join("memory.max"), &(quota.ram_mb * 1024 * 1024).to_string())?;
    write_file(&dir.join("memory.swap.max"), "0")?;
    write_file(&dir.join("pids.max"), &quota.pids_max.to_string())?;
    write_file(&dir.join("io.weight"), &format!("default {}", quota.io_weight.clamp(1, 10_000)))?;

    Ok(dir)
}

pub fn remove(unit: &str) -> std::io::Result<()> {
    let dir = unit_path(unit).map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidInput, error.to_string()))?;
    match fs::remove_dir(&dir) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}

/// Reads the unit's current memory usage in MB, used by the panel's quota card.
pub fn memory_usage_mb(unit: &str) -> Option<u64> {
    let dir = unit_path(unit).ok()?;
    let raw = fs::read_to_string(dir.join("memory.current")).ok()?;
    raw.trim().parse::<u64>().ok().map(|bytes| bytes / 1024 / 1024)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal_units() {
        assert!(unit_path("../../etc").is_err());
        assert!(unit_path("prj_123/../x").is_err());
        assert!(unit_path("prj_123").is_ok());
    }

    #[test]
    fn quota_defaults_are_sane() {
        let quota = Quota::default();
        assert!(quota.vcpu > 0.0);
        assert!(quota.ram_mb >= 128);
        assert!((1..=10_000).contains(&quota.io_weight));
    }
}
