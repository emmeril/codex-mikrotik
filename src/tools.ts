import { verifyAppliedChange } from "./audit.js";
import { preflightForWrite } from "./export-audit.js";
import { RouterOsClient, type CommandOptions } from "./client.js";
import { loadConfig, type RouterOsConfig } from "./config.js";

export const INSPECTION_TARGETS = {
  interfaces: "/interface/print",
  ethernet: "/interface/ethernet/print",
  bridge_ports: "/interface/bridge/port/print",
  bridge_vlans: "/interface/bridge/vlan/print",
  vlans: "/interface/vlan/print",
  ip_addresses: "/ip/address/print",
  routes: "/ip/route/print",
  arp: "/ip/arp/print",
  dhcp_leases: "/ip/dhcp-server/lease/print",
  dhcp_clients: "/ip/dhcp-client/print",
  firewall_filter: "/ip/firewall/filter/print",
  firewall_nat: "/ip/firewall/nat/print",
  firewall_mangle: "/ip/firewall/mangle/print",
  simple_queues: "/queue/simple/print",
  queue_tree: "/queue/tree/print",
  ppp_active: "/ppp/active/print",
  hotspot_active: "/ip/hotspot/active/print",
  ipv6_addresses: "/ipv6/address/print",
  ipv6_routes: "/ipv6/route/print",
  ipv6_firewall: "/ipv6/firewall/filter/print",
  neighbors: "/ip/neighbor/print",
  dns_cache: "/ip/dns/cache/print",
  logs: "/log/print",
} as const;

const SENSITIVE_READ_PATHS = [
  "/certificate",
  "/file",
  "/interface/wireguard",
  "/ip/hotspot/profile",
  "/ip/hotspot/user",
  "/ip/ipsec",
  "/ppp/secret",
  "/radius",
  "/snmp/community",
  "/system/backup",
  "/system/script",
  "/tool/e-mail",
  "/user",
];

const WRITE_ACTIONS = new Set([
  "add",
  "disable",
  "enable",
  "move",
  "remove",
  "reset-counters",
  "set",
]);

export async function inspectRouter(
  target: keyof typeof INSPECTION_TARGETS | "router",
  limit: number,
): Promise<unknown> {
  const config = loadConfig();
  return withClient(async (client) => {
    if (target === "router") {
      const identity = await client.command("/system/identity/print", { limit: 1 });
      const resource = await client.command("/system/resource/print", { limit: 1 });
      return { observed_at: new Date().toISOString(), identity: identity[0] ?? {}, resource: resource[0] ?? {} };
    }
    const { rows, truncated } = await client.commandReply(INSPECTION_TARGETS[target], { limit });
    return { observed_at: new Date().toISOString(), target, count: rows.length, limit, effective_limit: Math.min(limit, config.maxRows), truncated, rows };
  }, config);
}

export async function runReadCommand(
  command: string,
  options: CommandOptions,
): Promise<unknown> {
  const config = loadConfig();
  validateReadCommand(command, config);
  validateOptions(options);
  for (const key of Object.keys(options.attributes ?? {})) {
    if (["file", "follow", "follow-only", "interval"].includes(key.toLowerCase())) {
      throw new Error(`Attribute ${key} tidak diizinkan untuk pembacaan sekali jalan`);
    }
  }
  return withClient(
    async (client) => {
      const { rows, truncated } = await client.commandReply(command, options);
      const limit = options.limit ?? config.maxRows;
      return { observed_at: new Date().toISOString(), command, count: rows.length, limit, effective_limit: Math.min(limit, config.maxRows), truncated, rows };
    },
    config,
  );
}

export async function runWriteCommand(
  command: string,
  attributes: Record<string, string | number | boolean>,
  expectedEvidence?: string,
): Promise<unknown> {
  const config = loadConfig();
  if (!config.writeEnabled) {
    throw new Error(
      "Operasi tulis dinonaktifkan. Set MIKROTIK_WRITE_ENABLED=true lalu restart MCP server.",
    );
  }
  validateWriteOperation(command, attributes);
  const {fingerprint,warnings} = await preflightForWrite(command, attributes, config);
  if(expectedEvidence !== undefined && expectedEvidence !== fingerprint) throw new Error("Audit evidence changed since preview; prepare and approve again");
  const { rows, done } = await withClient(client => client.commandReply(command, { attributes, limit: 20 }), config);
  return { command, status: "done", rows, warnings, verification: await verifyAppliedChange(command, attributes, config, done.ret) };
}

export function validateWriteOperation(
  command: string,
  attributes: Record<string, string | number | boolean>,
): void {
  validateWriteCommand(command);
  validateOptions({ attributes });
}

function validateReadCommand(command: string, config: RouterOsConfig): void {
  validateCommandPath(command);
  if (!command.endsWith("/print") && !command.endsWith("/getall")) {
    throw new Error("Query baca hanya mengizinkan command /print atau /getall");
  }
  const lower = command.toLowerCase();
  const sensitive = SENSITIVE_READ_PATHS.some(
    (path) => lower === path || lower.startsWith(`${path}/`),
  );
  if (sensitive && !config.sensitiveReadEnabled) {
    throw new Error(
      "Path ini dapat membocorkan credential atau private key. Set MIKROTIK_SENSITIVE_READ_ENABLED=true jika benar-benar diperlukan.",
    );
  }
}

function validateWriteCommand(command: string): void {
  validateCommandPath(command);
  const action = command.slice(command.lastIndexOf("/") + 1).toLowerCase();
  if (!WRITE_ACTIONS.has(action)) {
    throw new Error(
      `Aksi /${action} tidak diizinkan. Gunakan add, set, remove, enable, disable, move, atau reset-counters.`,
    );
  }
}

function validateCommandPath(command: string): void {
  if (!/^\/[a-zA-Z0-9._/-]+$/.test(command) || command.includes("..") || command.includes("//")) {
    throw new Error("Command RouterOS tidak valid");
  }
}

function validateOptions(options: CommandOptions): void {
  for (const key of Object.keys(options.attributes ?? {})) {
    if (!/^[a-zA-Z0-9._-]+$/.test(key)) {
      throw new Error(`Nama attribute tidak valid: ${key}`);
    }
  }
  for (const query of options.queries ?? []) {
    if (!/^\?[^\0\r\n]{1,512}$/.test(query)) {
      throw new Error(`Query word tidak valid: ${query}`);
    }
  }
  for (const property of options.proplist ?? []) {
    if (!/^[a-zA-Z0-9._-]+$/.test(property)) {
      throw new Error(`Nama property tidak valid: ${property}`);
    }
  }
}

export async function withClient<T>(
  operation: (client: RouterOsClient) => Promise<T>,
  config: RouterOsConfig = loadConfig(),
): Promise<T> {
  const client = new RouterOsClient(config);
  try {
    await client.connect();
    return await operation(client);
  } finally {
    client.close();
  }
}
