//! Unix-socket protocol between `core-api` (TypeScript) and `maleod`.
//!
//! Framing: one JSON object per line, request then response, on a persistent
//! connection. The socket is mode 0660 owned by `maleocloud`, so only the
//! control plane and the ops group can reach it.

use crate::host;
use crate::quota::{self, Quota};
use crate::runtime::{Registry, StartRequest};
use maleo_buildpacks::{detect, plan};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Debug, Deserialize)]
pub struct Request {
    #[serde(default)]
    pub id: String,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Debug, Serialize)]
pub struct Response {
    pub id: String,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl Response {
    pub fn ok(id: &str, data: Value) -> Self {
        Self {
            id: id.to_string(),
            ok: true,
            data: Some(data),
            error: None,
        }
    }

    pub fn error(id: &str, message: impl Into<String>) -> Self {
        Self {
            id: id.to_string(),
            ok: false,
            data: None,
            error: Some(message.into()),
        }
    }
}

pub struct Context {
    pub registry: Arc<Registry>,
    pub state_dir: std::path::PathBuf,
}

fn params<'a, T: Deserialize<'a>>(request: &'a Request) -> Result<T, String> {
    T::deserialize(&request.params).map_err(|error| format!("invalid params: {error}"))
}

impl Context {
    pub fn dispatch(&self, request: &Request) -> Response {
        match request.method.as_str() {
            "ping" => Response::ok(&request.id, json!({ "pong": true, "version": env!("CARGO_PKG_VERSION") })),
            "host.metrics" => {
                let metrics = host::sample();
                let disk = host::disk_usage(&self.state_dir.display().to_string());
                Response::ok(
                    &request.id,
                    json!({
                        "host": metrics,
                        "disk": disk.map(|(total, used)| json!({ "totalGb": total, "usedGb": used })),
                        "artifacts": self.state_dir.display().to_string(),
                    }),
                )
            }
            "plan.detect" => {
                #[derive(Deserialize)]
                struct Detect {
                    files: Vec<String>,
                }
                match params::<Detect>(request).and_then(|input| {
                    detect(&input.files).map_err(|error| error.to_string())
                }) {
                    Ok(framework) => Response::ok(
                        &request.id,
                        json!({ "framework": framework, "label": framework.label(), "firstClass": framework.is_first_class() }),
                    ),
                    Err(error) => Response::error(&request.id, error),
                }
            }
            "plan.build" => {
                #[derive(Deserialize)]
                struct Detect {
                    files: Vec<String>,
                }
                match params::<Detect>(request).and_then(|input| {
                    detect(&input.files).map_err(|error| error.to_string())
                }) {
                    Ok(framework) => Response::ok(&request.id, json!(plan(framework))),
                    Err(error) => Response::error(&request.id, error),
                }
            }
            "quota.apply" => {
                #[derive(Deserialize)]
                struct Apply {
                    unit: String,
                    quota: Quota,
                }
                match params::<Apply>(request) {
                    Ok(input) => match quota::apply(&input.unit, &input.quota) {
                        Ok(path) => Response::ok(&request.id, json!({ "cgroup": path })),
                        Err(error) => Response::error(&request.id, error.to_string()),
                    },
                    Err(error) => Response::error(&request.id, error),
                }
            }
            "quota.remove" => {
                #[derive(Deserialize)]
                struct Remove {
                    unit: String,
                }
                match params::<Remove>(request) {
                    Ok(input) => match quota::remove(&input.unit) {
                        Ok(()) => Response::ok(&request.id, json!({ "removed": true })),
                        Err(error) => Response::error(&request.id, error.to_string()),
                    },
                    Err(error) => Response::error(&request.id, error),
                }
            }
            "unit.start" => match params::<StartRequest>(request) {
                Ok(input) => match self.registry.start(input) {
                    Ok(state) => Response::ok(&request.id, json!(state)),
                    Err(error) => Response::error(&request.id, error.to_string()),
                },
                Err(error) => Response::error(&request.id, error),
            },
            "unit.stop" => {
                #[derive(Deserialize)]
                struct Stop {
                    unit: String,
                }
                match params::<Stop>(request) {
                    Ok(input) => match self.registry.stop(&input.unit) {
                        Ok(()) => Response::ok(&request.id, json!({ "stopped": input.unit })),
                        Err(error) => Response::error(&request.id, error.to_string()),
                    },
                    Err(error) => Response::error(&request.id, error),
                }
            }
            "unit.list" => Response::ok(&request.id, json!(self.registry.list())),
            "unit.logs" => {
                #[derive(Deserialize)]
                struct Logs {
                    unit: String,
                    #[serde(default = "default_lines")]
                    lines: usize,
                }
                fn default_lines() -> usize {
                    200
                }
                match params::<Logs>(request) {
                    Ok(input) => match self.registry.logs(&input.unit, input.lines) {
                        Ok(lines) => Response::ok(&request.id, json!({ "lines": lines })),
                        Err(error) => Response::error(&request.id, error.to_string()),
                    },
                    Err(error) => Response::error(&request.id, error),
                }
            }
            other => Response::error(&request.id, format!("unknown method {other}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn context() -> Context {
        let dir = std::env::temp_dir().join("maleod-test-rpc");
        Context {
            registry: Arc::new(Registry::new(&dir).unwrap()),
            state_dir: dir,
        }
    }

    #[test]
    fn ping_answers_with_version() {
        let response = context().dispatch(&Request {
            id: "1".into(),
            method: "ping".into(),
            params: json!({}),
        });
        assert!(response.ok);
        assert!(response.data.unwrap().get("version").is_some());
    }

    #[test]
    fn detects_framework_over_rpc() {
        let response = context().dispatch(&Request {
            id: "2".into(),
            method: "plan.detect".into(),
            params: json!({ "files": ["Cargo.toml", "rufast.toml"] }),
        });
        assert_eq!(response.data.unwrap()["framework"], "rufast");
    }

    #[test]
    fn unknown_method_is_an_error() {
        let response = context().dispatch(&Request {
            id: "3".into(),
            method: "nope".into(),
            params: json!({}),
        });
        assert!(!response.ok);
    }
}
