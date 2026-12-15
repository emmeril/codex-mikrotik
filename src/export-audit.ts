import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { loadConfig, type RouterOsConfig } from "./config.js";
import { RouterOsClient } from "./client.js";
import { AUDIT_DOMAINS, auditDomain, verifyAudit, validateConfigChange } from "./audit.js";
import { MAX_EXPORT_BYTES, parseRsc, exportInventory, exportEdges, type ParsedRsc } from "./rsc.js";

const ttl=10*60_000;
const contexts=new Map<string,Context>();
type Identity={name:string;version:string;board:string};
type Context={id:string;created:number;target:string|null;router:Identity|null;source:"ssh"|"local_file";parsed:ParsedRsc};
const knownMenus=Object.values(AUDIT_DOMAINS).flat().map(s=>s.menu);
export function reviewExportAutomation(parsed:ParsedRsc,menu:string,env=process.env){
  const fingerprint=parsed.automation_review_fingerprint;
  return fingerprint===null || (fingerprint===env.MIKROTIK_EXPORT_REVIEWED_AUTOMATION_SHA256 && (env.MIKROTIK_EXPORT_REVIEWED_AUTOMATION_MENUS??"").split(",").map(s=>s.trim()).includes(menu));
}
const target=(c:RouterOsConfig)=>createHash("sha256").update(JSON.stringify([c.host,c.port,c.username,c.tls])).digest("hex");
function pathEnv(name:string){
  const value=process.env[name];
  if(!value||!isAbsolute(value)||/[\s\x00-\x1f]/.test(value))throw new Error(name+" must be a locally configured absolute path without whitespace");
  return value;
}
export function sshArguments(config:RouterOsConfig,command:"identity"|"export",major:number){
  if(!/^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,252}$/.test(config.host))throw new Error("Unsupported SSH host; use a literal address or DNS name");
  const user=process.env.MIKROTIK_EXPORT_SSH_USER;
  if(!user||!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(user))throw new Error("Configure MIKROTIK_EXPORT_SSH_USER locally");
  const port=Number(process.env.MIKROTIK_EXPORT_SSH_PORT??"22");
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error("Invalid export SSH port");
  if(major!==6&&major!==7)throw new Error("Unsupported RouterOS version");
  const remote=command==="identity"?":put [/system identity get name]":major===6?"/export terse hide-sensitive":"/export terse";
  return ["-F","/dev/null","-T","-o","BatchMode=yes","-o","StrictHostKeyChecking=yes","-o","GlobalKnownHostsFile=/dev/null","-o","UserKnownHostsFile="+pathEnv("MIKROTIK_EXPORT_SSH_KNOWN_HOSTS"),"-o","IdentitiesOnly=yes","-o","IdentityAgent=none","-o","ForwardAgent=no","-o","ClearAllForwardings=yes","-o","ConnectTimeout=8","-i",pathEnv("MIKROTIK_EXPORT_SSH_KEY"),"-p",String(port),"-l",user,"--",config.host,remote];
}
async function ssh(config:RouterOsConfig,command:"identity"|"export",major:number){
  const args=sshArguments(config,command,major);
  return new Promise<string>((resolve,reject)=>{
    const child=spawn("/usr/bin/ssh",args,{shell:false,stdio:["ignore","pipe","pipe"],env:{PATH:"/usr/bin:/bin",LANG:"C",HOME:"/nonexistent"}});
    const chunks:Buffer[]=[];let size=0;let reason:string|undefined;let stderrBytes=0;
    const stop=(message:string)=>{reason=message;child.kill("SIGKILL");};
    const timer=setTimeout(()=>stop("SSH export deadline exceeded"),45_000);
    child.stdout.on("data",(chunk:Buffer)=>{size+=chunk.length;if(size>(command==="identity"?4096:MAX_EXPORT_BYTES))stop("SSH output exceeded budget");else if(!reason)chunks.push(chunk);});
    child.stderr.on("data",(chunk:Buffer)=>{stderrBytes+=chunk.length;if(stderrBytes>16384)stop("SSH diagnostic output exceeded budget");});
    child.once("error",()=>{clearTimeout(timer);reject(new Error("Cannot start local SSH client"));});
    child.once("close",code=>{clearTimeout(timer);if(reason||code!==0||stderrBytes>0)reject(new Error(reason??"SSH failed or returned diagnostics; check local host key, user and permissions"));else resolve(Buffer.concat(chunks).toString("utf8"));});
  });
}
async function identity(config:RouterOsConfig):Promise<Identity>{
  const client=new RouterOsClient({...config,connectTimeoutMs:Math.min(config.connectTimeoutMs,8000),commandTimeoutMs:Math.min(config.commandTimeoutMs,8000)});
  try{
    await client.connect();
    const [a]=await client.command("/system/identity/print",{proplist:["name"],limit:1});
    const [b]=await client.command("/system/resource/print",{proplist:["version","board-name"],limit:1});
    if(!a?.name||!b?.version||!b["board-name"]||!/^[67]\./.test(b.version))throw new Error("Router identity/version not verified");
    return {name:a.name,version:b.version,board:b["board-name"]};
  }finally{client.close();}
}
const same=(a:Identity,b:Identity)=>a.name===b.name&&a.version===b.version&&a.board===b.board;
const versionCore=(v:string)=>v.match(/^[67]\.[0-9]+(?:\.[0-9]+)?[a-z0-9]*/i)?.[0];
let collecting=false;
export async function captureExport(config=loadConfig()){
  if(process.env.MIKROTIK_EXPORT_ENABLED!=="true")throw new Error("Export disabled; configure local SSH export settings first");
  if(collecting)throw new Error("Another export is running; retry after completion");
  collecting=true;
  try{
    const before=await identity(config),major=Number(before.version[0]);
    if((await ssh(config,"identity",major)).trim()!==before.name)throw new Error("SSH identity differs from API router");
    const parsed=parseRsc(await ssh(config,"export",major));
    const after=await identity(config);
    if(!same(before,after)||!parsed.version||versionCore(parsed.version)!==versionCore(before.version))throw new Error("Router identity/version changed or export header is unverified");
    return {parsed,router:after};
  }finally{collecting=false;}
}
function save(parsed:ParsedRsc,source:Context["source"],config?:RouterOsConfig,router?:Identity){
  for(const [k,c] of contexts)if(Date.now()-c.created>ttl)contexts.delete(k);
  while(contexts.size>=4)contexts.delete(contexts.keys().next().value!);
  const c:Context={id:randomUUID(),created:Date.now(),target:config?target(config):null,router:router??null,source,parsed};
  contexts.set(c.id,c);return c;
}
function get(id:string){
  const c=contexts.get(id);
  if(!c||Date.now()-c.created>ttl)throw new Error("Export context missing or expired; refresh export");
  if(c.target!==null&&c.target!==target(loadConfig()))throw new Error("Export context belongs to another configured router");
  return c;
}
function summary(c:Context){
  const inventory=exportInventory(c.parsed,knownMenus);
  return {export_id:c.id,source:c.source,router:c.router,observed_at:new Date(c.created).toISOString(),status:c.parsed.status,version:c.parsed.version,
    statement_count:c.parsed.entries.length,issue_count:c.parsed.issue_count,issues:c.parsed.issues,export_errors:c.parsed.export_errors,
    inventory,menus_outside_api_catalog:inventory.filter(m=>!m.in_api_catalog).map(m=>m.menu),automation_statements:c.parsed.entries.filter(e=>e.hooks.length).length,automation_review_fingerprint:c.source==="ssh"?c.parsed.automation_review_fingerprint:null,
    note:"Export is static and bounded. Local file is unbound and never authorizes writes. No raw export is returned."};
}
export async function refreshExport(){
  const config=loadConfig(),{parsed,router}=await captureExport(config);
  return summary(save(parsed,"ssh",config,router));
}
export async function parseLocalExport(){
  const path=pathEnv("MIKROTIK_EXPORT_LOCAL_RSC");
  const fd=await open(path,"r");
  try{
    const stat=await fd.stat();if(!stat.isFile()||stat.size>MAX_EXPORT_BYTES)throw new Error("Local RSC is not a bounded regular file");
    const data=Buffer.alloc(MAX_EXPORT_BYTES+1);let offset=0;
    while(offset<data.length){const r=await fd.read(data,offset,data.length-offset,null);if(!r.bytesRead)break;offset+=r.bytesRead;}
    if(offset>MAX_EXPORT_BYTES)throw new Error("Local RSC grew beyond byte budget");
    return summary(save(parseRsc(data.subarray(0,offset).toString("utf8")),"local_file"));
  }finally{await fd.close();}
}
export function configContext(id:string){return summary(get(id));}
export function configSearch(id:string,menu:string,offset=0,limit=25){
  const c=get(id);
  if(!/^\/[a-zA-Z0-9/-]*$/.test(menu)||menu.includes("//"))throw new Error("Use an exact menu or menu prefix, e.g. /queue");
  const rows=c.parsed.entries.filter(e=>menu==="/"||e.menu===menu||e.menu.startsWith(menu+"/"));
  const page=rows.slice(offset,offset+Math.min(limit,50));
  // Page the structural evidence; do not return raw statement fingerprints or text.
  return {export_id:id,menu,total_projected:rows.length,offset,next_offset:offset+page.length<rows.length?offset+page.length:null,
    rows:page.map(({fingerprint:_,...e})=>e),references:exportEdges({...c.parsed,entries:page}),note:c.parsed.note};
}
export function exportDiff(before:string,after:string){
  const a=get(before),b=get(after);
  if(a.source!=="ssh"||b.source!=="ssh"||!a.router||!b.router||a.target!==b.target||!same(a.router,b.router))throw new Error("Diff requires two live exports of the same verified router/version");
  const menus=[...new Set([...a.parsed.entries,...b.parsed.entries].map(e=>e.menu))];
  const changed=menus.flatMap(menu=>{
    const x=a.parsed.entries.filter(e=>e.menu===menu),y=b.parsed.entries.filter(e=>e.menu===menu);
    return JSON.stringify(x.map(e=>e.fingerprint))===JSON.stringify(y.map(e=>e.fingerprint))?[]:[{menu,before_count:x.length,after_count:y.length}];
  });
  return {before,after,changed,partial:a.parsed.status!=="PARSED"||b.parsed.status!=="PARSED",note:"Statement order and content changes detected, including withheld fields. No raw values exposed; absence of a change is not runtime equality."};
}
const hybridBindings=new Map<string,string>();
export async function hybridAudit(exportId:string,domain:string,auditId?:string,rowLimit=128){
  const c=get(exportId);
  if(c.source!=="ssh"||!c.router)throw new Error("Hybrid live audit requires a fresh SSH export; offline RSC is not router evidence");
  if(auditId&&hybridBindings.get(auditId)!==exportId)throw new Error("Audit ID not bound to this export; start a new hybrid audit");
  const result=await auditDomain(domain,auditId,undefined,undefined,rowLimit);
  if(result.router.name!==c.router.name||result.router.version!==c.router.version||result.router.board!==c.router.board)throw new Error("Live API router differs from export identity/version");
  while(hybridBindings.size>=16)hybridBindings.delete(hybridBindings.keys().next().value!);
  hybridBindings.set(result.audit_id,exportId);
  return {...result,export:summary(c),note:"Hybrid evidence is non-atomic. Investigate export menus outside the API catalog with safe targeted reads; verify runtime and omissions separately."};
}
export function hybridVerify(exportId:string,auditId:string){
  const c=get(exportId);
  if(hybridBindings.get(auditId)!==exportId)throw new Error("Audit ID not bound to export");
  const api=verifyAudit(auditId);
  return {export:summary(c),api,full_system_verified:false,export_edges_count:exportEdges(c.parsed).length,note:"Coverage is evidence only; additional targeted reads, script review and runtime probes remain necessary."};
}
export async function validateHybridChange(command:string,attributes:Record<string,string|number|boolean>,config=loadConfig()){
  let snapshot:Awaited<ReturnType<typeof captureExport>>;
  try{snapshot=await captureExport(config);}catch(error){return {allowed:false,reasons:[error instanceof Error?error.message:"Export unavailable"],export_status:"BLOCKED"};}
  if(snapshot.parsed.status!=="PARSED")return {allowed:false,reasons:["Static export has missing or unsupported statements; review gaps before change"],export_status:"PARTIAL"};
  const menu=command.slice(0,command.lastIndexOf("/"));
  if(!reviewExportAutomation(snapshot.parsed,menu))return {allowed:false,reasons:["Export automation requires local administrator review for the exact menu; existing API review alone does not cover uncatalogued hooks"],export_status:"PARSED",automation_review_fingerprint:snapshot.parsed.automation_review_fingerprint};
  const api=await validateConfigChange(command,attributes,config);
  if(!api.allowed||!("fingerprint" in api)||!api.fingerprint)return {...api,export_status:"PARSED"};
  if(!("router" in api)||!api.router||api.router.name!==snapshot.router.name||api.router.version!==snapshot.router.version||api.router.board!==snapshot.router.board)return {allowed:false,reasons:["Export and API identity differ"],export_status:"BLOCKED"};
  const fingerprint=createHash("sha256").update(JSON.stringify([snapshot.parsed.fingerprint,api.fingerprint])).digest("hex");
  return {...api,fingerprint,export_status:"PARSED",export_menus:exportInventory(snapshot.parsed,knownMenus).length,
    note:"Fresh export and API preflight; administrator approval still required. Non-atomic; no proof of complete script semantics or runtime health."};
}
export async function requireHybridForWrite(command:string,attributes:Record<string,string|number|boolean>,config=loadConfig()){
  const result=await validateHybridChange(command,attributes,config);
  if(!result.allowed||!("fingerprint" in result)||!result.fingerprint)throw new Error("Hybrid audit blocked change: "+result.reasons.join("; "));
  return result.fingerprint;
}
