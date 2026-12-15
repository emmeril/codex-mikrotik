#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMikrotikMcpServer } from "./mcp-server.js";

async function main(): Promise<void> {
  if(process.argv.includes("--version")){console.log("codex-mikrotik 0.3.0 api-first");return;}
  const server = createMikrotikMcpServer();
  await server.connect(new StdioServerTransport());
  console.error("codex-mikrotik 0.3.0 api-first MCP server ready");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
