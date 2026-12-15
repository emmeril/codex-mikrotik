import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMikrotikMcpServer } from "../src/mcp-server.js";
import { READ_ONLY_TOOL_NAMES, AUDIT_MAINTENANCE_TOOL_NAMES } from "../src/network-engineer.js";
import { encodeSentence, SentenceReader } from "../src/protocol.js";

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
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const documented = Array.from(readme.matchAll(/^\| `(mikrotik_[a-z_]+)` \|/gm), ([, name]) => name);
  assert.deepEqual(tools.map(tool => tool.name).sort(), documented.sort());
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

test("stdio export, hybrid audit and confirmed address creation work through native API", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-mikrotik-test-"));
  const localRsc = join(directory, "router.rsc");
  const initialExport = "# 2026-12-15 by RouterOS 7.25\n/ip dns set allow-remote-requests=no\n/system scheduler add name=job on-event=\"/queue simple set *1 max-limit=5M/5M\"\n";
  context.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(localRsc, initialExport);

  const failures: unknown[] = [];
  const address = "10.10.10.1/24";
  let added = false;
  let removedFiles = 0;
  let file: { name: string; contents: string } | undefined;
  const router = createServer(async socket => {
    const reader = new SentenceReader(socket);
    const send = (...words: string[]) => socket.write(encodeSentence(words));
    try {
      assert.deepEqual(await reader.readSentence(), ["/login", "=name=mock", "=password=mock"]);
      send("!done");
      while (true) {
        const sentence = await reader.readSentence().catch(() => null);
        if (!sentence) break;
        const [command, ...words] = sentence;
        let result: string[] = [];
        switch (command) {
          case "/system/identity/print": send("!re", "=name=fixture"); break;
          case "/system/resource/print": send("!re", "=version=7.25 (stable)", "=board-name=fixture"); break;
          case "/ip/route/getall":
            assert.ok(words.includes("?dst-address=0.0.0.0/0"));
            for (const id of ["*1", "*2", "*3"]) send("!re", `=.id=${id}`);
            break;
          case "/system/scheduler/print": send("!re","=.id=*9","=name=job","=on-event=/queue simple set *1 max-limit=5M/5M"); break;
          case "/ip/address/print":
            if (added) send("!re", "=.id=*2", `=address=${address}`, "=interface=ether3");
            break;
          case "/export": {
            assert.equal(file, undefined);
            const match = words.find(word => word.startsWith("=file="))?.match(/^=file=(codex-audit-[0-9a-f]{32})$/);
            assert.ok(match);
            assert.ok(words.includes("=terse="));
            const contents = initialExport + (added ? `/ip address add address=${address} interface=ether3\n` : "");
            file = { name: `${match[1]}.rsc`, contents };
            break;
          }
          case "/file/print":
            if (file && words.includes(`?name=${file.name}`)) send("!re", "=.id=opaque-file-id", `=name=${file.name}`, `=size=${Buffer.byteLength(file.contents)}`);
            break;
          case "/file/read":
            assert.ok(file && words.includes(`=file=${file.name}`) && words.includes("=offset=0"));
            result = [`=data=${file.contents}`];
            break;
          case "/file/remove":
            assert.ok(file && words.includes("=.id=opaque-file-id"));
            file = undefined;
            removedFiles++;
            break;
          case "/ip/address/add":
            assert.ok(!added && words.includes(`=address=${address}`) && words.includes("=interface=ether3"));
            added = true;
            result = ["=ret=*2"];
            break;
          default: assert.ok(command?.endsWith("/print"), command);
        }
        send("!done", ...result);
      }
    } catch (error) {
      failures.push(error);
      socket.destroy();
    }
  });
  await new Promise<void>(resolve => router.listen(0, "127.0.0.1", resolve));
  const endpoint = router.address();
  assert.ok(endpoint && typeof endpoint !== "string");
  const client = new Client({ name: "readme-stdio-test", version: "1" });
  context.after(async () => {
    await client.close();
    await new Promise<void>(resolve => router.close(() => resolve()));
    assert.deepEqual(failures, []);
  });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/server.ts"],
    env: {
      MIKROTIK_HOST: "127.0.0.1", MIKROTIK_PORT: String(endpoint.port), MIKROTIK_USERNAME: "mock", MIKROTIK_PASSWORD: "mock",
      MIKROTIK_MAX_ROWS: "2", MIKROTIK_WRITE_ENABLED: "true", MIKROTIK_EXPORT_LOCAL_RSC: localRsc,
      MIKROTIK_EXPORT_ENABLED:"true", MIKROTIK_EXPORT_API_TEMP_FILES:"true",
    },
  }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const [output] = result.content as Array<{ text: string }>;
    assert.equal(result.isError ?? false, false, output?.text);
    return JSON.parse(output!.text);
  };

  const query = await call("mikrotik_query", { command: "/ip/route/getall", queries: ["?dst-address=0.0.0.0/0"], proplist: [".id"], limit: 10 });
  assert.equal(query.count, 2);
  assert.equal(query.effective_limit, 2);
  assert.equal(query.truncated, true);
  const offline = await call("mikrotik_parse_rsc");
  assert.equal(offline.source, "local_file");
  const before = await call("mikrotik_export_config");
  assert.equal(before.status, "PARSED");
  assert.equal((await call("mikrotik_config_context", { export_id: before.export_id })).statement_count, 2);
  const search = await call("mikrotik_config_search", { export_id: before.export_id, menu: "/ip" });
  assert.equal(search.rows[0].fields["allow-remote-requests"], "no");
  const audit = await call("mikrotik_audit_hybrid", { export_id: before.export_id, domain: "addressing" });
  const verified = await call("mikrotik_audit_hybrid", { export_id: before.export_id, audit_id: audit.audit_id, mode: "verify" });
  assert.equal(verified.api.audit_id, audit.audit_id);
  for (const name of ["mikrotik_script_audit", "mikrotik_scheduler_audit"]) {
    const automation = await call(name, { audit_id: audit.audit_id });
    assert.equal(automation.evidence.source_inventory_complete, true);
  }
  const source=await call("mikrotik_automation_source",{menu:"/system/scheduler",selector:"*9",focus:["5M"]});
  assert.equal(source.bodies[0].status,"READ");
  assert.match(source.bodies[0].source,/queue simple set/);
  const coverage = await call("mikrotik_audit_verify", { audit_id: audit.audit_id });
  assert.equal(coverage.full_system_verified, false);

  const change = { command: "/ip/address/add", attributes: { address, interface: "ether3" } };
  const refused = await client.callTool({ name: "mikrotik_execute", arguments: { ...change, confirm: false } });
  assert.equal(refused.isError, true);
  assert.equal(added, false);
  assert.equal(removedFiles, 1);
  const written = await call("mikrotik_execute", { ...change, confirm: true });
  assert.equal(written.verification.status, "OBSERVED_FIELDS");
  assert.ok(written.warnings.some((w:string)=>w.includes("automation")));
  const addresses = await call("mikrotik_inspect", { target: "ip_addresses", limit: 1 });
  assert.equal(addresses.count, 1);
  assert.equal(addresses.truncated, false);

  const freshAudit = await call("mikrotik_full_audit", { domain: "addressing" });
  for (const name of ["mikrotik_topology", "mikrotik_dependency_map"]) {
    const result = await call(name, { audit_id: freshAudit.audit_id });
    assert.deepEqual(result.edges, [{ from: address, to: "ether3", kind: "assigned_to" }]);
  }
  const auditDiff = await call("mikrotik_config_diff", { before: audit.audit_id, after: freshAudit.audit_id });
  assert.deepEqual(auditDiff.changes.map((change: { menu: string }) => change.menu), ["/ip/address"]);
  const after = await call("mikrotik_refresh_context");
  const diff = await call("mikrotik_export_diff", { before: before.export_id, after: after.export_id });
  assert.deepEqual(diff.changed, [{ menu: "/ip/address", before_count: 0, after_count: 1 }]);
  assert.equal(removedFiles, 2);
  assert.equal(file, undefined);
});

test("RouterOS 6 API-first audits singleton identity and enables an exact DHCP client without export",async(context)=>{
  let enabled=false;
  const calls:string[]=[];
  const sockets=new Set<import("node:net").Socket>();
  const router=createServer(async socket=>{
    sockets.add(socket);socket.on("close",()=>sockets.delete(socket));
    const reader=new SentenceReader(socket);
    const send=(...words:string[])=>socket.write(encodeSentence(words));
    try{
      await reader.readSentence();send("!done");
      while(true){
        const sentence=await reader.readSentence().catch(()=>null);if(!sentence)break;
        const [command,...words]=sentence;calls.push(command??"");
        if(command==="/system/identity/print"||command==="/system/resource/print"){
          const fields = words.find(word => word.startsWith("=.proplist="))?.slice("=.proplist=".length).split(",");
          if(fields?.includes(".id") || (command==="/system/resource/print" && fields?.includes("cpu"))){socket.destroy();break;}
          if(command==="/system/identity/print")send("!re","=name=Monse-fixture");
          else send("!re","=version=6.49.24","=board-name=fixture");
        }
        else if(command==="/ip/dhcp-client/print")send("!re","=.id=*4","=interface=ether4","=disabled="+String(!enabled),"=script=/ip route set *2 disabled=no","=status="+(enabled?"bound":"stopped"));
        else if(command==="/ip/firewall/mangle/print"){
          const fields = words.find(word => word.startsWith("=.proplist="))?.slice("=.proplist=".length).split(",") ?? [];
          const exposesRule = !fields.includes("name") || fields.indexOf("name") > fields.indexOf("chain");
          send("!re", "=.id=*115", ...(exposesRule ? ["=chain=forward", "=action=mark-packet", "=dynamic=true"] : []));
          send("!re", "=.id=*112", ...(exposesRule ? ["=chain=forward", "=action=mark-packet", "=dynamic=false"] : []));
        }
        else if(command==="/ip/dhcp-client/enable"&&words.includes("=.id=*4"))enabled=true;
        else if(command==="/export"||command?.startsWith("/file/"))send("!trap","=message=file operations forbidden");
        send("!done");
      }
    }catch{socket.destroy();}
  });
  await new Promise<void>(resolve=>router.listen(0,"127.0.0.1",resolve));
  const endpoint=router.address();assert.ok(endpoint&&typeof endpoint!=="string");
  const client=new Client({name:"api-only-regression",version:"1"});
  context.after(async()=>{await client.close();for(const s of sockets)s.destroy();await new Promise<void>(resolve=>router.close(()=>resolve()));});
  await client.connect(new StdioClientTransport({command:process.execPath,args:["--import","tsx","src/server.ts"],env:{
    MIKROTIK_HOST:"127.0.0.1",MIKROTIK_PORT:String(endpoint.port),MIKROTIK_USERNAME:"mock",MIKROTIK_PASSWORD:"mock",
    MIKROTIK_WRITE_ENABLED:"true",MIKROTIK_EXPORT_ENABLED:"false",MIKROTIK_EXPORT_API_TEMP_FILES:"false",
  }}));
  assert.equal(client.getServerVersion()?.version,"0.3.1");
  const denied=await client.callTool({name:"mikrotik_export_config",arguments:{}});assert.equal(denied.isError,true);
  const audit=await client.callTool({name:"mikrotik_full_audit",arguments:{domain:"system"}});
  assert.equal(audit.isError??false,false,JSON.stringify(audit.content));
  const { evidence } = JSON.parse((audit.content as Array<{text:string}>)[0]!.text);
  assert.equal(evidence.find((entry: {menu:string}) => entry.menu === "/system/resource")?.status, "VERIFIED");
  const move = await client.callTool({name:"mikrotik_validate_config",arguments:{command:"/ip/firewall/mangle/move",attributes:{".id":"*115",destination:"*112"}}});
  assert.equal(move.isError??false,false,JSON.stringify(move.content));
  const preflight = JSON.parse((move.content as Array<{text:string}>)[0]!.text);
  assert.equal(preflight.allowed, false);
  assert.match(preflight.reasons.join(" "), /Dynamic or invalid target/);
  const result=await client.callTool({name:"mikrotik_execute",arguments:{command:"/ip/dhcp-client/enable",attributes:{".id":"*4"},confirm:true}});
  assert.equal(result.isError??false,false,JSON.stringify(result.content));
  assert.equal(enabled,true);
  assert.equal(JSON.parse((result.content as Array<{text:string}>)[0]!.text).verification.status,"OBSERVED_STATE");
  assert.ok(!calls.some(c=>c==="/export"||c.startsWith("/file/")));
});
