# Export-First Hybrid Audit

Static root export is the first configuration evidence for systemic audits, root-cause analysis and change recommendations. API is still required for live routes, dynamic queues, sessions, link rates, counters, logs and packet-path verification. See the [official configuration management manual](https://manual.mikrotik.com/docs/getting-started/configuration-management/).

## Local setup (native RouterOS API only)

Use the existing MIKROTIK_HOST, MIKROTIK_PORT, MIKROTIK_USERNAME and MIKROTIK_PASSWORD (prefer API SSL or a trusted management VPN). No SSH service, key or additional transport is needed. Native /export normally does not return the console text; this implementation creates a uniquely named temporary codex-audit-<uuid>.rsc file at the router root, reads it and removes only that exact file ID. It changes router file storage, not network configuration, and therefore needs explicit local opt-in. The account needs API/read and sufficient file/export permissions (depending on version, write/ftp/test may be necessary); do not grant sensitive or admin permissions merely to complete an audit. Do not expose API ports publicly.

```dotenv
MIKROTIK_EXPORT_ENABLED=true
MIKROTIK_EXPORT_API_TEMP_FILES=true
MIKROTIK_SENSITIVE_READ_ENABLED=false
MIKROTIK_AUDIT_SCRIPT_SOURCE_ENABLED=true
```

Restart MCP. Old SSH environment settings are no longer used. RouterOS 6 requests terse and hide-sensitive; 7 requests terse with sensitive fields omitted by default. Native API export flag behavior varies on old versions; verify live. RouterOS 7.13+ uses bounded /file/read chunks; older releases use /file/print contents with exact byte-size verification. Old inline size limits can prevent full export; report partial audit, never silently truncate, run scripts, or use SSH fallback. Identity/version are checked before and after. If cleanup fails, the error names only the generated file for administrator inspection. A service crash or disconnect can leave an orphan temporary file; no blanket file deletion. Do not enable file export unless authorized.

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

Fresh native API export is required even if an earlier API-only preview passed. If API export or temporary file opt-in is not configured or export is partial, writes fail closed. If export includes automation statements, the local administrator must additionally review the source and scope, then set MIKROTIK_EXPORT_REVIEWED_AUTOMATION_SHA256 to the export automation_review_fingerprint and MIKROTIK_EXPORT_REVIEWED_AUTOMATION_MENUS to the exact comma-separated menu paths. Restart MCP. Do not automatically approve or copy the digest; any observed automation statement change invalidates review. The export digest is separate from the API automation review. Existing API automation review, target validation, approval and immediate read-back remain required. Codex stdio requires explicit confirmation and repeats export and API preflight at execution; it does not store a preview fingerprint. Telegram previews bind evidence and require new approval if observed configuration drifts. Concurrent change after preflight remains possible; this is not a transaction or rollback engine. Keep management access and validate after the normal automation cycle.
