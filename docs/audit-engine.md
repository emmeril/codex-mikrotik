# Audit engine A–Z

The nine read-only MCP tools work in stdio, HTTP and Telegram via the shared read-only tool list. They supplement, not replace, packet-path diagnostics and the official RouterOS documentation.

1. Call mikrotik_full_audit with domain=system. Retain audit_id and scan every domain listed in coverage (one domain per call). The script/scheduler aliases scan automation and can reuse the ID.
2. Call mikrotik_audit_verify, mikrotik_topology and mikrotik_dependency_map. Read missing evidence with approved bounded queries; do not invent results. Compare independent snapshots with mikrotik_config_diff (only common verified projections).
3. Use mikrotik_knowledge for local runbooks and official manual links. It is not a live documentation crawler.
4. For a proposed change, call mikrotik_validate_config with the exact command and attributes. A denial cannot be bypassed with another write tool. HTTP and Telegram preview preflight and shared runWriteCommand repeat live checks; existing human approval stays mandatory.

## Scope and security

Catalog covers common RouterOS 6/7 domains, not all menus, packages or field values. VERIFIED means that a fixed property projection returned below its cap, not proof of end-to-end behavior. A missing field is not a negative fact. BLOCKED does not distinguish unsupported menu from denial or transport error. Version-specific alternatives are NOT_APPLICABLE. External automation, relative/indirect scripts and actual packet path require separate evidence. full_system_verified is deliberately false. A snapshot is not atomic.

Each menu read uses a separate bounded connection, up to 64 retained rows (or configured smaller cap). Large tables can be partial; the server still transmits API replies. Audit snapshots are process-local, at most eight, expire after 10 minutes from creation, and disappear on restart. HTTP stateless calls in the same process can reuse IDs; Telegram CLI restarts may lose IDs. Never include raw credentials, file exports, environment or script body in reports.

Automation reads fixed metadata by default. A local administrator may opt in with MIKROTIK_AUDIT_SCRIPT_SOURCE_ENABLED=true and restart the relevant service. The dedicated analyzer requests only fixed event/source fields, scans locally, discards raw code, and returns metadata, possible known menu actions, possible script-name references and control constructs. It is a conservative lexical analysis, not a RouterOS interpreter. Do not infer execution, conditions, exact selectors or safety from hints. Script bodies may contain credentials; generic sensitive path protection remains unchanged. Never request raw source using the generic tool.

## Write gate (breaking safety behavior)

All writes via the shared execution function now require fresh target/dependency projections and automation inventory, even if previously approved. Only supported catalog change domains are allowed; unknown/high-risk menus are denied. Exact existing RouterOS .id is required for non-add actions. Capped or blocked required menus, invalid/dynamic target, duplicate names or unknown queue types deny the operation.

Source inventory must be readable through the dedicated opt-in. Nonempty or possibly conflicting automation requires local administrator review. Review actual source and external controllers locally; if the exact menu is appropriate, set MIKROTIK_AUDIT_REVIEWED_AUTOMATION_SHA256 to the review_fingerprint produced by automation scan, and MIKROTIK_AUDIT_REVIEWED_AUTOMATION_MENUS to comma-separated exact menu paths. Restart services. Any source/stable trigger fingerprint drift invalidates the review. Do not automate copying this fingerprint or allow AI to approve it. Missing source, permission, unsupported menu, or oversized/capped data cannot be overridden by the fingerprint. For unsupported changes use a separate local administrator workflow.

This gate is not a full syntax simulator, complete dependency solver or transaction. It does not guarantee absence of other automation, preserve management reachability automatically, or detect every change between preview and execution. Review blast radius, rollback and verify read-only after execution and automation cycle. No router change or service activation occurs by installing the code.
