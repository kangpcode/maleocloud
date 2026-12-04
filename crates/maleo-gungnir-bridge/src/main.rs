use std::io::{self, Read};
use std::path::PathBuf;
use maleo_gungnir_bridge::{apply, render, write_atomic, EdgeConfig};

fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let mut args = std::env::args().skip(1);
    let command = args.next().unwrap_or_else(|| "render".into());
    let path = PathBuf::from(args.next().unwrap_or_else(|| "/etc/maleocloud/Gungnirfile".into()));

    let mut input = String::new();
    io::stdin().read_to_string(&mut input)?;
    let config: EdgeConfig = serde_json::from_str(&input)?;

    match command.as_str() {
        "render" => {
            let rendered = render(&config)?;
            println!("{rendered}");
        }
        "write" => {
            let hash = write_atomic(&path, &render(&config)?)?;
            println!("{}", serde_json::json!({ "path": path, "digest": hash }));
        }
        "apply" => {
            let pid_file = PathBuf::from(
                args.next()
                    .unwrap_or_else(|| "/run/maleocloud/gungnir.pid".into()),
            );
            let hash = apply(&config, &path, &pid_file)?;
            println!("{}", serde_json::json!({ "path": path, "digest": hash, "reloaded": true }));
        }
        other => anyhow::bail!("unknown command {other}; use render | write | apply"),
    }
    Ok(())
}
