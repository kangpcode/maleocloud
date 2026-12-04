//! Polyglot buildpack engine.
//!
//! The control plane never guesses a runtime from a MIME type: it hands the
//! artifact tree's file list to this crate, which returns a deterministic
//! [`BuildPlan`]. `maleod` executes that plan inside the tenant's cgroup.
//!
//! RuFast and Papastro are first-class: they get tuned upstream profiles and
//! persistent dependency caches, everything else falls back to a generic plan
//! for its ecosystem.

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, thiserror::Error)]
pub enum BuildpackError {
    #[error("empty artifact tree")]
    Empty,
    #[error("unable to parse {file}: {source}")]
    Manifest {
        file: String,
        #[source]
        source: serde_json::Error,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Framework {
    Rufast,
    Papastro,
    Astro,
    Nextjs,
    Nuxt,
    Sveltekit,
    Vue,
    React,
    Node,
    Bun,
    Deno,
    Php,
    Python,
    Rust,
    Go,
    Java,
    Dotnet,
    Ruby,
    Static,
    Docker,
}

impl Framework {
    /// Frameworks that receive first-class treatment on MaleoCloud.
    pub fn is_first_class(self) -> bool {
        matches!(self, Framework::Rufast | Framework::Papastro)
    }

    pub fn label(self) -> &'static str {
        match self {
            Framework::Rufast => "RuFast",
            Framework::Papastro => "Papastro",
            Framework::Astro => "Astro",
            Framework::Nextjs => "Next.js",
            Framework::Nuxt => "Nuxt",
            Framework::Sveltekit => "SvelteKit",
            Framework::Vue => "Vue",
            Framework::React => "React",
            Framework::Node => "Node.js",
            Framework::Bun => "Bun",
            Framework::Deno => "Deno",
            Framework::Php => "PHP",
            Framework::Python => "Python",
            Framework::Rust => "Rust",
            Framework::Go => "Go",
            Framework::Java => "Java",
            Framework::Dotnet => ".NET",
            Framework::Ruby => "Ruby",
            Framework::Static => "Static",
            Framework::Docker => "Docker",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BuildPlan {
    pub framework: Framework,
    /// Ordered shell steps. Empty means "serve the artifact tree as static files".
    pub steps: Vec<String>,
    /// Directories persisted between builds (dependency and compilation caches).
    pub cache_dirs: Vec<String>,
    /// Command that starts the runtime, if the artifact is not static.
    pub start_command: Option<String>,
    /// Default internal port the runtime binds to.
    pub port: u16,
    pub health_path: String,
    /// Seconds Gungnir keeps draining the previous upstream after cutover.
    pub graceful_drain_sec: u64,
    pub env: Vec<(String, String)>,
}

impl BuildPlan {
    fn static_site() -> Self {
        Self {
            framework: Framework::Static,
            steps: Vec::new(),
            cache_dirs: Vec::new(),
            start_command: None,
            port: 0,
            health_path: "/healthz".into(),
            graceful_drain_sec: 5,
            env: Vec::new(),
        }
    }

    fn generic(framework: Framework, start: &str, port: u16) -> Self {
        Self {
            framework,
            steps: Vec::new(),
            cache_dirs: Vec::new(),
            start_command: Some(start.into()),
            port,
            health_path: "/healthz".into(),
            graceful_drain_sec: 10,
            env: vec![("PORT".into(), port.to_string())],
        }
    }
}

/// Detects the framework from the artifact's relative file paths.
pub fn detect(files: &[String]) -> Result<Framework, BuildpackError> {
    if files.is_empty() {
        return Err(BuildpackError::Empty);
    }
    let set: BTreeSet<&str> = files.iter().map(String::as_str).collect();
    let has = |name: &str| set.contains(name);
    let has_ext = |ext: &str| files.iter().any(|file| file.ends_with(ext));
    let has_prefix = |prefix: &str| files.iter().any(|file| file.starts_with(prefix));

    if has("Dockerfile") || has("docker-compose.yml") || has("compose.yaml") {
        return Ok(Framework::Docker);
    }
    if has("Cargo.toml") {
        // RuFast ships a Cargo.toml with the framework crate.
        return Ok(if has_prefix("rufast.toml") || has("maleo.json") && has("src/main.rs") {
            Framework::Rufast
        } else {
            Framework::Rust
        });
    }
    if has("composer.json") {
        return Ok(if has_prefix("papastro") || has_prefix("config/papastro") {
            Framework::Papastro
        } else {
            Framework::Php
        });
    }
    if has("astro.config.mjs") || has("astro.config.ts") {
        return Ok(Framework::Astro);
    }
    if has("next.config.js") || has("next.config.mjs") || has("next.config.ts") {
        return Ok(Framework::Nextjs);
    }
    if has("nuxt.config.ts") {
        return Ok(Framework::Nuxt);
    }
    if has("svelte.config.js") {
        return Ok(Framework::Sveltekit);
    }
    if has("vite.config.ts") || has("vite.config.js") {
        return Ok(if has_prefix("src/App.vue") || has_ext(".vue") {
            Framework::Vue
        } else {
            Framework::React
        });
    }
    if has("bun.lockb") {
        return Ok(Framework::Bun);
    }
    if has("deno.json") || has("deno.jsonc") {
        return Ok(Framework::Deno);
    }
    if has("package.json") {
        return Ok(Framework::Node);
    }
    if has("go.mod") {
        return Ok(Framework::Go);
    }
    if has("pom.xml") || has("build.gradle") || has("build.gradle.kts") {
        return Ok(Framework::Java);
    }
    if has_ext(".csproj") || has_ext(".sln") {
        return Ok(Framework::Dotnet);
    }
    if has("Gemfile") {
        return Ok(Framework::Ruby);
    }
    if has("requirements.txt") || has("pyproject.toml") {
        return Ok(Framework::Python);
    }
    if has("index.php") {
        return Ok(Framework::Php);
    }
    if has("index.html") {
        return Ok(Framework::Static);
    }
    Err(BuildpackError::Empty)
}

/// Builds the execution plan for a detected framework.
pub fn plan(framework: Framework) -> BuildPlan {
    match framework {
        Framework::Rufast => BuildPlan {
            framework: Framework::Rufast,
            steps: vec!["cargo build --release --locked".into()],
            cache_dirs: vec!["target".into(), "~/.cargo/registry".into(), "~/.cargo/git".into()],
            start_command: Some("./target/release/app".into()),
            port: 8080,
            health_path: "/healthz".into(),
            graceful_drain_sec: 15,
            env: vec![
                ("PORT".into(), "8080".into()),
                ("RUFAST_ENV".into(), "production".into()),
            ],
            ..BuildPlan::static_site()
        },
        Framework::Papastro => BuildPlan {
            framework: Framework::Papastro,
            steps: vec![
                "composer install --no-dev --prefer-dist --no-interaction".into(),
                "php artisan papastro:optimize".into(),
            ],
            cache_dirs: vec!["vendor".into(), "~/.composer/cache".into()],
            start_command: Some("php-fpm -F".into()),
            port: 9000,
            health_path: "/up".into(),
            graceful_drain_sec: 20,
            env: vec![
                ("APP_ENV".into(), "production".into()),
                ("OPCACHE_PROFILE".into(), "production".into()),
            ],
            ..BuildPlan::static_site()
        },
        Framework::Astro => BuildPlan {
            steps: vec!["npm ci".into(), "npm run build".into()],
            cache_dirs: vec!["node_modules".into(), "~/.npm".into()],
            start_command: Some("node ./dist/server/entry.mjs".into()),
            port: 8080,
            ..BuildPlan::generic(framework, "node ./dist/server/entry.mjs", 8080)
        },
        Framework::Nextjs => BuildPlan {
            steps: vec!["npm ci".into(), "npm run build".into()],
            cache_dirs: vec!["node_modules".into(), ".next/cache".into(), "~/.npm".into()],
            ..BuildPlan::generic(framework, "npm run start", 3000)
        },
        Framework::Nuxt => BuildPlan {
            steps: vec!["npm ci".into(), "npm run build".into()],
            cache_dirs: vec!["node_modules".into(), ".nuxt".into()],
            ..BuildPlan::generic(framework, "node .output/server/index.mjs", 3000)
        },
        Framework::Sveltekit => BuildPlan {
            steps: vec!["npm ci".into(), "npm run build".into()],
            cache_dirs: vec!["node_modules".into(), ".svelte-kit".into()],
            ..BuildPlan::generic(framework, "node build", 3000)
        },
        Framework::Vue | Framework::React => BuildPlan {
            steps: vec!["npm ci".into(), "npm run build".into()],
            cache_dirs: vec!["node_modules".into(), "~/.npm".into()],
            ..BuildPlan::static_site()
        },
        Framework::Node => BuildPlan {
            steps: vec!["npm ci --omit=dev".into()],
            cache_dirs: vec!["node_modules".into(), "~/.npm".into()],
            ..BuildPlan::generic(framework, "npm start", 3000)
        },
        Framework::Bun => BuildPlan {
            steps: vec!["bun install --frozen-lockfile".into()],
            cache_dirs: vec!["node_modules".into(), "~/.bun/install/cache".into()],
            ..BuildPlan::generic(framework, "bun run start", 3000)
        },
        Framework::Deno => BuildPlan {
            steps: vec!["deno cache main.ts".into()],
            cache_dirs: vec!["~/.cache/deno".into()],
            ..BuildPlan::generic(framework, "deno run --allow-net main.ts", 8000)
        },
        Framework::Php => BuildPlan {
            steps: vec!["composer install --no-dev --prefer-dist --no-interaction".into()],
            cache_dirs: vec!["vendor".into()],
            ..BuildPlan::generic(framework, "php-fpm -F", 9000)
        },
        Framework::Python => BuildPlan {
            steps: vec![
                "python -m venv .venv".into(),
                ".venv/bin/pip install -r requirements.txt".into(),
            ],
            cache_dirs: vec![".venv".into(), "~/.cache/pip".into()],
            ..BuildPlan::generic(framework, ".venv/bin/gunicorn app:app -b 0.0.0.0:8000", 8000)
        },
        Framework::Rust => BuildPlan {
            steps: vec!["cargo build --release --locked".into()],
            cache_dirs: vec!["target".into(), "~/.cargo/registry".into()],
            ..BuildPlan::generic(framework, "./target/release/app", 8080)
        },
        Framework::Go => BuildPlan {
            steps: vec!["go build -trimpath -o app .".into()],
            cache_dirs: vec!["~/.cache/go-build".into(), "~/go/pkg/mod".into()],
            ..BuildPlan::generic(framework, "./app", 8080)
        },
        Framework::Java => BuildPlan {
            steps: vec!["./mvnw -q -DskipTests package".into()],
            cache_dirs: vec!["~/.m2".into(), "target".into()],
            ..BuildPlan::generic(framework, "java -jar target/app.jar", 8080)
        },
        Framework::Dotnet => BuildPlan {
            steps: vec!["dotnet publish -c Release -o out".into()],
            cache_dirs: vec!["~/.nuget".into()],
            ..BuildPlan::generic(framework, "dotnet out/App.dll", 8080)
        },
        Framework::Ruby => BuildPlan {
            steps: vec!["bundle install --deployment".into()],
            cache_dirs: vec!["vendor/bundle".into()],
            ..BuildPlan::generic(framework, "bundle exec puma -p 3000", 3000)
        },
        Framework::Static => BuildPlan::static_site(),
        Framework::Docker => BuildPlan {
            steps: vec!["docker build -t maleo-tenant .".into()],
            cache_dirs: Vec::new(),
            ..BuildPlan::generic(framework, "docker run --rm maleo-tenant", 8080)
        },
    }
}

/// Fingerprint headers Gungnir should add for a hosted app of this framework.
pub fn fingerprint_headers(framework: Framework, version: &str, stealth: bool) -> Vec<(String, String)> {
    let mut headers = vec![
        ("X-Powered-By".into(), "MaleoCloud".into()),
        ("X-Served-By".into(), "Gungnir".into()),
    ];
    let version = if stealth { "" } else { version };
    match framework {
        Framework::Rufast => headers.push(("X-Framework".into(), format!("RuFast/{version}").trim_end_matches('/').into())),
        Framework::Papastro => headers.push(("X-Framework".into(), format!("Papastro/{version}").trim_end_matches('/').into())),
        _ => {}
    }
    headers
}

#[cfg(test)]
mod tests {
    use super::*;
    use Framework::*;

    fn files(list: &[&str]) -> Vec<String> {
        list.iter().map(|item| (*item).to_string()).collect()
    }

    #[test]
    fn detects_first_class_frameworks() {
        assert_eq!(detect(&files(&["Cargo.toml", "rufast.toml", "src/main.rs"])).unwrap(), Rufast);
        assert_eq!(detect(&files(&["composer.json", "papastro/app.php", "public/index.php"])).unwrap(), Papastro);
    }

    #[test]
    fn detects_polyglot_targets() {
        assert_eq!(detect(&files(&["package.json", "next.config.mjs"])).unwrap(), Nextjs);
        assert_eq!(detect(&files(&["go.mod", "main.go"])).unwrap(), Go);
        assert_eq!(detect(&files(&["Dockerfile"])).unwrap(), Docker);
        assert_eq!(detect(&files(&["index.html", "assets/app.js"])).unwrap(), Static);
        assert!(detect(&files(&[])).is_err());
    }

    #[test]
    fn rufast_gets_persistent_cache() {
        let plan = plan(Rufast);
        assert!(plan.cache_dirs.iter().any(|dir| dir == "target"));
        assert_eq!(plan.graceful_drain_sec, 15);
        assert!(plan.framework.is_first_class());
    }

    #[test]
    fn static_plans_have_no_start_command() {
        let plan = plan(Static);
        assert!(plan.start_command.is_none());
        assert!(plan.steps.is_empty());
    }

    #[test]
    fn fingerprint_respects_stealth() {
        let normal = fingerprint_headers(Rufast, "1.4.0", false);
        assert!(normal.iter().any(|(key, value)| key == "X-Framework" && value == "RuFast/1.4.0"));
        let stealth = fingerprint_headers(Papastro, "2.1.0", true);
        assert!(!stealth.iter().any(|(key, value)| key == "X-Framework" && value.contains("2.1.0")));
    }
}
