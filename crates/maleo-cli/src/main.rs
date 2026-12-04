//! `maleo` — MaleoCloud developer CLI.
//!
//! Design rule: the CLI never invents state. `deploy` uploads a content-addressed
//! file tree, prints the deployment id the API returned and follows the real
//! build log until the deployment reaches `ready` or `failed`.

use anyhow::{anyhow, bail, Context, Result};
use clap::{Parser, Subcommand};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const DEFAULT_API: &str = "http://localhost:8787";
const SKIP_DIRS: [&str; 7] = ["node_modules", "target", ".git", "dist", ".next", "vendor", ".maleo"];
const MAX_FILE_BYTES: u64 = 1_500_000;

#[derive(Parser, Debug)]
#[command(name = "maleo", version, about = "Deploy to MaleoCloud from your terminal")]
struct Cli {
    /// API base URL (falls back to the stored login).
    #[arg(long, global = true, env = "MALEO_API")]
    api: Option<String>,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand, Debug)]
enum Command {
    /// Approve a device-code login in the panel.
    Login {
        #[arg(long)]
        token: Option<String>,
    },
    /// Detect the framework and write maleo.json.
    Init {
        #[arg(long, default_value = ".")]
        path: PathBuf,
    },
    /// Upload a deployment (preview by default).
    Deploy {
        #[arg(long)]
        project: Option<String>,
        #[arg(long)]
        prod: bool,
        #[arg(long, default_value = ".")]
        path: PathBuf,
        #[arg(long)]
        message: Option<String>,
        #[arg(long, default_value_t = false)]
        follow: bool,
        /// List what would be uploaded without sending anything.
        #[arg(long, default_value_t = false)]
        dry_run: bool,
        /// Exclude paths (repeatable), in addition to .maleoignore.
        #[arg(long)]
        exclude: Vec<String>,
    },
    /// Run the project locally using maleo.json and .env.
    Dev {
        #[arg(long, default_value = ".")]
        path: PathBuf,
    },
    /// Show the current login and project context.
    Status,
    /// Stream a deployment build log.
    Logs {
        #[arg(long)]
        deployment: Option<String>,
        #[arg(long)]
        project: Option<String>,
        #[arg(long, default_value_t = false)]
        follow: bool,
    },
    /// Pull or push encrypted environment variables.
    Env {
        #[arg(long)]
        project: String,
        #[arg(long)]
        environment: Option<String>,
        #[arg(long, default_value_t = false)]
        push: bool,
    },
    /// Roll production back to an earlier deployment.
    Rollback {
        #[arg(long)]
        project: String,
        #[arg(long)]
        deployment: String,
    },
    /// List the routes Gungnir is serving for a project.
    Domains {
        #[arg(long)]
        project: String,
    },
}

#[derive(Debug, Serialize, Deserialize, Default)]
struct StoredConfig {
    api: String,
    token: String,
    email: Option<String>,
}

fn config_path() -> Result<PathBuf> {
    let base = std::env::var("MALEO_CONFIG_DIR")
        .ok()
        .map(PathBuf::from)
        .or_else(|| std::env::var("XDG_CONFIG_HOME").ok().map(|dir| Path::new(&dir).join("maleo")))
        .or_else(|| std::env::var("HOME").ok().map(|home| Path::new(&home).join(".config/maleo")))
        .ok_or_else(|| anyhow!("cannot determine a config directory; set MALEO_CONFIG_DIR"))?;
    Ok(base.join("config.json"))
}

fn load_config() -> StoredConfig {
    config_path()
        .ok()
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_config(config: &StoredConfig) -> Result<()> {
    let path = config_path()?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&path, serde_json::to_vec_pretty(config)?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

struct Client {
    api: String,
    token: String,
}

impl Client {
    fn new(api: Option<String>) -> Result<Self> {
        let stored = load_config();
        let api = api
            .or_else(|| (!stored.api.is_empty()).then_some(stored.api))
            .unwrap_or_else(|| DEFAULT_API.to_string());
        let token = std::env::var("MALEO_TOKEN").unwrap_or(stored.token);
        if token.is_empty() {
            bail!("not logged in — run `maleo login --token maleo_pat_...`");
        }
        Ok(Self { api, token })
    }

    fn get(&self, path: &str) -> Result<Value> {
        let response = ureq::get(&format!("{}{}", self.api, path))
            .set("authorization", &format!("Bearer {}", self.token))
            .call()
            .map_err(|error| anyhow!("{path}: {error}"))?;
        Ok(response.into_json::<Value>()?)
    }

    fn post(&self, path: &str, body: Value) -> Result<Value> {
        let response = ureq::post(&format!("{}{}", self.api, path))
            .set("authorization", &format!("Bearer {}", self.token))
            .set("content-type", "application/json")
            .send_json(body)
            .map_err(|error| anyhow!("{path}: {error}"))?;
        Ok(response.into_json::<Value>()?)
    }
}

fn sha256(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

fn read_maleoignore(root: &Path) -> Vec<String> {
    fs::read_to_string(root.join(".maleoignore"))
        .map(|raw| raw.lines().map(str::to_string).collect())
        .unwrap_or_default()
}

fn is_ignored(relative: &str, patterns: &[String]) -> bool {
    patterns.iter().any(|raw| {
        let pattern = raw.trim();
        if pattern.is_empty() || pattern.starts_with('#') {
            return false;
        }
        let pattern = pattern.trim_end_matches('/');
        relative == pattern
            || relative.starts_with(&format!("{pattern}/"))
            || relative.contains(&format!("/{pattern}/"))
            || relative.ends_with(&format!("/{pattern}"))
    })
}

fn collect(root: &Path, extra_ignore: &[String]) -> Result<Vec<(String, Vec<u8>)>> {
    let mut patterns = read_maleoignore(root);
    patterns.extend(extra_ignore.iter().cloned());
    let mut files = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir).with_context(|| format!("read {}", dir.display()))? {
            let entry = entry?;
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            // Skip hidden entries (dotfiles/dirs) — protects secrets like .env.
            if name.starts_with('.') {
                continue;
            }
            let metadata = entry.metadata()?;
            if metadata.is_dir() {
                if SKIP_DIRS.contains(&name.as_str()) {
                    continue;
                }
                stack.push(path);
                continue;
            }
            if !metadata.is_file() || metadata.len() > MAX_FILE_BYTES {
                continue;
            }
            let relative = path
                .strip_prefix(root)?
                .to_string_lossy()
                .replace('\\', "/");
            if is_ignored(&relative, &patterns) {
                continue;
            }
            files.push((relative, fs::read(&path)?));
        }
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));
    if files.is_empty() {
        bail!("no deployable files found in {}", root.display());
    }
    Ok(files)
}

fn login(token: Option<String>) -> Result<()> {
    let mut stored = load_config();
    let api = if stored.api.is_empty() { DEFAULT_API.to_string() } else { stored.api.clone() };
    let crafted = token
        .or_else(|| std::env::var("MALEO_TOKEN").ok())
        .ok_or_else(|| anyhow!("create an API token in the panel (Settings → API tokens) and pass --token"))?;

    let client = Client { api: api.clone(), token: crafted.clone() };
    let me = client.get("/api/v1/auth/me")?;
    stored.api = api;
    stored.token = crafted;
    stored.email = me
        .get("user")
        .and_then(|user| user.get("email"))
        .and_then(Value::as_str)
        .map(str::to_string);
    save_config(&stored)?;
    println!(
        "logged in as {} to {}",
        stored.email.clone().unwrap_or_else(|| "unknown".into()),
        stored.api
    );
    Ok(())
}

fn init(path: &Path) -> Result<()> {
    let mut stack = vec![path.to_path_buf()];
    let mut files = Vec::new();
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().to_string();
            if entry.metadata()?.is_dir() {
                if !SKIP_DIRS.contains(&name.as_str()) && !name.starts_with('.') {
                    stack.push(entry.path());
                }
                continue;
            }
            files.push(name);
        }
    }
    let framework = maleo_buildpacks::detect(&files).map_err(|error| anyhow!(error.to_string()))?;
    let plan = maleo_buildpacks::plan(framework);
    let manifest = json!({
        "project": "",
        "framework": framework,
        "label": framework.label(),
        "firstClass": framework.is_first_class(),
        "build": { "steps": plan.steps, "cache": plan.cache_dirs },
        "runtime": {
            "start": plan.start_command,
            "port": plan.port,
            "healthPath": plan.health_path,
            "gracefulDrainSec": plan.graceful_drain_sec
        }
    });
    let target = path.join("maleo.json");
    fs::write(&target, serde_json::to_vec_pretty(&manifest)?)?;
    println!("detected {} — wrote {}", framework.label(), target.display());
    Ok(())
}

fn read_maleo(path: &Path) -> Value {
    fs::read_to_string(path.join("maleo.json"))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or(Value::Null)
}

fn deploy(
    project: Option<String>,
    prod: bool,
    path: &Path,
    message: Option<String>,
    follow: bool,
    dry_run: bool,
    exclude: &[String],
) -> Result<()> {
    let manifest = read_maleo(path);
    let project = project
        .or_else(|| manifest.get("project").and_then(Value::as_str).map(str::to_string))
        .ok_or_else(|| anyhow!("--project <id> required (or set \"project\" in maleo.json)"))?;

    let files = collect(path, exclude)?;
    let total_bytes: u64 = files.iter().map(|(_, bytes)| bytes.len() as u64).sum();

    if dry_run {
        println!("dry run: {} files, {total_bytes} bytes → project {project}", files.len());
        for (relative, bytes) in &files {
            println!("  {relative} ({})", bytes.len());
        }
        return Ok(());
    }

    let client = Client::new(None)?;
    let payload_files: Vec<Value> = files
        .iter()
        .map(|(relative, bytes)| {
            let hash = sha256(bytes);
            json!({
                "path": relative,
                "sha256": hash,
                "content": String::from_utf8_lossy(bytes)
            })
        })
        .collect();

    let environment = if prod { "production" } else { "preview" };
    println!("uploading {} files ({total_bytes} bytes) to {project} ({environment})", files.len());
    let started = Instant::now();
    let response = client.post(
        &format!("/api/v1/projects/{project}/deployments"),
        json!({
            "environment": environment,
            "message": message.unwrap_or_else(|| format!("maleo deploy from {}", path.display())),
            "files": payload_files
        }),
    )?;
    let deployment = response
        .get("deployment")
        .ok_or_else(|| anyhow!("unexpected response: {response}"))?;
    let id = deployment.get("id").and_then(Value::as_str).unwrap_or_default();
    println!(
        "deployment {id} → {} ({:?})",
        deployment.get("status").and_then(Value::as_str).unwrap_or("?"),
        started.elapsed()
    );

    if follow {
        wait_for(&client, id)?;
    } else {
        println!("follow with: maleo logs --deployment {id} --follow");
    }
    Ok(())
}

fn dev(path: &Path) -> Result<()> {
    const OK: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_";
    let manifest = read_maleo(path);
    let start = manifest
        .pointer("/runtime/start")
        .and_then(Value::as_str)
        .unwrap_or("npm start");
    if let Ok(raw) = fs::read_to_string(path.join(".env")) {
        for line in raw.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            if let Some((key, value)) = line.split_once('=') {
                let key = key.trim();
                if !key.is_empty() && key.chars().all(|c| OK.contains(c)) {
                    std::env::set_var(key, value.trim());
                }
            }
        }
    }
    println!("running: {start}");
    let status = std::process::Command::new("sh")
        .arg("-c")
        .arg(start)
        .current_dir(path)
        .status()
        .context("spawn dev command")?;
    if !status.success() {
        bail!("dev command failed");
    }
    Ok(())
}

fn status() -> Result<()> {
    let stored = load_config();
    println!("api:     {}", if stored.api.is_empty() { "(default)".into() } else { stored.api });
    println!("email:   {}", stored.email.unwrap_or_else(|| "(not logged in)".into()));
    let manifest = read_maleo(Path::new("."));
    if !manifest.is_null() {
        if let Some(project) = manifest.get("project").and_then(Value::as_str) {
            println!("project: {project}");
        }
        if let Some(framework) = manifest
            .pointer("/framework")
            .and_then(Value::as_str)
            .or_else(|| manifest.pointer("/label").and_then(Value::as_str))
        {
            println!("framework: {framework}");
        }
    }
    Ok(())
}

fn wait_for(client: &Client, deployment: &str) -> Result<()> {
    let deadline = Instant::now() + Duration::from_secs(600);
    while Instant::now() < deadline {
        let detail = client.get(&format!("/api/v1/deployments/{deployment}"))?;
        let status = detail
            .get("deployment")
            .and_then(|row| row.get("status"))
            .and_then(Value::as_str)
            .unwrap_or("unknown")
            .to_string();
        if let Some(lines) = detail.get("logs").and_then(Value::as_array) {
            for line in lines.iter().filter_map(Value::as_str) {
                println!("  {line}");
            }
        }
        match status.as_str() {
            "ready" => {
                println!("ready");
                return Ok(());
            }
            "failed" | "cancelled" => bail!("deployment {status}"),
            _ => std::thread::sleep(Duration::from_secs(2)),
        }
    }
    bail!("timed out waiting for the deployment")
}

fn logs(deployment: Option<String>, project: Option<String>, follow: bool) -> Result<()> {
    let client = Client::new(None)?;
    let deployment = match deployment {
        Some(id) => id,
        None => {
            let project = project.ok_or_else(|| anyhow!("--deployment <id> or --project <id> required"))?;
            let detail = client.get(&format!("/api/v1/projects/{project}"))?;
            detail
                .pointer("/deployments/0/id")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow!("no deployments for {project}"))?
                .to_string()
        }
    };
    let mut seen = 0usize;
    loop {
        let detail = client.get(&format!("/api/v1/deployments/{deployment}"))?;
        let lines = detail.get("logs").and_then(Value::as_array).cloned().unwrap_or_default();
        for line in lines.iter().skip(seen).filter_map(Value::as_str) {
            println!("{line}");
        }
        if lines.len() > seen {
            seen = lines.len();
        }
        if !follow {
            return Ok(());
        }
        let status = detail
            .get("deployment")
            .and_then(|row| row.get("status"))
            .and_then(Value::as_str)
            .unwrap_or("unknown");
        if status == "ready" || status == "failed" || status == "cancelled" {
            return Ok(());
        }
        std::thread::sleep(Duration::from_secs(2));
    }
}

fn env(project: &str, environment: Option<String>, push: bool) -> Result<()> {
    let client = Client::new(None)?;
    let environment = environment.unwrap_or_else(|| "production".into());
    if !push {
        let response = client.get(&format!("/api/v1/projects/{project}/env?environment={environment}"))?;
        let target = Path::new(".env").to_path_buf();
        let mut body = String::new();
        if let Some(rows) = response.get("env").and_then(Value::as_array) {
            for row in rows {
                let key = row.get("key").and_then(Value::as_str).unwrap_or_default();
                let value = row.get("value").and_then(Value::as_str).unwrap_or_default();
                body.push_str(&format!("{key}={value}\n"));
            }
        }
        fs::write(&target, &body)?;
        println!("wrote {} ({} entries)", target.display(), body.lines().count());
        return Ok(());
    }

    let raw = fs::read_to_string(".env").context("read .env")?;
    let mut entries = Vec::new();
    for line in raw.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some((key, value)) = line.split_once('=') {
            entries.push(json!({ "key": key.trim(), "value": value.trim() }));
        }
    }
    client.post(
        &format!("/api/v1/projects/{project}/env"),
        json!({ "environment": environment, "entries": entries }),
    )?;
    println!("pushed {} variables to {environment}", entries.len());
    Ok(())
}

fn rollback(project: &str, deployment: &str) -> Result<()> {
    let client = Client::new(None)?;
    let response = client.post(
        &format!("/api/v1/projects/{project}/rollback"),
        json!({ "deploymentId": deployment }),
    )?;
    println!("{}", serde_json::to_string_pretty(&response)?);
    Ok(())
}

fn domains(project: &str) -> Result<()> {
    let client = Client::new(None)?;
    let response = client.get("/api/v1/gungnir")?;
    let routes = response.get("routes").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut printed = 0;
    for route in routes {
        if route.get("project_id").and_then(Value::as_str) != Some(project) {
            continue;
        }
        printed += 1;
        println!(
            "{}{} → deployment {} ({})",
            route.get("hostname").and_then(Value::as_str).unwrap_or("?"),
            route.get("path_prefix").and_then(Value::as_str).unwrap_or("/"),
            route.get("deployment_id").and_then(Value::as_str).unwrap_or("none"),
            if route.get("tls").and_then(Value::as_i64).unwrap_or(0) == 1 { "tls" } else { "plain" }
        );
    }
    if printed == 0 {
        println!("no routes for {project}");
    }
    Ok(())
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Command::Login { token } => login(token),
        Command::Init { path } => init(&path),
        Command::Deploy { project, prod, path, message, follow, dry_run, exclude } => {
            deploy(project, prod, &path, message, follow, dry_run, &exclude)
        }
        Command::Dev { path } => dev(&path),
        Command::Status => status(),
        Command::Logs { deployment, project, follow } => logs(deployment, project, follow),
        Command::Env { project, environment, push } => env(&project, environment, push),
        Command::Rollback { project, deployment } => rollback(&project, &deployment),
        Command::Domains { project } => domains(&project),
    }
}

/// Keeps `BufRead` in scope for future streaming log support without warning.
#[allow(dead_code)]
fn stream_lines(reader: BufReader<fs::File>) -> impl Iterator<Item = String> {
    reader.lines().map_while(Result::ok)
}
