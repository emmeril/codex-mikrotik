import { auditDomain, AUDIT_DOMAIN_NAMES, verifyAudit, snapshotTopology, dependencyMap, diffSnapshots, knowledge } from "./audit.js";
import { refreshExport, parseLocalExport, configContext, configSearch, exportDiff, hybridAudit, hybridVerify, validateHybridChange, requireHybridForWrite } from "./export-audit.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import { monitorEthernet, monitorTraffic, pingRouter } from "./diagnostics.js";
import { NETWORK_ENGINEER_INSTRUCTIONS, NETWORK_GUIDES, networkGuide } from "./network-engineer.js";
import {
  INSPECTION_TARGETS,
  inspectRouter,
  runReadCommand,
  runWriteCommand,
} from "./tools.js";
import {
  HttpApprovalStore,
  type HttpConfig,
  validateHttpWrite,
  principalForToken,
} from "./http-security.js";

const scalar = z.union([z.string(), z.number(), z.boolean()]);
const attributesSchema = z
  .record(z.string(), scalar)
  .default({})
  .describe("RouterOS API attributes without the leading '='");

export function createMikrotikMcpServer(
  http?: { config: HttpConfig; approvals: HttpApprovalStore },
): McpServer {
  const server = new McpServer({
    name: "codex-mikrotik",
    version: "0.2.0",
  }, { instructions: NETWORK_ENGINEER_INSTRUCTIONS });

  const auditAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true };
  const auditId = z.string().uuid();
  const exportId = z.string().uuid();
  const rowLimit = z.number().int().min(1).max(1000).default(128);
  for(const name of ["mikrotik_export_config","mikrotik_refresh_context"] as const){
    server.registerTool(name,{
      description:"Capture fresh root RouterOS terse export via fixed native API temporary file lifecycle; parse locally and return only safe inventory, never raw RSC. Requires local opt-in to create/read/remove the temporary file. No SSH.",
      inputSchema:{},annotations:{...auditAnnotations,readOnlyHint:false},
    },async ()=>toolResult(()=>refreshExport()));
  }
  server.registerTool("mikrotik_parse_rsc",{
    description:"Parse the administrator-configured local RSC file only, no caller path or raw source. Offline context cannot authorize live changes.",
    inputSchema:{},annotations:auditAnnotations,
  },async ()=>toolResult(()=>parseLocalExport()));
  server.registerTool("mikrotik_config_context",{
    description:"Get static export inventory including menus outside live API catalog, parser gaps and automation count.",
    inputSchema:{export_id:exportId},annotations:auditAnnotations,
  },async ({export_id})=>toolResult(()=>configContext(export_id)));
  server.registerTool("mikrotik_config_search",{
    description:"Page safe static RSC field projections and structural script hints by menu prefix; no raw export or selectors.",
    inputSchema:{export_id:exportId,menu:z.string().min(1).max(150),offset:z.number().int().min(0).max(12000).default(0),limit:z.number().int().min(1).max(50).default(25)},
    annotations:auditAnnotations,
  },async ({export_id,menu,offset,limit})=>toolResult(()=>configSearch(export_id,menu,offset,limit)));
  server.registerTool("mikrotik_export_diff",{
    description:"Compare two live export contexts of the same verified router. Report changed menus without raw secrets.",
    inputSchema:{before:exportId,after:exportId},annotations:auditAnnotations,
  },async ({before,after})=>toolResult(()=>exportDiff(before,after)));
  server.registerTool("mikrotik_audit_hybrid",{
    description:"Export-first live API audit. Start with domain=system and export_id, continue all domains using returned audit_id; mode=verify combines coverage after collection.",
    inputSchema:{export_id:exportId,audit_id:auditId.optional(),mode:z.enum(["collect","verify"]).default("collect"),domain:z.enum(AUDIT_DOMAIN_NAMES as [string,...string[]]).default("system"),row_limit:rowLimit},
    annotations:auditAnnotations,
  },async ({export_id,audit_id,mode,domain,row_limit})=>toolResult(()=>mode==="verify"?(audit_id?hybridVerify(export_id,audit_id):Promise.reject(new Error("audit_id required for verify"))):hybridAudit(export_id,domain,audit_id,row_limit)));

  server.registerTool("mikrotik_full_audit", {
    title: "Collect one bounded A-Z audit domain",
    description: "Start with domain=system then use the returned audit_id for every domain in coverage. Reads actual fixed-projection RouterOS menus; no writes. A full audit requires all applicable domains and additional evidence for gaps.",
    inputSchema: { domain: z.enum(AUDIT_DOMAIN_NAMES as [string, ...string[]]).default("system"), audit_id: auditId.optional(), row_limit: z.number().int().min(1).max(1000).default(128) },
    annotations: auditAnnotations,
  }, async ({domain,audit_id,row_limit})=>toolResult(()=>auditDomain(domain,audit_id,undefined,undefined,row_limit)));
  for (const name of ["mikrotik_script_audit","mikrotik_scheduler_audit"] as const) {
    server.registerTool(name,{
      title:"Collect automation and script dependencies",
      description:"Read scheduler, scripts and event hooks via fixed projections. Source opt-in is local only; return structural hints, not raw source. Both names collect the same automation domain.",
      inputSchema:{audit_id:auditId.optional(),row_limit:z.number().int().min(1).max(1000).default(128)},annotations:auditAnnotations,
    },async ({audit_id,row_limit})=>toolResult(()=>auditDomain("automation",audit_id,undefined,undefined,row_limit)));
  }
  server.registerTool("mikrotik_audit_verify",{
    description:"Check server-generated evidence ledger for a fresh audit_id; not a guarantee of full system knowledge.",
    inputSchema:{audit_id:auditId},annotations:auditAnnotations,
  },async ({audit_id})=>toolResult(()=>verifyAudit(audit_id)));
  server.registerTool("mikrotik_topology",{
    description:"Build observed topology references from audit snapshot; missing coverage remains visible.",
    inputSchema:{audit_id:auditId},annotations:auditAnnotations,
  },async ({audit_id})=>toolResult(()=>snapshotTopology(audit_id)));
  server.registerTool("mikrotik_dependency_map",{
    description:"Map configuration references and automation hints from server-generated audit snapshot.",
    inputSchema:{audit_id:auditId},annotations:auditAnnotations,
  },async ({audit_id})=>toolResult(()=>dependencyMap(audit_id)));
  server.registerTool("mikrotik_config_diff",{
    description:"Compare two fresh audit snapshots for the same router; only verified common projections are compared.",
    inputSchema:{before:auditId,after:auditId},annotations:auditAnnotations,
  },async ({before,after})=>toolResult(()=>diffSnapshots(before,after)));
  server.registerTool("mikrotik_knowledge",{
    description:"Search local runbooks and official RouterOS manual references; not live web search.",
    inputSchema:{query:z.string().min(1).max(200)},annotations:{...auditAnnotations,openWorldHint:false},
  },async ({query})=>toolResult(()=>knowledge(query)));
  server.registerTool("mikrotik_validate_config",{
    description:"Fresh preflight of exact proposed command, target and automation; uses the locally opted-in temporary API export file lifecycle. Does not change network configuration. Blocked results cannot authorize writes; separate human approval still required.",
    inputSchema:{command:z.string().min(3).max(200),attributes:attributesSchema},annotations:{...auditAnnotations,readOnlyHint:false},
  },async ({command,attributes})=>toolResult(()=>validateHybridChange(command,attributes)));

  const interfacesSchema = z.array(z.string().min(1).max(100)).min(1).max(16)
    .describe("Exact interface names discovered from the router, for example ISP-1. No all or comma-separated selectors.");

  server.registerTool("mikrotik_ethernet_monitor", {
    title: "Read actual Ethernet link rate",
    description: "Read negotiated link rate, duplex and link status using bounded /interface/ethernet/monitor once. Use this for actual port speed. /interface/ethernet/print speed is configuration, not negotiated rate. Does not run a speed test or change configuration.",
    inputSchema: { interfaces: interfacesSchema },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async ({ interfaces }) => toolResult(() => monitorEthernet(interfaces)));

  server.registerTool("mikrotik_traffic", {
    title: "Read current interface RX/TX traffic",
    description: "Take one /interface/monitor-traffic snapshot per interface. RX/TX are bits/s from the router perspective. These are current traffic rates, not link capacity or ISP subscription speed.",
    inputSchema: { interfaces: interfacesSchema },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async ({ interfaces }) => toolResult(() => monitorTraffic(interfaces)));

  server.registerTool("mikrotik_ping", {
    title: "Run a bounded ICMP connectivity probe",
    description: "Send 1-10 ICMP probes from the router without configuration changes. Read routing first for multi-WAN; source address alone does not prove ISP selection. A successful router ping does not verify client forwarding/NAT. Unsupported version-specific parameters return an error.",
    inputSchema: {
      address: z.string().min(1).max(253),
      count: z.number().int().min(1).max(10).default(5),
      interface: z.string().min(1).max(100).optional(),
      src_address: z.string().min(1).max(45).optional(),
      routing_table: z.string().min(1).max(100).optional(),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, async (options) => toolResult(() => pingRouter(options)));

  server.registerTool("mikrotik_guide", {
    title: "MikroTik diagnosis runbooks",
    description: "Read a topic-specific network engineering checklist and official MikroTik references. For system audits, root-cause diagnosis and configuration recommendations, use full_audit and automation, then read actual router evidence including scheduler/script dependencies. Also covers interfaces, routing, firewall/NAT, VLAN, DHCP/DNS, Hotspot/PPPoE, VPN, queues and Wi-Fi. Guidance is not observed router state.",
    inputSchema: {
      topic: z.enum(Object.keys(NETWORK_GUIDES) as [keyof typeof NETWORK_GUIDES, ...(keyof typeof NETWORK_GUIDES)[]]),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ topic }) => toolResult(() => networkGuide(topic)));

  server.registerResource("network-engineering", "mikrotik://knowledge/network-engineering", {
    title: "MikroTik network engineering guidance", mimeType: "text/plain",
  }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/plain", text: NETWORK_ENGINEER_INSTRUCTIONS }] }));

  server.registerTool(
    "mikrotik_inspect",
    {
      title: "Inspect MikroTik",
      description:
        "Read operational data from a MikroTik RouterOS 6 or 7 router. Use target=router to verify connectivity and version. Ethernet speed here is configuration; use mikrotik_ethernet_monitor for negotiated rate. Returned rows may be capped by limit.",
      inputSchema: {
        target: z
          .enum(["router", ...Object.keys(INSPECTION_TARGETS)] as [
            "router", ...(keyof typeof INSPECTION_TARGETS)[],
          ])
          .describe("Data set to inspect"),
        limit: z.number().int().min(1).max(1000).default(100),
      },
      annotations: {
        readOnlyHint: true, destructiveHint: false,
        idempotentHint: true, openWorldHint: true,
      },
    },
    async ({ target, limit }) => toolResult(() => inspectRouter(target, limit)),
  );

  server.registerTool(
    "mikrotik_query",
    {
      title: "Query RouterOS",
      description:
        "Run a read-only RouterOS API /print or /getall command. Query words use RouterOS syntax, such as ?disabled=false.",
      inputSchema: {
        command: z.string().min(3).max(200).describe("Example: /ip/firewall/nat/print"),
        attributes: attributesSchema.optional(),
        queries: z.array(z.string()).max(20).default([]),
        proplist: z.array(z.string()).max(100).default([]),
        limit: z.number().int().min(1).max(1000).default(100),
      },
      annotations: {
        readOnlyHint: true, destructiveHint: false,
        idempotentHint: true, openWorldHint: true,
      },
    },
    async ({ command, attributes, queries, proplist, limit }) =>
      toolResult(() =>
        runReadCommand(command, {
          ...(attributes ? { attributes } : {}),
          queries, proplist, limit,
        }),
      ),
  );

  if (http) {
    const { config, approvals } = http;

    server.registerTool(
      "mikrotik_prepare_change",
      {
        title: "Preview RouterOS configuration change",
        description:
          "Prepare but do NOT execute a single allowlisted RouterOS write. Requires separate terminal administrator approval. Return the exact preview id, fingerprint and expiration to the user.",
        inputSchema: {
          command: z.string().min(3).max(200),
          attributes: attributesSchema,
        },
        annotations: {
          readOnlyHint: false, destructiveHint: false,
          idempotentHint: false, openWorldHint: false,
        },
      },
      async ({ command, attributes }) => toolResult(async () => {
        validateHttpWrite(command, attributes, config);
        const evidenceFingerprint = await requireHybridForWrite(command, attributes);
        return {
          status: "awaiting_local_administrator",
          ...approvals.create(principalForToken(config.bearerToken), command, attributes, evidenceFingerprint),
        };
      }),
    );

    server.registerTool(
      "mikrotik_commit_change",
      {
        title: "Apply administrator-approved RouterOS change",
        description:
          "Use only after the human administrator approves the exact preview locally. A one-time approval is required and the proposed command cannot be modified.",
        inputSchema: {
          preview_id: z.string().uuid(),
        },
        annotations: {
          readOnlyHint: false, destructiveHint: true,
          idempotentHint: false, openWorldHint: false,
        },
      },
      async ({ preview_id }) => toolResult(async () => {
        const taken = approvals.take(preview_id, principalForToken(config.bearerToken));
        if (!taken.ok) throw new Error("Approval required: " + taken.reason);
        const { command, attributes, evidenceFingerprint } = taken.change;
        validateHttpWrite(command, attributes, config);
        if(!evidenceFingerprint)throw new Error("Preview has no audit evidence; prepare again");
        return await runWriteCommand(command, attributes, evidenceFingerprint);
      }),
    );
  } else {
    server.registerTool(
      "mikrotik_execute",
      {
        title: "Change RouterOS configuration",
        description:
          "Run an allowlisted RouterOS write command. Disabled unless MIKROTIK_WRITE_ENABLED=true. The caller must explicitly confirm each operation.",
        inputSchema: {
          command: z.string().min(3).max(200),
          attributes: attributesSchema,
          confirm: z.literal(true).describe("Must be true after reviewing the exact command"),
        },
        annotations: {
          readOnlyHint: false, destructiveHint: true,
          idempotentHint: false, openWorldHint: true,
        },
      },
      async ({ command, attributes }) => toolResult(() => runWriteCommand(command, attributes)),
    );
  }

  return server;
}

async function toolResult(operation: () => Promise<unknown> | unknown) {
  try {
    const result = await operation();
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      isError: true,
      content: [{ type: "text" as const, text: message }],
    };
  }
}
