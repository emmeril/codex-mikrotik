import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMikrotikMcpServer } from "../src/mcp-server.js";
import { READ_ONLY_TOOL_NAMES, AUDIT_MAINTENANCE_TOOL_NAMES } from "../src/network-engineer.js";

test("MCP clients discover diagnosis tools, instructions and offline runbooks without router credentials", async (context) => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createMikrotikMcpServer();
  const client = new Client({ name: "network-test", version: "1" });
  context.after(async () => { await client.close(); await server.close(); });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  assert.match(client.getInstructions() ?? "", /negotiated_rate/);
  assert.match(client.getInstructions() ?? "", /audit A-Z/);
  assert.match(client.getInstructions() ?? "", /\/system\/scheduler/);
  assert.match(client.getInstructions() ?? "", /audit parsial/);
  assert.match(client.getInstructions() ?? "", /Jangan membuka sensitive read otomatis/);
  const { tools } = await client.listTools();
  assert.ok(tools.some(t=>t.name==="mikrotik_execute"));
  assert.ok(!tools.some(t=>["mikrotik_prepare_change","mikrotik_commit_change"].includes(t.name)));
  for (const name of READ_ONLY_TOOL_NAMES) {
    const tool = tools.find((candidate) => candidate.name === name);
    assert.ok(tool, name);
    assert.equal(tool.annotations?.readOnlyHint, true);
  }
  const runbook = await client.callTool({ name: "mikrotik_guide", arguments: { topic: "routing" } });
  assert.ok(!runbook.isError);
  const content = runbook.content as Array<{ type: string; text: string }>;
  const guide = JSON.parse(content[0]!.text);
  assert.equal(guide.topic, "routing");
  assert.ok(guide.checks.length > 0);
  assert.ok(guide.sources.every((url: string) => url.startsWith("https://help.mikrotik.com/")));
  for (const topic of ["full_audit", "automation"]) {
    const result = await client.callTool({ name: "mikrotik_guide", arguments: { topic } });
    assert.ok(!result.isError, topic);
    const guide = JSON.parse((result.content as Array<{ type: string; text: string }>)[0]!.text);
    assert.equal(guide.topic, topic);
    assert.ok(guide.checks.length >= 6);
    const checks = guide.checks.join(" ");
    assert.match(checks, /automation|scheduler/);
    if (topic === "automation") {
      assert.match(checks, /on-event|inline/);
      assert.match(checks, /Netwatch|netwatch/);
      assert.match(checks, /Jangan bypass guard/);
      assert.match(checks, /run-count tidak membuktikan keberhasilan/);
    } else {
      assert.match(checks, /VERIFIED\/PARTIAL\/BLOCKED/);
    }
  }
  const resource = await client.readResource({ uri: "mikrotik://knowledge/network-engineering" });
  assert.match(String(resource.contents[0]?.text), /bukan internet sehat/);
  const offline = await client.callTool({ name: "mikrotik_knowledge", arguments: { query: "scheduler" } });
  assert.ok(!offline.isError);
  for(const name of AUDIT_MAINTENANCE_TOOL_NAMES){
    const tool=tools.find(t=>t.name===name);
    assert.ok(tool,name);
    assert.equal(tool.annotations?.readOnlyHint,false);
  }
  const invalid = await client.callTool({ name: "mikrotik_ping", arguments: { address: "192.0.2.1", count: 100 } });
  assert.equal(invalid.isError, true);
});
