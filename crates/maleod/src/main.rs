//! `maleod` — the MaleoCloud host daemon.
//!
//! Runs as root on a managed node, listens on `/run/maleocloud/maleod.sock`
//! (mode 0660, group `maleocloud`) and exposes host metrics, buildpack
//! detection, cgroup quotas and tenant process supervision to `core-api`.

mod host;
mod quota;
mod rpc;
mod runtime;

use clap::Parser;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};

#[derive(Parser, Debug)]
#[command(name = "maleod", version, about = "MaleoCloud host daemon")]
struct Args {
    /// Unix domain socket to listen on.
    #[arg(long, default_value = "/run/maleocloud/maleod.sock", env = "MALEO_SOCKET")]
    socket: PathBuf,
    /// Directory for unit state and captured logs.
    #[arg(long, default_value = "/var/lib/maleocloud", env = "MALEO_STATE_DIR")]
    state_dir: PathBuf,
    /// Refuse to start unless the cgroup root is writable (set for production).
    #[arg(long, default_value_t = false)]
    require_cgroups: bool,
}

async fn handle(stream: UnixStream, context: Arc<rpc::Context>) {
    let (read_half, mut write_half) = stream.into_split();
    let mut lines = BufReader::new(read_half).lines();

    while let Ok(Some(line)) = lines.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<rpc::Request>(trimmed) {
            Ok(request) => {
                let context = Arc::clone(&context);
                // Handlers may block on process spawn or a health probe.
                tokio::task::spawn_blocking(move || context.dispatch(&request))
                    .await
                    .unwrap_or_else(|error| rpc::Response::error("", error.to_string()))
            }
            Err(error) => rpc::Response::error("", format!("invalid request: {error}")),
        };
        let mut payload = match serde_json::to_vec(&response) {
            Ok(bytes) => bytes,
            Err(error) => {
                tracing::error!(%error, "failed to encode response");
                break;
            }
        };
        payload.push(b'\n');
        if write_half.write_all(&payload).await.is_err() {
            break;
        }
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let args = Args::parse();

    if args.require_cgroups && !std::path::Path::new("/sys/fs/cgroup/cgroup.controllers").exists() {
        anyhow::bail!("cgroup v2 is unavailable; refusing to start with --require-cgroups");
    }

    if let Some(parent) = args.socket.parent() {
        std::fs::create_dir_all(parent)?;
        // Make the runtime dir traversable so the control plane (a different
        // user) can reach the socket; the socket itself stays 0660.
        std::fs::set_permissions(
            parent,
            std::fs::Permissions::from_mode(0o755),
        )?;
    }
    if args.socket.exists() {
        std::fs::remove_file(&args.socket)?;
    }

    let registry = Arc::new(runtime::Registry::new(&args.state_dir)?);
    let context = Arc::new(rpc::Context {
        registry: Arc::clone(&registry),
        state_dir: args.state_dir.clone(),
    });

    let listener = UnixListener::bind(&args.socket)?;
    std::fs::set_permissions(&args.socket, std::fs::Permissions::from_mode(0o660))?;
    // Best-effort: hand the socket to the maleocloud service user so the
    // control plane (running as that user in production) can connect.
    let _ = std::process::Command::new("chown")
        .arg("maleocloud:maleocloud")
        .arg(&args.socket)
        .status();

    let host = host::sample();
    tracing::info!(
        socket = %args.socket.display(),
        state_dir = %args.state_dir.display(),
        mem_total_mb = host.mem_total_mb,
        cpu_percent = host.cpu_percent,
        "maleod listening"
    );

    loop {
        tokio::select! {
            accepted = listener.accept() => {
                match accepted {
                    Ok((stream, _)) => {
                        let context = Arc::clone(&context);
                        tokio::spawn(async move { handle(stream, context).await });
                    }
                    Err(error) => tracing::warn!(%error, "accept failed"),
                }
            }
            _ = tokio::signal::ctrl_c() => {
                tracing::info!("shutdown requested");
                break;
            }
        }
    }

    registry.shutdown();
    let _ = std::fs::remove_file(&args.socket);
    tracing::info!("maleod stopped");
    Ok(())
}
