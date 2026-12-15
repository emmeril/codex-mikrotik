import assert from "node:assert/strict";
import test from "node:test";
import { analyzeSource, scanAutomation, auditDomain, verifyAudit, snapshotTopology, diffSnapshots, validateConfigChange, knowledge, verifyAppliedChange, readAutomationSource, automationSourceView } from "../src/audit.js";
import type { RouterOsConfig } from "../src/config.js";
import type { RouterOsRecord } from "../src/client.js";

const config:RouterOsConfig={host:"fixture",port:8728,username:"test",password:"never-output",tls:false,tlsRejectUnauthorized:true,connectTimeoutMs:500,commandTimeoutMs:500,maxRows:64,writeEnabled:true,sensitiveReadEnabled:false};
const identityRows:Record<string,RouterOsRecord[]>={"/system/identity":[{name:"fixture"}],"/system/resource":[{version:"7.25",uptime:"1d","board-name":"fixture"}]};
const read=(data:Record<string,RouterOsRecord[]>={})=>async(menu:string,fields:string[]) => (data[menu]??identityRows[menu]??[]).map(r=>Object.fromEntries(Object.entries(r).filter(([k])=>fields.includes(k))));
test("source hints detect queue and nested script without leaking literal or secret",()=>{
  const result=analyzeSource('/queue simple set *1 max-limit=5M/5M; /system script run child; :local password "secret-literal"',['child']);
  assert.deepEqual(result.possible_writes,[{menu:"/queue/simple",action:"set"}]);
  assert.deepEqual(result.possible_script_references,["child"]);
  assert.equal(result.semantic_status,"PARTIAL");
  assert.ok(!JSON.stringify(result).includes("secret-literal"));
});
test("automation source disabled, incomplete or nonempty is never silently verified",async()=>{
  const fixture=read({"/system/scheduler":[{name:"queue-job",disabled:"false","on-event":"/queue/simple/set *1 password=private-token"}]});
  const blocked=await scanAutomation(fixture,64,7,false);
  assert.equal(blocked.source_inventory_complete,false);
  assert.equal(blocked.unresolved,true);
  const observed=await scanAutomation(fixture,64,7,true);
  assert.equal(observed.source_inventory_complete,true);
  assert.equal(observed.unresolved,true);
  assert.ok(observed.possible_write_menus.includes("/queue/simple"));
  assert.ok(!JSON.stringify(observed).includes("private-token"));
  const capped=await scanAutomation(fixture,1,7,true);
  assert.equal(capped.source_inventory_complete,false);
});
test("server-generated snapshot tracks actual coverage and diff",async()=>{
  const first=await auditDomain("interfaces",undefined,config,read());
  const second=await auditDomain("switching",first.audit_id,config,read({"/interface/bridge/port":[{interface:"ether2",bridge:"bridge"}]}));
  assert.equal(second.audit_id,first.audit_id);
  assert.equal(verifyAudit(first.audit_id,config).full_system_verified,false);
  assert.ok(snapshotTopology(first.audit_id,config).edges.some(e=>e.from==="ether2"&&e.to==="bridge"));
  const third=await auditDomain("switching",undefined,config,read());
  assert.ok(diffSnapshots(first.audit_id,third.audit_id,config).changes.some(e=>e.menu==="/interface/bridge/port"));
  assert.throws(()=>verifyAudit(first.audit_id,{...config,host:"other"}),/expired|changed/);
});

test("audit marks an ID-only response partial when requested properties are missing", async () => {
  const audit = await auditDomain("firewall", undefined, config, read({"/ip/firewall/mangle": [{".id":"*1"}]}));
  const firewall = audit.coverage.find(domain => domain.domain === "firewall");
  assert.equal(firewall?.menus.find(menu => menu.menu === "/ip/firewall/mangle")?.status, "PARTIAL");
});
test("write preflight denies unknown, dynamic, missing evidence",async()=>{
  assert.equal((await validateConfigChange("/system/scheduler/set",{},config,read())).allowed,false);
  const r=await validateConfigChange("/queue/simple/set",{".id":"*1",queue:"does-not-exist"},config,read({"/queue/simple":[{".id":"*1",dynamic:"true"}]}));
  assert.equal(r.allowed,false);
  assert.ok(r.reasons.some(x=>x.includes("Dynamic")));
  assert.ok(r.reasons.some(x=>x.includes("Queue type")));
  const blocked=await validateConfigChange("/queue/simple/set",{".id":"*1"},config,async(menu,fields)=>{if(menu==="/ip/firewall/filter")throw new Error("denied");return read()(menu,fields);});
  assert.ok("warnings" in blocked && blocked.warnings.some(x=>x.includes("/ip/firewall/filter")));
});
test("knowledge is an offline reference index",()=>{assert.ok(knowledge("scheduler").matches.length);assert.match(knowledge("scheduler").official_manual,/manual.mikrotik.com/);});

test("post-write verification distinguishes observed fields from unverified service",async()=>{
 const r=await verifyAppliedChange("/queue/simple/set",{".id":"*1","max-limit":"5M/5M"},config,undefined,read({"/queue/simple":[{".id":"*1","max-limit":"5M/5M"}]}));
 assert.equal(r.status,"OBSERVED_FIELDS");
 const partial=await verifyAppliedChange("/queue/simple/set",{".id":"*1","max-limit":"5M/5M"},config,undefined,read({"/queue/simple":[{".id":"*1","max-limit":"10M/10M"}]}));
 assert.equal(partial.status,"PARTIAL");
});

test("nonempty automation does not require manual fingerprints; possible target conflicts are warnings",async()=>{
  const data={"/queue/simple":[{".id":"*1",name:"client"}],"/system/scheduler":[{name:"job","on-event":"/queue simple set *1 max-limit=5M/5M"}]};
  const result=await validateConfigChange("/queue/simple/set",{".id":"*1","max-limit":"5M/5M"},config,read(data));
  assert.equal(result.allowed,true);
  assert.ok("warnings" in result && result.warnings.some(w=>w.includes("/queue/simple")));
});

test("DHCP enable uses verified target despite unrelated unavailable menu",async()=>{
 const data={"/ip/dhcp-client":[{".id":"*4",interface:"ether4",disabled:"true",script:"/ip route set *2 disabled=no"}]};
 const reader=async(menu:string,fields:string[])=>{
  if(menu==="/tool/traffic-monitor"||menu==="/routing/rule")throw new Error("unsupported");
  return read(data)(menu,fields);
 };
 const result=await validateConfigChange("/ip/dhcp-client/enable",{".id":"*4"},config,reader);
 assert.equal(result.allowed,true);
 assert.ok("warnings" in result && result.warnings.some(w=>w.includes("/routing/rule")));
 assert.ok("warnings" in result && result.warnings.some(w=>w.includes("inventory incomplete")));
 assert.equal((await validateConfigChange("/ip/dhcp-client/enable",{".id":"*9"},config,reader)).allowed,false);
});

test("targeted source reads actual hook without snapshot and preserves focus, not secrets",async()=>{
 const body=':if ($bound = true) do={ /ip firewall address-list add list="LOCAL-ALL" address=$"gateway-address" }\n:local password "private-secret"';
 const result=await readAutomationSource({menu:"/ip/dhcp-client",selector_field:".id",selector:"*4",focus:["LOCAL-ALL"]},config,async(menu,fields,query)=>{
  assert.equal(menu,"/ip/dhcp-client");assert.equal(query,"?.id=*4");assert.ok(fields.includes("script"));
  return [{".id":"*4",interface:"ether4",script:body}];
 });
 assert.match(JSON.stringify(result),/LOCAL-ALL/);
 assert.match(JSON.stringify(result),/firewall address-list add/);
 assert.ok(!JSON.stringify(result).includes("private-secret"));
 assert.ok(!JSON.stringify(automationSourceView(':local x "hidden-value"')).includes("hidden-value"));
 await assert.rejects(readAutomationSource({menu:"/ip/dhcp-client",selector_field:".id",selector:"*4",raw:true},config,async()=>[]),/Raw source/);
});
test("source access does not need global sensitive read when using redacted view",async()=>{
 const result=await readAutomationSource({menu:"/system/scheduler",selector_field:"name",selector:"job"},config,async()=>[{name:"job","on-event":"job2"}]);
 assert.ok("bodies" in result);assert.equal(result.bodies?.[0]?.status,"READ");
});

test("automation metadata can be discovered without a snapshot or generic sensitive read",async()=>{
 const result=await readAutomationSource({menu:"/system/script",selector_field:".id"},config,async(menu,fields,query)=>{
  assert.equal(query,"");assert.ok(!fields.includes("source"));return [{".id":"*1",name:"job"}];
 });
 assert.ok("entries" in result);assert.equal(result.entries?.[0]?.name,"job");
});
