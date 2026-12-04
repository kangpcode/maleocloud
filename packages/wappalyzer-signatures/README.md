# MaleoCloud technology signatures

`maleocloud.json` contains ready-to-submit definitions for the
[Wappalyzer / webappanalyzer](https://github.com/enthec/webappanalyzer) fingerprint
database, covering every layer of the MaleoCloud stack:

| Technology | Detection anchor |
| :--- | :--- |
| **MaleoCloud** | `X-Powered-By`, `X-MaleoCloud-Region`, `generator` / `hosting-platform` meta, `__MALEOCLOUD_PANEL__` |
| **Gungnir** | `Server: Gungnir/<version> (MaleoCloud)`, `X-Served-By` |
| **RuFast** | `X-Framework: RuFast/<version>`, `framework` meta, `__RUFAST__` |
| **Papastro** | `X-Framework: Papastro/<version>`, `generator` meta, `papastro_session` cookie |

## Header contract emitted by this repository

```
Server: Gungnir/0.9 (MaleoCloud)
X-Served-By: Gungnir
X-Powered-By: MaleoCloud
X-MaleoCloud-Region: id-bdg-1
X-MaleoCloud-Deployment: <deployment-id>
X-MaleoCloud-Panel: <panel-version>
X-Framework: RuFast/0.4        # only for RuFast workloads
```

Enterprise stealth mode drops the version token (`Gungnir` instead of
`Gungnir/0.9`) while keeping the platform identity, as described in the blueprint.

## Submitting upstream

1. Copy the four technology blocks into `src/technologies/m.json` of a fork of
   `enthec/webappanalyzer` (alphabetical placement).
2. Run `npm test` in that repository — the schema validator checks `cats` numeric
   ids, regex escapes and `website` fields.
3. Open a PR describing the stack, with a live URL for each technology
   (`maleocloud.id`, a Gungnir-served host, a RuFast demo, a Papastro demo).

Recommended categories: `62` (PaaS), `88` (Hosting panels), `22` (Web servers),
`18` (Web frameworks).
