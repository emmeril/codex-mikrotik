import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMikrotikMcpServer } from "../src/mcp-server.js";

test("project skill links every guide and references discoverable MCP tools", async (context) => {
  const root = new URL("../.agents/skills/codex-mikrotik/", import.meta.url);
  const entry = await readFile(new URL("SKILL.md", root), "utf8");
  assert.match(entry, /^---\nname: codex-mikrotik\ndescription: .+\n---/);
  const guides = (await readdir(new URL("references/", root))).filter(name => name.endsWith(".md"));
  assert.ok(guides.length);
  const [local, remote] = InMemoryTransport.createLinkedPair();
  const server = createMikrotikMcpServer();
  const client = new Client({ name: "skill-test", version: "1" });
  context.after(async () => { await client.close(); await server.close(); });
  await server.connect(remote);
  await client.connect(local);
  const names = new Set((await client.listTools()).tools.map(tool => tool.name));
  for (const path of ["SKILL.md", ...guides.map(name => "references/" + name)]) {
    if (path !== "SKILL.md") assert.ok(entry.includes("(" + path + ")"), path);
    const url = new URL(path, root);
    const body = await readFile(url, "utf8");
    for (const [name] of body.matchAll(/\bmikrotik_[a-z_]+\b/g)) {
      assert.ok(names.has(name), path + " references unknown tool " + name);
    }
    for (const [, href] of body.matchAll(/\]\(([^)]+)\)/g)) {
      if (href!.startsWith("https://")) continue;
      assert.ok((await stat(new URL(href!, url))).isFile(), href);
    }
  }
});
