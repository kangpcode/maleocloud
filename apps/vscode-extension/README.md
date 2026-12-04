# MaleoCloud for VS Code (Cursor, Windsurf, OpenVSX)

Deploy to MaleoCloud from the editor: device-flow sign-in, a live project list, one-click preview
and production deploys, and the build log streamed into an output channel while it runs.

## Sign in

1. Run **MaleoCloud: Sign in** from the command palette or the account icon in the sidebar.
2. The extension requests a device code from `maleo.apiUrl`, copies it to the clipboard and opens
   the approval page (`<panel origin>/app/device`).
3. Approve the code in the panel. The extension polls `/api/v1/auth/device/token` every five seconds
   and stores the resulting API token in VS Code `SecretStorage` — never in settings or files.

`maleo.apiUrl` defaults to `http://localhost:8787`; change it for a remote control plane.
`maleo.panelUrl` is only used by "Open project in panel".

## Deploy

The project tree lists every project the signed-in account can read. Inline actions on a project:

- **Deploy to Preview** — uploads the selected workspace folder as a preview deployment.
- **Deploy to Production** — same upload with `environment: production`, which triggers the atomic
  Gungnir cutover on success.

Each deployment streams `/api/v1/deployments/:id/logs/stream` (SSE) into the **MaleoCloud** output
channel and into the progress notification. Nothing is invented locally: the final status and the
preview URL come from the API response.

Expanding a project shows its ten most recent deployments. Clicking one follows its build log;
the inline history action rolls production back to it.

## Upload rules

- Text files only, up to 1.5 MB each, 12 MB and 4000 files per deployment — the same budget as the
  control-plane deployment API. Binary files are reported in the log and must go through the
  `maleo` CLI artifact store.
- `node_modules`, `.git`, `dist`, `build`, `target`, `.next`, `.nuxt`, `.svelte-kit`, `.astro`,
  `.output`, `vendor`, `.maleo`, `.venv`, `__pycache__` and dotfiles are skipped.

## Commands

| Command | Purpose |
| --- | --- |
| `maleo.login` | Device-flow sign-in |
| `maleo.logout` | Remove the stored token |
| `maleo.refresh` | Reload projects |
| `maleo.deployPreview` | Deploy the workspace to preview |
| `maleo.deployProduction` | Deploy the workspace to production |
| `maleo.streamLogs` | Follow a deployment's build log |
| `maleo.rollback` | Roll production back to a ready deployment |
| `maleo.openProject` | Open the project in the panel |
| `maleo.showOutput` | Focus the MaleoCloud output channel |

## Build and package

```bash
npm install
npm run compile:extension                       # from the repository root
npm run package -w maleocloud                    # → .maleo/maleocloud-vscode.vsix
```

`npm run package` runs `vscode:prepublish` (compile) and writes the VSIX outside the package
directory, so a stale `.vsix` never ends up inside a later package. The manifest points at
`media/icon.png` (128 × 128) for the Marketplace icon.

Brand assets live in `media/`, rendered from the checked-in SVGs with headless Chrome:

| Asset | Size | Used for |
| --- | --- | --- |
| `media/icon.png` | 128 × 128 | Marketplace / OpenVSX icon (`package.json#icon`) |
| `media/banner.png` | 1280 × 640 | Listing banner for the Marketplace/GitHub pages (not referenced from this README, because a relative image needs a `repository` URL) |

Publishing needs credentials and was not performed here:

```bash
VSCE_PAT=... npm run publish:marketplace -w maleocloud
OVSX_PAT=... npm run publish:openvsx -w maleocloud
```

`ovsx publish` uploads the VSIX produced by `npm run package`; run that first.

## Licence

Apache-2.0, matching the rest of MaleoCloud (see `LICENSE`).
