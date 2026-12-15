import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import { isIPv4 } from "node:net";
import { isAbsolute } from "node:path";
import { booleanValue, loadConfig, type RouterOsConfig } from "./config.js";
import { RouterOsClient, type CommandOptions, type RouterOsRecord } from "./client.js";
import { AUDIT_DOMAINS, auditDomain, verifyAudit, validateConfigChange } from "./audit.js";
import { MAX_EXPORT_BYTES, parseRsc, exportInventory, exportEdges, type ParsedRsc } from "./rsc.js";

const ttl=10*60_000;
const contexts=new Map<string,Context>();
type Identity={name:string;version:string;board:string};
type Context={id:string;created:number;target:string|null;router:Identity|null;source:"api"|"local_file";parsed:ParsedRsc};
const knownMenus=Object.values(AUDIT_DOMAINS).flat().map(s=>s.menu);
export function exportAutomationWarnings(parsed:ParsedRsc,menu:string){
  const warnings:string[]=[];
  if(parsed.entries.some(entry=>entry.hooks.some(hook=>hook.analysis.possible_writes.some(write=>write.menu===menu))))warnings.push("Export automation may modify the target menu: "+menu+". Inspect the actual trigger and object.");
  if(parsed.automation_review_fingerprint!==null)warnings.push("Export contains automation; structural hints cannot establish its complete behavior. No manual fingerprint approval is required.");
  return warnings;
}
const target=(c:RouterOsConfig)=>createHash("sha256").update(JSON.stringify([c.host,c.port,c.username,c.tls])).digest("hex");
function pathEnv(name:string){
  const value=process.env[name];
  if(!value||!isAbsolute(value)||/[\s\x00-\x1f]/.test(value))throw new Error(name+" must be a locally configured absolute path without whitespace");
  return value;
}
type ExportCommand = (command:string,options:CommandOptions)=>Promise<RouterOsRecord[]>;
type DownloadExport = (filename:string, size:number)=>Promise<Buffer>;
const validName=/^codex-audit-[0-9a-f]{32}$/;
const bounded={limit:2,maxReplyBytes:MAX_EXPORT_BYTES+65536,totalTimeoutMs:15000};
const exportEncoding = "latin1" as const;
class ExportReadError extends Error {}

function decodeExport(data: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    throw new ExportReadError("Export contains invalid UTF-8");
  }
}

function legacyFtpDownload(config: RouterOsConfig, port: number, filename: string, size: number): Promise<Buffer> {
  const { host, username, password } = config;
  if (!isIPv4(host) || !/^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host)) {
    throw new ExportReadError("Legacy FTP export requires a private IPv4 router address on a trusted management network");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ExportReadError("MIKROTIK_EXPORT_LEGACY_FTP_PORT must be a valid TCP port");
  if (!validName.test(filename.slice(0, -4)) || !filename.endsWith(".rsc") || /[:\x00-\x1f\x7f]/.test(username) || /[\x00-\x1f\x7f]/.test(password)) {
    throw new ExportReadError("Legacy FTP export filename or credentials cannot be used safely");
  }

  return new Promise((resolve, reject) => {
    const processHandle = execFile("curl", [
      "--disable", "--config", "-", "--silent", "--proto", "=ftp", "--noproxy", "*",
      "--ftp-skip-pasv-ip", "--connect-timeout", "8", "--max-time", "20", "--max-filesize", String(size),
      "--url", `ftp://${host}:${port}/${filename}`,
    ], { encoding: "buffer", maxBuffer: size, timeout: 25_000, env: { PATH: process.env.PATH ?? "/usr/bin:/bin" } }, (error, stdout) => {
      if (error) {
        const reason = error.code === 67 ? "authentication rejected" : error.code === "ENOENT" ? "curl unavailable" : "transfer failed";
        reject(new ExportReadError(`Legacy FTP export ${reason}`));
      } else {
        resolve(stdout);
      }
    });
    // Pass authentication through stdin so it does not appear in arguments or the child environment.
    processHandle.stdin?.on("error", () => {});
    processHandle.stdin?.end(`user = ${JSON.stringify(`${username}:${password}`)}\n`);
  });
}

async function findFile(run:ExportCommand,name:string){
  const rows=await run("/file/print",{...bounded,queries:["?name="+name],proplist:[".id","name","size"]});
  if(rows.length>1||rows.some(r=>r.name!==name))throw new ExportReadError("Temporary export file name is ambiguous");
  return rows[0];
}
export async function readTemporaryExport(run:ExportCommand,version:string,base:string,cleanupRun:ExportCommand=run,downloadLegacy?:DownloadExport){
  if(!validName.test(base)||!/^[67]\./.test(version))throw new Error("Invalid internal export name or version");
  const name=base+".rsc";
  if(await findFile(run,name))throw new Error("Temporary export filename already exists");
  let text:string|undefined, failure:string|undefined;
  try{
    const attributes:Record<string,string>={file:base,terse:"",...(version.startsWith("6.")?{"hide-sensitive":""}:{})};
    await run("/export",{attributes,limit:1,maxReplyBytes:65536,totalTimeoutMs:60000});
    const file=await findFile(run,name);
    if(!file)throw new ExportReadError("Export did not create the expected file");
    const size=Number(file.size);
    if(!Number.isSafeInteger(size)||size<=0||size>MAX_EXPORT_BYTES)throw new ExportReadError("Export size missing or outside byte budget");
    const deadline=Date.now()+120000;
    const minor7 = Number(version.match(/^7\.(\d+)/)?.[1]);
    let data: Buffer;
    if(minor7>=13){
      let offset=0;
      data = Buffer.alloc(size);
      while(offset<size){
        if(Date.now()>=deadline)throw new ExportReadError("Export read deadline exceeded");
        const chunkSize = Math.min(32768, size - offset);
        const rows=await run("/file/read",{...bounded,attributes:{file:name,offset,"chunk-size":chunkSize},maxReplyBytes:131072,replyEncoding:exportEncoding});
        const chunk=rows.length===1?rows[0]?.data:undefined;
        if(!chunk || chunk.length > chunkSize)throw new ExportReadError("Missing or unexpected export chunk size");
        // Keep bytes intact when a chunk ends inside a UTF-8 character.
        offset += data.write(chunk, offset, chunkSize, exportEncoding);
      }
    }else{
      const rows=await run("/file/print",{...bounded,queries:["?name="+name],proplist:[".id","name","contents"],replyEncoding:exportEncoding});
      if (rows.length > 1 || rows.some(row => row.name !== name)) throw new ExportReadError("Temporary export file name is ambiguous");
      const contents = rows[0]?.contents;
      if (contents?.length === size) data = Buffer.from(contents, exportEncoding);
      else if (downloadLegacy) data = await downloadLegacy(name, size);
      else throw new ExportReadError("Legacy API inline contents unavailable or truncated; full export not supported for this file size");
      if (data.length !== size) throw new ExportReadError("Legacy export byte size does not match native API metadata");
    }
    const after=await findFile(run,name);
    if(!after||Number(after.size)!==size||after[".id"]!==file[".id"])throw new ExportReadError("Temporary export file changed or incomplete");
    text = decodeExport(data);
  }catch(error){
    failure=error instanceof ExportReadError?error.message:"API export/read failed; verify RouterOS version, policy and connectivity";
  }finally{
    try{
      const file=await findFile(cleanupRun,name);
      if(file){
        // Use the actual opaque selector from the exact-name query, never synthesize a numeric ID.
        const id=file[".id"];
        if(id && !/[\x00-\x1f\x7f,]/.test(id) && id.length<=512){
          try{await cleanupRun("/file/remove",{...bounded,attributes:{".id":id}});}catch{}
        }
        if(await findFile(cleanupRun,name)){
          try{await cleanupRun("/file/remove",{...bounded,attributes:{numbers:name}});}catch{}
        }
        if(await findFile(cleanupRun,name))throw new Error("Export file still exists");
      }
    }catch{throw new Error("Temporary export cleanup unverified; administrator inspect exact file "+name+" and remove only if it belongs to this audit");}
  }
  if(failure||text===undefined)throw new Error(failure??"API export missing");
  return text;
}
function apiRunner(config:RouterOsConfig):ExportCommand{
  return async(command,options)=>{
    const client=new RouterOsClient({...config,connectTimeoutMs:Math.min(config.connectTimeoutMs,8000),commandTimeoutMs:command==="/export"?60000:15000});
    try{await client.connect();const reply=await client.commandReply(command,options);
      if(reply.truncated)throw new ExportReadError("API export reply truncated");
      if(command==="/file/read"&&reply.rows.length===0&&typeof reply.done.data==="string")return [reply.done];
      return reply.rows;
    }finally{client.close();}
  };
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
  if(!booleanValue("MIKROTIK_EXPORT_ENABLED",false)||!booleanValue("MIKROTIK_EXPORT_API_TEMP_FILES",false))throw new Error("Optional file export disabled; continue directly with native API audit. No export needed for writes.");
  if(collecting)throw new Error("Another export is running; retry after completion");
  collecting=true;
  try{
    const before=await identity(config);
    const run=apiRunner(config);
    const ftpPort = process.env.MIKROTIK_EXPORT_LEGACY_FTP_PORT?.trim();
    const downloadLegacy: DownloadExport | undefined = ftpPort ? (filename, size) => legacyFtpDownload(config, Number(ftpPort), filename, size) : undefined;
    const parsed=parseRsc(await readTemporaryExport(run,before.version,"codex-audit-"+randomUUID().replaceAll("-",""),run,downloadLegacy));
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
    inventory,menus_outside_api_catalog:inventory.filter(m=>!m.in_api_catalog).map(m=>m.menu),automation_statements:c.parsed.entries.filter(e=>e.hooks.length).length,automation_review_fingerprint:c.source==="api"?c.parsed.automation_review_fingerprint:null,
    note:"Export is static and bounded. Local file is unbound and never authorizes writes. No raw export is returned."};
}
export async function refreshExport(){
  const config=loadConfig(),{parsed,router}=await captureExport(config);
  return summary(save(parsed,"api",config,router));
}
export async function parseLocalExport(){
  const path=pathEnv("MIKROTIK_EXPORT_LOCAL_RSC");
  const fd=await open(path,"r");
  try{
    const stat=await fd.stat();if(!stat.isFile()||stat.size>MAX_EXPORT_BYTES)throw new Error("Local RSC is not a bounded regular file");
    const data=Buffer.alloc(MAX_EXPORT_BYTES+1);let offset=0;
    while(offset<data.length){const r=await fd.read(data,offset,data.length-offset,null);if(!r.bytesRead)break;offset+=r.bytesRead;}
    if(offset>MAX_EXPORT_BYTES)throw new Error("Local RSC grew beyond byte budget");
    return summary(save(parseRsc(decodeExport(data.subarray(0,offset))),"local_file"));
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
  if(a.source!=="api"||b.source!=="api"||!a.router||!b.router||a.target!==b.target||!same(a.router,b.router))throw new Error("Diff requires two live exports of the same verified router/version");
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
  if(c.source!=="api"||!c.router)throw new Error("Hybrid live audit requires a fresh API export; offline RSC is not router evidence");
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
  // A write needs fresh target evidence, not a second full file export for every rule.
  const api=await validateConfigChange(command,attributes,config);
  if(!api.allowed||!("fingerprint" in api)||!api.fingerprint)return {...api,export_status:"NOT_REQUIRED"};
  const menu=command.slice(0,command.lastIndexOf("/"));
  const cached=[...contexts.values()].reverse().find(c=>c.source==="api"&&c.target===target(config)&&Date.now()-c.created<=ttl);
  const matches=!!cached?.router&&"router" in api&&!!api.router&&cached.router.name===api.router.name&&cached.router.version===api.router.version&&cached.router.board===api.router.board;
  const exportStatus=matches&&cached?cached.parsed.status:"UNAVAILABLE";
  const warnings=[...api.warnings,...(matches&&cached?exportAutomationWarnings(cached.parsed,menu):[])];
  if(exportStatus!=="PARSED")warnings.push("API-only target validation; optional export is not required. Report any material evidence gaps.");
  else warnings.push("Export context is from the current session; fresh API evidence takes precedence.");
  return {...api,warnings,export_status:exportStatus,
    note:"Live API preflight; export is supplementary context, not a global write prerequisite. Explicit user scope, target validation and read-back remain required. Non-atomic."};
}
export async function preflightForWrite(command:string,attributes:Record<string,string|number|boolean>,config=loadConfig()){
  const result=await validateHybridChange(command,attributes,config);
  if(!result.allowed||!("fingerprint" in result)||!result.fingerprint)throw new Error("Hybrid audit blocked change: "+result.reasons.join("; "));
  return {fingerprint:result.fingerprint,warnings:"warnings" in result?result.warnings??[]:[]};
}
export async function requireHybridForWrite(command:string,attributes:Record<string,string|number|boolean>,config=loadConfig()){
  return (await preflightForWrite(command,attributes,config)).fingerprint;
}
