# Optional RSC Export (API-first is the default)

Static root export is optional supplementary evidence, only for explicitly requested export. Routine audits, diagnosis and configuration changes use native API directly. API is still required for live routes, dynamic queues, sessions, link rates, counters, logs and packet-path verification. See the [official configuration management manual](https://manual.mikrotik.com/docs/getting-started/configuration-management/).

## Local setup

Use the existing MIKROTIK_HOST, MIKROTIK_PORT, MIKROTIK_USERNAME and MIKROTIK_PASSWORD (prefer API SSL or a trusted management VPN). Native /export normally does not return the console text; this implementation creates a uniquely named temporary codex-audit-<uuid>.rsc file at the router root, reads it and removes only the exact generated file after a unique-name lookup, using the returned opaque ID or exact filename fallback. It changes router file storage, not network configuration, and is disabled by default. Explicit no-file requests must use API-only audit. The account needs API/read and sufficient file/export permissions (depending on version, write/ftp/test may be necessary); do not grant sensitive or admin permissions merely to complete an audit. Do not expose API ports publicly.

```dotenv
MIKROTIK_EXPORT_ENABLED=true
MIKROTIK_EXPORT_API_TEMP_FILES=true
```

Export and file lifecycle default to false. Dedicated source analysis defaults to true. Both export flags must be explicitly true for optional export. Generic sensitive read defaults to false.

RouterOS 6 requests terse and hide-sensitive; 7 requests terse with sensitive fields omitted by default. Native API export flag behavior varies on old versions; verify live. RouterOS 7.13+ uses bounded /file/read chunks. Older releases first try /file/print contents with exact byte-size verification.

If an older router omits or truncates inline contents, set `MIKROTIK_EXPORT_LEGACY_FTP_PORT` to its existing FTP service port to allow MCP to download the generated file with `curl`. This optional transfer uses the same private IPv4 address and credentials as the native API. FTP sends credentials and data without encryption, so use it only on a trusted management LAN or VPN. The API still creates the file, verifies its identity and byte size, and checks that it was removed. The option is unset by default. Open a new MCP session after editing `.env`.

Identity/version are checked before and after. If cleanup fails, the error names only the generated file for administrator inspection. A service crash or disconnect can leave an orphan temporary file; no blanket file deletion. Respect requests that prohibit temporary files.

## Tools

- mikrotik_export_config / mikrotik_refresh_context: capture a new live export, return inventory and export_id.
- mikrotik_config_context: read inventory, parser errors, automation count and menus outside the API catalog.
- mikrotik_config_search: page by menu prefix; follow next_offset. Inspect /system, /tool, /ip, /ppp, /interface and all discovered domains. Unknown menu values are not automatically trusted.
- mikrotik_audit_hybrid: collect each API domain with export_id and the same audit_id; mode=verify checks both ledgers. Investigate uncatalogued menus with targeted safe API queries and runtime evidence.
- mikrotik_export_diff: compare two live contexts of the same router/version. Reports menu changes including withheld fields, not secrets.
- mikrotik_parse_rsc: offline file configured locally via MIKROTIK_EXPORT_LOCAL_RSC; no caller path, no raw RSC input/output, no live binding or write authority.

The parser understands common terse paths, compact menu headings, quoted/escaped values, continuations, bracket selectors and nested brace statements. It is deliberately not an interpreter or full RouterOS grammar. Source and arbitrary free text stay local; output includes allowlisted structured fields and lexical hook hints. Names and network metadata may themselves be sensitive: use only an authenticated private MCP transport. Source may embed secrets and its semantics are not proven by hints. Raw source, comments, unknown values and selectors are withheld; review actual logic locally when needed. No import, execution or restore. Export defaults, user accounts, certificates, keys, dynamic/runtime state and some package settings may be absent. A PARSED export is not proof of complete coverage.

Limits: 4 MiB export, 12,000 statements, 60s export command, 120s chunk-loop deadline checked between calls, 15s per file API command, 50 projected statements per page, four in-memory contexts expiring after 10 minutes; no export cache on disk. Digests use a process-local keyed hash; context IDs do not survive restart. API snapshot and export are not atomic. Export and refresh tools plus configuration preflight are marked as maintenance operations rather than strictly read-only, because they create/delete a temporary router file. If export or parser fails, report partial audit, use safe API reads only for local findings. Do not claim full verification.

## Change gate

Export is supplementary context. A failed, disabled or partial export is not a global write blocker. Fresh API target preflight and material dependencies remain required; report gaps and do not claim complete audit. Writes do not create a new export on each operation. Nonempty automation and possible target-menu conflicts are returned as warnings; no manual review fingerprints or menu allowlist variables. Resolve material conflicts and unavailable evidence before writing. Codex CLI uses the clear user instruction as authorization (confirm=true) and automatically preflights and reads back the change; no duplicate preview is required. Telegram keeps its own confirmation. Concurrent changes remain possible; this is not a transaction or rollback engine.
