import { createHash, createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { analyzeSource } from "./audit.js";

export const MAX_EXPORT_BYTES = 4 * 1024 * 1024;
const MAX_STATEMENTS = 12000;
const fingerprintKey = randomBytes(32);
const digest = (value: unknown) => createHmac("sha256", fingerprintKey).update(JSON.stringify(value)).digest("hex");
const actions = new Set(["add","set","remove","enable","disable","move"]);
const pathToken = /^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)*$/i;
const referenceFields = new Set("name interface interfaces bridge parent target list address-pool pool profile default-profile in-interface out-interface in-interface-list out-interface-list src-address-list dst-address-list packet-mark packet-marks new-packet-mark connection-mark new-connection-mark routing-mark new-routing-mark routing-table table jump-target queue master-interface".split(" "));
const safeFields = new Set(("name default-name interface interfaces bridge parent target list address address-pool pool profile default-profile in-interface out-interface in-interface-list out-interface-list src-address-list dst-address-list packet-mark packet-marks new-packet-mark connection-mark new-connection-mark routing-mark new-routing-mark routing-table table jump-target queue master-interface disabled dynamic invalid action chain protocol src-address dst-address src-port dst-port to-addresses to-ports gateway distance check-gateway scope target-scope dst-address vlan-id vlan-ids pvid tagged untagged frame-types ingress-filtering vlan-filtering hw mtu max-mtu max-mru mode kind pcq-rate pcq-classifier pcq-limit pcq-total-limit sfq-allot sfq-perturb max-limit limit-at priority burst-limit burst-threshold burst-time interval start-date start-time policy passthrough per-connection-classifier connection-state fib servers allow-remote-requests dns-server network ranges lease-time add-default-route default-route-distance use-peer-dns enabled port use-radius shared-users rate-limit local-address remote-address").split(" "));
const hookFields = new Set(["source","script-source","script-body","init-script","shutdown-script","script","on-event","lease-script","up-script","down-script","test-script","on-up","on-down","on-login","on-logout","on-master","on-backup","on-fail","on-alert"]);
const sensitiveMenu = /^(\/user(?:\/|$)|\/ppp\/secret(?:\/|$)|\/ip\/hotspot\/user(?:\/|$)|\/certificate(?:\/|$)|\/radius(?:\/|$)|\/tool\/e-mail(?:\/|$)|\/snmp\/community(?:\/|$)|\/container\/envs?(?:\/|$)|\/system\/script\/environment(?:\/|$))/;
type Statement = {text:string;line:number};
type Entry = {line:number;menu:string;action:string;fields:Record<string,string>;redacted_fields:number;selector:"present"|"absent";hooks:Array<{field:string;analysis:ReturnType<typeof analyzeSource>}>;fingerprint:string};

function splitStatements(input:string){
  const statements:Statement[]=[];
  const issues:{line:number;reason:string}[]=[];
  let text="",line=1,start=1,quote=false,escaped=false,comment=false,braces=0,brackets=0;
  const flush=()=>{if(text.trim()){if(statements.length>=MAX_STATEMENTS)throw new Error("RSC statement cap exceeded");statements.push({text:text.trim(),line:start});}text="";start=line;};
  for(let i=0;i<input.length;i++){
    const c=input[i]!;
    if(c==="\r")continue;
    if(comment){if(c==="\n"){comment=false;line++;if(!braces&&!brackets)flush();else text+="\n";start=text.trim()?start:line;}continue;}
    if(escaped){
      escaped=false;
      if(c==="\n"){line++;continue;}
      text+="\\"+c;continue;
    }
    if(c==="\\"){escaped=true;continue;}
    if(c==='"'){quote=!quote;text+=c;continue;}
    if(!quote){
      if(c==="#"&&!text.trim()&&!braces&&!brackets){comment=true;continue;}
      if(c==="{")braces++;if(c==="}")braces--;if(c==="[")brackets++;if(c==="]")brackets--;
      if(braces<0||brackets<0){issues.push({line,reason:"Unbalanced statement delimiters"});braces=Math.max(0,braces);brackets=Math.max(0,brackets);}
      if((c==="\n"||c===";")&&!braces&&!brackets){if(c==="\n")line++;flush();start=line;continue;}
    }
    if(c==="\n")line++;
    text+=c;
  }
  if(quote||escaped||braces||brackets){issues.push({line:start,reason:"Incomplete quoted or nested statement"});}
  else flush();
  return {statements,issues};
}
function tokens(text:string){
  const out:string[]=[];let part="",quoted=false,escape=false,depth=0;
  for(const c of text){
    if(escape){part+="\\"+c;escape=false;continue;}
    if(c==="\\"){escape=true;continue;}
    if(c==='"'){quoted=!quoted;part+=c;continue;}
    if(!quoted){
      if(c==="["||c==="{")depth++;
      if(c==="]"||c==="}")depth--;
      if(/\s/.test(c)&&depth===0){if(part){out.push(part);part="";}continue;}
    }
    part+=c;
  }
  if(part)out.push(part);return out;
}
function decode(value:string){
  const raw=value.startsWith('"')&&value.endsWith('"')?value.slice(1,-1):value;
  return raw.replace(/\\([0-9a-fA-F]{2}|n|r|t|"|\\|\$)/g,(_,s:string)=>s==="n"?"\n":s==="r"?"\r":s==="t"?"\t":s.length===2?String.fromCharCode(parseInt(s,16)):s);
}
// No arbitrary quoted text, comments, URLs, source, unknown keys or values from sensitive menus leave the parser.
function safeValue(key:string,value:string,menu:string){
  if(!safeFields.has(key)||sensitiveMenu.test(menu)||value.length>160||/[\r\n\t\\$"'{}[\]@?=&;]/.test(value))return undefined;
  if(/(?:password|secret|token|bearer|private.key|passphrase)/i.test(value))return undefined;
  if(referenceFields.has(key))return /^[a-zA-Z0-9_.:/, *%+-]{1,100}$/.test(value)?value:undefined;
  if(["address","src-address","dst-address","dst-address","to-addresses","local-address","remote-address","servers","dns-server","network","gateway"].includes(key)){
    return value.split(",").every(v=>{const ip=v.split(/[/%]/)[0]??"";return isIP(ip)!==0||/^[a-zA-Z0-9_.-]{1,64}$/.test(v)&&key==="gateway";})?value:undefined;
  }
  return /^[a-zA-Z0-9_.:/, *%+-]{1,100}$/.test(value)?value:undefined;
}
function location(parts:string[],current:string){
  if(!parts[0]?.startsWith("/"))return {menu:current,index:0};
  const first=parts[0].slice(1);if(!pathToken.test(first))return {menu:"",index:0};
  const segs=first.split("/");
  if(actions.has(segs.at(-1)??""))return {menu:"/"+segs.slice(0,-1).join("/"),index:0,inlineAction:segs.at(-1)!};
  let index=1;
  while(index<parts.length&&pathToken.test(parts[index]!)&&!actions.has(parts[index]!)){
    segs.push(...parts[index]!.split("/"));index++;
  }
  return {menu:"/"+segs.join("/"),index};
}
export function parseRsc(input:string){
  if(Buffer.byteLength(input)>MAX_EXPORT_BYTES)throw new Error("RSC exceeds byte budget");
  if(input.includes("\0")||input.includes("\x1b"))throw new Error("RSC contains invalid terminal/control data");
  const version=input.match(/^#.*\bby RouterOS ([0-9][0-9a-zA-Z.() -]{0,48})\s*$/m)?.[1]?.trim()??null;
  const exportErrors=input.split(/\r?\n/).filter(l=>/^\s*#\s*error exporting\b/i.test(l)).length;
  const {statements,issues}=splitStatements(input);
  const entries:Entry[]=[];const automationParts:string[]=[];const pending:{entry:Entry;rawHooks:[string,string][];scriptName?:string}[]=[];
  let current="";
  const unknown=(line:number)=>{issues.push({line,reason:"Unsupported statement or command grammar"});};
  for(const s of statements){
    const t=tokens(s.text),loc=location(t,current);
    if(!loc.menu||loc.menu==="/"){unknown(s.line);continue;}
    if(t[0]?.startsWith("/"))current=loc.menu;
    const action=loc.inlineAction??t[loc.index];
    if(!action&&t[0]?.startsWith("/")){
      if(/\/(?:run|reboot|reset-configuration|import|export|fetch|execute|print|monitor|load|save)$/.test(loc.menu))unknown(s.line);
      continue;
    }
    if(!action||!actions.has(action)){unknown(s.line);continue;}
    const args=t.slice(loc.inlineAction?1:loc.index+1);
    const fields:Record<string,string>={};let redacted=0,selector=false,scriptName:string|undefined;
    const rawHooks:[string,string][]=[];
    for(const token of args){
      const match=/^([a-zA-Z][a-zA-Z0-9-]*)=(.*)$/s.exec(token);
      if(!match){selector=true;continue;}
      const key=match[1]!.toLowerCase(),value=decode(match[2]!);
      if(hookFields.has(key)||/^on-[a-z-]+$/.test(key)||/^[a-z-]+-script$/.test(key)){
        rawHooks.push([hookFields.has(key)?key:"other-hook",value]);redacted++;continue;
      }
      if(key==="name"&&loc.menu==="/system/script")scriptName=safeValue(key,value,loc.menu);
      const safe=safeValue(key,value,loc.menu);
      if(safe===undefined)redacted++;else fields[key]=safe;
    }
    const entry:Entry={line:s.line,menu:loc.menu,action,fields,redacted_fields:redacted,selector:selector?"present":"absent",hooks:[],fingerprint:digest(s.text)};
    if(rawHooks.some(([,value])=>value.trim()) || /^\/(?:system\/(?:script|scheduler)|tool\/(?:netwatch|traffic-monitor)|container)(?:\/|$)/.test(loc.menu))automationParts.push(s.text);
    entries.push(entry);pending.push({entry,rawHooks,...(scriptName?{scriptName}:{})});
  }
  const names=pending.flatMap(p=>p.scriptName?[p.scriptName]:[]);
  for(const p of pending)for(const [field,source] of p.rawHooks){
    p.entry.hooks.push({field,analysis:source.length<=65536?analyzeSource(source,names):{possible_writes:[],possible_script_references:[],constructs:[],external_or_dynamic:true,semantic_status:"PARTIAL",note:"Source exceeds analyzer budget; local review required"}});
  }
  const fingerprint=digest(entries.map(e=>e.fingerprint));
  return {version,entries,automation_review_fingerprint:automationParts.length?createHash("sha256").update(JSON.stringify(automationParts)).digest("hex"):null,issues:issues.slice(0,100),issue_count:issues.length,export_errors:exportErrors,fingerprint,
    status:version&&entries.length>0&&issues.length===0&&exportErrors===0?"PARSED":"PARTIAL",
    note:"Static export, not full configuration or runtime. Only allowlisted field projections and lexical hook hints are returned. Selectors, hidden/default values and arbitrary text are not reconstructed."};
}
export type ParsedRsc = ReturnType<typeof parseRsc>;
export function exportInventory(parsed:ParsedRsc,knownMenus:string[]){
  const counts=new Map<string,number>();
  for(const e of parsed.entries)counts.set(e.menu,(counts.get(e.menu)??0)+1);
  return [...counts].sort(([a],[b])=>a.localeCompare(b)).map(([menu,count])=>({menu,statements:count,in_api_catalog:knownMenus.includes(menu)}));
}
export function exportEdges(parsed:ParsedRsc){
  return parsed.entries.flatMap(e=>Object.entries(e.fields).filter(([k])=>referenceFields.has(k)&&k!=="name").map(([kind,to])=>({from:e.menu+":"+e.line,kind,to})));
}
