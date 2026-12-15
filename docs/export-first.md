# Export-First Hybrid Audit

Static root export is the first configuration evidence for systemic audits, root-cause analysis and change recommendations. API is still required for live routes, dynamic queues, sessions, link rates, counters, logs and packet-path verification. See the [official configuration management manual](https://manual.mikrotik.com/docs/getting-started/configuration-management/).

## Local setup (Linux, OpenSSH client)

Create a dedicated router SSH account with only ssh,read policies (no write, sensitive, ftp or admin policies). Restrict its allowed source to the management host. Install a supported public key on the router, retain its private key locally with restrictive permissions, and establish a known_hosts file containing the router host key verified independently by the administrator. Do not trust an unverified ssh-keyscan result or disable host checking. The SSH host is MIKROTIK_HOST; use the same router as the API. The code invokes /usr/bin/ssh with fixed arguments, no shell and no agent/forwarding; it uses the local key without a passphrase prompt. Use an isolated least-privilege key.

Add to .env (paths must be absolute and without whitespace):

```dotenv
MIKROTIK_EXPORT_ENABLED=true
MIKROTIK_EXPORT_SSH_USER=codex-export
MIKROTIK_EXPORT_SSH_PORT=22
MIKROTIK_EXPORT_SSH_KEY=/root/.ssh/codex-export
MIKROTIK_EXPORT_SSH_KNOWN_HOSTS=/root/.ssh/codex-router-known-hosts
MIKROTIK_SENSITIVE_READ_ENABLED=false
MIKROTIK_AUDIT_SCRIPT_SOURCE_ENABLED=true
```

Restart the MCP process after editing. SSH is disabled by default. RouterOS 6 uses /export terse hide-sensitive; 7 uses /export terse (sensitive fields omitted by default). Identity is read through API and SSH; API identity/version is read again after export, and version header must match. The host key must be locally pinned. No file is written on the router. Exit code, diagnostics, timeout, output cap, invalid control characters and missing version are handled fail-closed. RouterOS may report command errors as text; unsupported statements and #error exporting markers produce PARTIAL.

## Tools

- mikrotik_export_config / mikrotik_refresh_context: capture a new live export, return inventory and export_id.
- mikrotik_config_context: read inventory, parser errors, automation count and menus outside the API catalog.
- mikrotik_config_search: page by menu prefix; follow next_offset. Inspect /system, /tool, /ip, /ppp, /interface and all discovered domains. Unknown menu values are not automatically trusted.
- mikrotik_audit_hybrid: collect each API domain with export_id and the same audit_id; mode=verify checks both ledgers. Investigate uncatalogued menus with targeted safe API queries and runtime evidence.
- mikrotik_export_diff: compare two live contexts of the same router/version. Reports menu changes including withheld fields, not secrets.
- mikrotik_parse_rsc: offline file configured locally via MIKROTIK_EXPORT_LOCAL_RSC; no caller path, no raw RSC input/output, no live binding or write authority.

The parser understands common terse paths, compact menu headings, quoted/escaped values, continuations, bracket selectors and nested brace statements. It is deliberately not an interpreter or full RouterOS grammar. Source and arbitrary free text stay local; output includes allowlisted structured fields and lexical hook hints. Names and network metadata may themselves be sensitive: use only an authenticated private MCP transport. Source may embed secrets and its semantics are not proven by hints. Raw source, comments, unknown values and selectors are withheld; review actual logic locally when needed. No import, execution or restore. Export defaults, user accounts, certificates, keys, dynamic/runtime state and some package settings may be absent. A PARSED export is not proof of complete coverage.

Limits: 4 MiB export, 12,000 statements, 45s SSH call, 50 projected statements per page, four in-memory contexts expiring after 10 minutes; no export cache on disk. Digests use a process-local keyed hash; context IDs do not survive restart. API snapshot and export are not atomic. If export or parser fails, report partial audit, use safe API reads only for local findings. Do not claim full verification.

## Change gate

Fresh SSH export is required even if an earlier API-only preview passed. If SSH is not configured or export is partial, writes fail closed. If export includes automation statements, the local administrator must additionally review the source and scope, then set MIKROTIK_EXPORT_REVIEWED_AUTOMATION_SHA256 to the export automation_review_fingerprint and MIKROTIK_EXPORT_REVIEWED_AUTOMATION_MENUS to the exact comma-separated menu paths. Restart MCP. Do not automatically approve or copy the digest; any observed automation statement change invalidates review. The export digest is separate from the API automation review. Existing API automation review, target validation, approval and immediate read-back remain required. Exact export and API fingerprints are bound to HTTP preview and checked again at execution, so observed configuration drift requires new approval. Concurrent change after preflight remains possible; this is not a transaction or rollback engine. Keep management access and validate after the normal automation cycle.
