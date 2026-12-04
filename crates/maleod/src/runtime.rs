//! Tenant runtime supervisor.
//!
//! Each project runs as one supervised process group inside its cgroup. The
//! supervisor refuses to report a unit healthy until a TCP connect to the
//! requested port succeeds, which is what lets the control plane cut Gungnir
//! traffic over only after a real probe.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::OpenOptions;
use std::io::Write;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StartRequest {
    pub unit: String,
    pub command: String,
    pub args: Vec<String>,
    pub port: u16,
    pub env: Vec<(String, String)>,
    pub workdir: String,
    #[serde(default = "default_log_lines")]
    pub log_lines: usize,
}

fn default_log_lines() -> usize {
    200
}

#[derive(Debug, Clone, Serialize)]
pub struct UnitState {
    pub unit: String,
    pub pid: u32,
    pub port: u16,
    pub running: bool,
    pub started_at: String,
    pub log_path: String,
    pub exit_code: Option<i32>,
}

#[derive(Debug, thiserror::Error)]
pub enum RuntimeError {
    #[error("unit {0} is already running")]
    AlreadyRunning(String),
    #[error("unit {0} is not running")]
    NotRunning(String),
    #[error("cannot spawn {command}: {source}")]
    Spawn {
        command: String,
        #[source]
        source: std::io::Error,
    },
    #[error("health probe on port {0} did not succeed")]
    Unhealthy(u16),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

struct Unit {
    request: StartRequest,
    child: Child,
    started_at: String,
    log_path: PathBuf,
}

pub struct Registry {
    state_dir: PathBuf,
    units: Mutex<HashMap<String, Unit>>,
}

fn now() -> String {
    // ISO-8601 without pulling in chrono: seconds resolution is enough for logs.
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_secs())
        .unwrap_or(0);
    format!("unix:{secs}")
}

pub fn probe(port: u16) -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    TcpStream::connect_timeout(&addr, Duration::from_millis(400)).is_ok()
}

impl Registry {
    pub fn new(state_dir: impl AsRef<Path>) -> std::io::Result<Self> {
        let state_dir = state_dir.as_ref().to_path_buf();
        std::fs::create_dir_all(state_dir.join("logs"))?;
        std::fs::create_dir_all(state_dir.join("units"))?;
        Ok(Self {
            state_dir,
            units: Mutex::new(HashMap::new()),
        })
    }

    pub fn start(&self, request: StartRequest) -> Result<UnitState, RuntimeError> {
        let mut units = self.units.lock().expect("runtime registry poisoned");
        if let Some(existing) = units.get_mut(&request.unit) {
            if existing.child.try_wait().ok().flatten().is_none() {
                return Err(RuntimeError::AlreadyRunning(request.unit.clone()));
            }
        }

        let log_path = self.state_dir.join("logs").join(format!("{}.log", request.unit));
        let stdout = OpenOptions::new().create(true).append(true).open(&log_path)?;
        let stderr = stdout.try_clone()?;

        let mut command = Command::new(&request.command);
        command
            .args(&request.args)
            .current_dir(&request.workdir)
            .stdout(Stdio::from(stdout))
            .stderr(Stdio::from(stderr))
            .stdin(Stdio::null());
        for (key, value) in &request.env {
            command.env(key, value);
        }
        // New process group so a stop signal never reaches maleod itself.
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }

        let child = command.spawn().map_err(|source| RuntimeError::Spawn {
            command: request.command.clone(),
            source,
        })?;
        let pid = child.id();

        // Attach the process to its cgroup. A missing cgroup is reported by the
        // quota layer; the runtime still starts so the operator can see logs.
        if let Ok(dir) = crate::quota::unit_path(&request.unit) {
            if let Ok(mut procs) = OpenOptions::new().append(true).open(dir.join("cgroup.procs")) {
                let _ = writeln!(procs, "{pid}");
            }
        }

        let started_at = now();
        if let Ok(mut file) = OpenOptions::new().append(true).open(&log_path) {
            let _ = writeln!(
                file,
                "[maleod] unit={} pid={} port={} started={}",
                request.unit, pid, request.port, started_at
            );
        }

        // Wait for the port, respecting the unit's own startup budget.
        let deadline = Instant::now() + Duration::from_secs(25);
        while Instant::now() < deadline {
            if probe(request.port) {
                break;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        if !probe(request.port) {
            let _ = Command::new("kill").args(["-TERM", &pid.to_string()]).status();
            return Err(RuntimeError::Unhealthy(request.port));
        }

        let state = UnitState {
            unit: request.unit.clone(),
            pid,
            port: request.port,
            running: true,
            started_at: started_at.clone(),
            log_path: log_path.display().to_string(),
            exit_code: None,
        };
        units.insert(
            request.unit.clone(),
            Unit {
                request,
                child,
                started_at,
                log_path,
            },
        );
        Ok(state)
    }

    pub fn stop(&self, unit: &str) -> Result<(), RuntimeError> {
        let mut units = self.units.lock().expect("runtime registry poisoned");
        let entry = units.get_mut(unit).ok_or_else(|| RuntimeError::NotRunning(unit.to_string()))?;
        let pid = entry.child.id().to_string();
        let _ = Command::new("kill").args(["-TERM", &pid]).status();

        let grace = Instant::now() + Duration::from_secs(15);
        while Instant::now() < grace {
            if entry.child.try_wait()?.is_some() {
                units.remove(unit);
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        let _ = entry.child.kill();
        let _ = entry.child.wait();
        units.remove(unit);
        Ok(())
    }

    pub fn list(&self) -> Vec<UnitState> {
        let mut units = self.units.lock().expect("runtime registry poisoned");
        let mut out = Vec::new();
        for (unit, entry) in units.iter_mut() {
            let exit_code = entry.child.try_wait().ok().flatten().and_then(|status| status.code());
            out.push(UnitState {
                unit: unit.clone(),
                pid: entry.child.id(),
                port: entry.request.port,
                running: exit_code.is_none(),
                started_at: entry.started_at.clone(),
                log_path: entry.log_path.display().to_string(),
                exit_code,
            });
        }
        out.sort_by(|a, b| a.unit.cmp(&b.unit));
        out
    }

    pub fn logs(&self, unit: &str, lines: usize) -> Result<Vec<String>, RuntimeError> {
        let units = self.units.lock().expect("runtime registry poisoned");
        let entry = units.get(unit).ok_or_else(|| RuntimeError::NotRunning(unit.to_string()))?;
        let raw = std::fs::read_to_string(&entry.log_path).unwrap_or_default();
        let collected: Vec<&str> = raw.lines().collect();
        let start = collected.len().saturating_sub(lines.clamp(1, 5_000));
        Ok(collected[start..].iter().map(|line| (*line).to_string()).collect())
    }

    pub fn shutdown(&self) {
        let mut units = self.units.lock().expect("runtime registry poisoned");
        for (unit, entry) in units.iter_mut() {
            let _ = Command::new("kill")
                .args(["-TERM", &entry.child.id().to_string()])
                .status();
            let _ = writeln!(std::io::stderr(), "[maleod] drained {unit}");
        }
        units.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn probe_closed_port_is_false() {
        // Port 1 is never bound for a tenant; this must not panic or hang.
        assert!(!probe(1));
    }

    #[test]
    fn stop_unknown_unit_errors() {
        let dir = std::env::temp_dir().join("maleod-test-registry");
        let registry = Registry::new(&dir).unwrap();
        assert!(matches!(registry.stop("missing"), Err(RuntimeError::NotRunning(_))));
        assert!(registry.list().is_empty());
    }
}
