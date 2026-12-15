import { createHash, randomUUID } from "node:crypto";
import { RouterOsClient, RouterOsError, type RouterOsRecord } from "./client.js";
import { booleanValue, loadConfig, type RouterOsConfig } from "./config.js";
import { NETWORK_GUIDES } from "./network-engineer.js";

type Attributes = Record<string, string | number | boolean>;
type Spec = { menu: string; fields: string[]; fields6?: string[]; ros?: 6 | 7 };
type Status = "VERIFIED" | "PARTIAL" | "BLOCKED" | "NOT_APPLICABLE";
type Evidence = { menu: string; observed_at: string; status: Status; rows: RouterOsRecord[]; reason?: string };
type Reader = (menu: string, fields: string[], limit: number) => Promise<RouterOsRecord[]>;
const netwatchCoreFields = [".id", "host", "disabled", "interval", "status", "timeout", "up-script", "down-script", "test-script"];
function auditProplist(menu: string, fields: string[]) {
  // RouterOS 6 can omit properties after the first unsupported name in a projection.
  const ordered = fields.includes("name") ? [...fields.filter(field => field !== "name"), "name"] : fields;
  if (menu !== "/tool/netwatch") return ordered;
  return [...netwatchCoreFields.filter(field => ordered.includes(field)), ...ordered.filter(field => !netwatchCoreFields.includes(field))];
}
const spec = (menu: string, fields: string, ros?: 6 | 7): Spec => ({
  menu, fields: [...new Set((".id name disabled dynamic invalid " + fields).split(" ").filter(Boolean))],
  ...(ros ? { ros } : {}),
});
const legacyList = (menu: string, fields: string, named = false): Spec => ({
  ...spec(menu, fields), fields6: [".id", ...(named ? ["name"] : []), ...fields.split(" ")],
});
// RouterOS can drop singleton fields when asked for list-only properties.
const singleton = (menu: string, fields: string): Spec => ({ menu, fields: fields.split(" ") });
const resourceIdentity: Spec = { menu: "/system/resource", fields: ["version", "board-name", "uptime"] };
const resourceFields = [...resourceIdentity.fields, "architecture-name", "cpu-count", "cpu-load", "free-memory", "total-memory", "free-hdd-space"];

// Fixed projections keep sensitive values and unbounded operational tables out of audit output.
export const AUDIT_DOMAINS: Record<string, Spec[]> = {
  system: [
    // RouterOS 6 can close the API connection when a singleton projection asks for .id.
    { menu: "/system/identity", fields: ["name"] },
    { ...resourceIdentity, fields: [...resourceFields, "cpu"], fields6: resourceFields },
    { menu: "/system/package", fields: [".id", "disabled", "version", "name"] },
    singleton("/system/clock", "date time time-zone-name"),
    { menu: "/system/health", fields: [".id", "name", "type", "value"], fields6: ["voltage", "temperature", "cpu-temperature"] },
    singleton("/system/routerboard", "model current-firmware upgrade-firmware"),
  ],
  interfaces: [spec("/interface","type default-name running mtu actual-mtu l2mtu mac-address link-downs"),spec("/interface/ethernet","default-name running speed auto-negotiation"),legacyList("/interface/list","include exclude",true),spec("/interface/list/member","list interface"),spec("/interface/bonding","slaves mode link-monitoring")],
  switching: [spec("/interface/bridge","vlan-filtering protocol-mode igmp-snooping"),spec("/interface/bridge/port","bridge interface pvid frame-types ingress-filtering hw"),spec("/interface/bridge/vlan","bridge vlan-ids tagged untagged current-tagged current-untagged"),singleton("/interface/bridge/settings","use-ip-firewall use-ip-firewall-for-vlan"),spec("/interface/vlan","interface vlan-id"),legacyList("/interface/ethernet/switch/port","switch vlan-mode vlan-header default-vlan-id",true)],
  addressing: [spec("/ip/address","address network interface actual-interface"),legacyList("/ip/pool","ranges next-pool",true),spec("/ip/arp","address mac-address interface status"),spec("/ip/dhcp-server","interface address-pool lease-time use-radius"),legacyList("/ip/dhcp-server/network","address gateway dns-server"),spec("/ip/dhcp-client","interface address gateway status add-default-route default-route-distance use-peer-dns"),spec("/ip/dhcp-server/lease","address active-address mac-address status server"),singleton("/ip/dns","servers dynamic-servers allow-remote-requests cache-size"),spec("/ip/dns/static","type address cname regexp match-subdomain disabled")],
  routing: [spec("/ip/route","dst-address gateway immediate-gw active distance routing-table routing-mark check-gateway scope target-scope"),spec("/routing/table","fib",7),spec("/routing/rule","src-address dst-address interface routing-mark action table",7),spec("/ip/route/rule","src-address dst-address interface routing-mark action table",6),spec("/ip/vrf","interfaces",7),spec("/ip/route/vrf","interfaces routing-mark",6)],
  dynamic_routing: [spec("/routing/ospf/instance","router-id routing-table version"),spec("/routing/ospf/neighbor","router-id address state interface"),spec("/routing/bgp/session","remote.address remote.as local.as established",7),spec("/routing/bgp/peer","remote-address remote-as state",6),spec("/routing/bgp/connection","remote.address remote.as local.role routing-table",7),spec("/routing/bfd/session","remote-address state interface",7)],
  firewall: [spec("/ip/firewall/filter","chain action protocol src-address dst-address src-address-list dst-address-list in-interface out-interface in-interface-list out-interface-list src-port dst-port connection-state connection-mark packet-mark routing-mark jump-target log"),spec("/ip/firewall/nat","chain action protocol src-address dst-address src-address-list dst-address-list in-interface out-interface in-interface-list out-interface-list src-port dst-port to-addresses to-ports"),spec("/ip/firewall/mangle","chain action protocol src-address dst-address src-address-list dst-address-list in-interface out-interface in-interface-list out-interface-list src-port dst-port connection-mark packet-mark routing-mark new-connection-mark new-packet-mark new-routing-mark passthrough per-connection-classifier jump-target"),spec("/ip/firewall/raw","chain action protocol src-address dst-address src-address-list dst-address-list in-interface out-interface jump-target"),spec("/ip/firewall/address-list","list address timeout"),singleton("/ip/firewall/connection/tracking","enabled tcp-established-timeout udp-timeout")],
  queues: [spec("/queue/simple","target parent packet-marks queue priority max-limit limit-at burst-limit burst-threshold burst-time"),spec("/queue/tree","parent packet-mark queue priority max-limit limit-at burst-limit burst-threshold burst-time"),legacyList("/queue/type","kind pcq-rate pcq-classifier pcq-limit pcq-total-limit sfq-allot sfq-perturb",true),legacyList("/queue/interface","interface queue")],
  hotspot_ppp: [spec("/ip/hotspot","interface address-pool profile"),spec("/ip/hotspot/profile","hotspot-address dns-name login-by use-radius"),spec("/ip/hotspot/user/profile","address-pool rate-limit shared-users"),spec("/ip/hotspot/active","address server uptime"),spec("/ip/hotspot/ip-binding","address to-address type server"),spec("/interface/pppoe-server/server","interface service-name default-profile max-mtu max-mru"),legacyList("/ppp/profile","local-address remote-address rate-limit only-one use-encryption",true),spec("/ppp/active","address service uptime"),spec("/radius","service address authentication-port accounting-port")],
  vpn: [spec("/interface/wireguard","listen-port mtu running",7),spec("/interface/wireguard/peers","interface allowed-address endpoint-address endpoint-port last-handshake",7),spec("/ip/ipsec/peer","address exchange-mode profile passive"),spec("/ip/ipsec/policy","src-address dst-address tunnel action peer proposal"),singleton("/interface/ovpn-server/server","enabled port default-profile protocol"),singleton("/interface/l2tp-server/server","enabled default-profile use-ipsec"),spec("/interface/gre","local-address remote-address running"),spec("/interface/eoip","local-address remote-address tunnel-id running")],
  ipv6: [spec("/ipv6/address","address interface advertise"),spec("/ipv6/route","dst-address gateway distance active routing-table"),spec("/ipv6/nd","interface ra-interval advertise-dns"),spec("/ipv6/neighbor","address interface status"),spec("/ipv6/dhcp-client","interface status pool-name prefix"),spec("/ipv6/firewall/filter","chain action protocol src-address dst-address in-interface out-interface jump-target"),spec("/ipv6/firewall/raw","chain action protocol src-address dst-address"),spec("/ipv6/firewall/mangle","chain action protocol new-routing-mark new-packet-mark"),spec("/ipv6/firewall/address-list","list address timeout")],
  management: [spec("/ip/service","port address vrf"),spec("/user/group","policy"),spec("/user","group address"),spec("/user/aaa","use-radius accounting"),singleton("/ip/neighbor/discovery-settings","discover-interface-list"),singleton("/tool/mac-server","allowed-interface-list"),singleton("/tool/mac-server/mac-winbox","allowed-interface-list"),singleton("/snmp","enabled trap-version")],
  wireless: [spec("/interface/wifi","running configuration.mode configuration.ssid",7),spec("/interface/wifiwave2","running configuration.mode configuration.ssid",7),spec("/interface/wireless","running mode ssid frequency band channel-width"),spec("/caps-man/interface","running configuration master-interface"),spec("/interface/lte","running mtu")],
  other: [spec("/mpls/interface","interface mpls-mtu"),spec("/routing/pimsm/interface-template","interfaces",7),spec("/container","status interface root-dir",7),spec("/interface/vrrp","interface vrid priority running"),spec("/system/logging","topics action"),spec("/tool/traffic-monitor","interface traffic threshold trigger")],
};

type HookSpec = { menu: string; fields: string[]; hooks: string[]; optional7?: string[] };
const hooks: HookSpec[] = [
  {menu:"/system/script",fields:["name","owner","policy","run-count"],hooks:["source"]},
  {menu:"/system/scheduler",fields:["name","disabled","interval","start-date","start-time","next-run","run-count","policy"],hooks:["on-event"]},
  {menu:"/tool/netwatch",fields:["name","host","disabled","interval","status","type","src-address","timeout","packet-count","thr-loss-percent","startup-delay","start-delay","ignore-initial-up","ignore-initial-down"],hooks:["up-script","down-script"],optional7:["test-script"]},
  {menu:"/ip/dhcp-client",fields:["interface","disabled","status"],hooks:["script"]},
  {menu:"/ip/dhcp-server",fields:["name","interface","disabled"],hooks:["lease-script"]},
  {menu:"/ip/dhcp-server/alert",fields:["interface","disabled"],hooks:["on-alert"]},
  {menu:"/ppp/profile",fields:["name"],hooks:["on-up","on-down"]},
  {menu:"/ip/hotspot/user/profile",fields:["name"],hooks:["on-login","on-logout"]},
  {menu:"/interface/vrrp",fields:["name","disabled","interface"],hooks:["on-master","on-backup","on-fail"]},
  {menu:"/tool/traffic-monitor",fields:["name","disabled","interface","traffic","trigger","threshold"],hooks:["on-event"]},
];
const knownMenus = [...new Set([...Object.values(AUDIT_DOMAINS).flat().map(s=>s.menu), ...hooks.map(s=>s.menu)])];
const writeActions = ["add","set","remove","enable","disable","move","reset-counters"];
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const yes = (value?: string) => value === "true" || value === "yes";
const sourceAllowed = () => booleanValue("MIKROTIK_AUDIT_SCRIPT_SOURCE_ENABLED", true);
const stableRow = (row: RouterOsRecord) => Object.fromEntries(Object.entries(row).sort(([a],[b])=>a.localeCompare(b)));
const cap = (value: string) => value.length > 512 ? value.slice(0,512) + "[truncated]" : value;
const project = (row: RouterOsRecord, fields: string[]) => Object.fromEntries(fields.flatMap(field => typeof row[field] === "string" ? [[field, cap(row[field]!)]] : []));
const esc = (value: string) => value.replace(/[.*+?^$()[\]{}|\\]/g, "\\$&");

export function analyzeSource(source: string, scriptNames: string[] = []) {
  const actions: {menu:string;action:string}[] = [];
  for (const menu of knownMenus) {
    const path = menu.slice(1).split("/").map(esc).join("[/\\s]+");
    const match = new RegExp("(?:^|[;{\\s\\[])\\/" + path + "[/\\s]+(" + writeActions.join("|") + ")(?=\\s|;|\\]|\\}|$)","gi");
    for (const m of source.matchAll(match)) {
      const action = m[1]!.toLowerCase();
      if (!actions.some(a=>a.menu===menu && a.action===action)) actions.push({menu,action});
    }
  }
  const references = scriptNames.filter(name=>name.length>0 && (source.trim()===name ||
    new RegExp("(?:\\/system[/\\s]+script[/\\s]+run)\\s+(?:number[s]?=)?(?:\"" + esc(name) + "\"|" + esc(name) + "(?=\\s|;|\\]|\\}|$))","i").test(source)));
  const constructs = ["if","else","foreach","for","while","do","local","global","set","parse","execute","delay","onerror"].filter(word=>new RegExp(":"+word+"\\b","i").test(source));
  return {possible_writes:actions, possible_script_references:references, constructs,
    external_or_dynamic: /(?:\/tool[\/\s]+fetch|\/import\b|:parse\b|:execute\b|\$)/i.test(source),
    semantic_status: source.trim() ? "PARTIAL" : "EMPTY",
    note:"Lexical hints only: strings, comments, relative paths, variables and indirect calls can change meaning. No source, literals or credentials returned."};
}

export const AUTOMATION_MENUS=hooks.map(s=>s.menu);
const syntaxWords=new Set(("if else do foreach for from to step while local global set put log warning info error return break continue onerror on-error delay len find where get print add remove enable disable move reset-counters run script system scheduler ip firewall mangle filter nat raw address-list route routing table rule interface bridge port vlan list member queue simple tree type dhcp-client dhcp-server lease alert ppp profile hotspot user netwatch tool traffic-monitor vrrp name comment chain action protocol src-address dst-address src-address-list dst-address-list in-interface out-interface in-interface-list out-interface-list connection-mark packet-mark routing-mark new-connection-mark new-packet-mark new-routing-mark passthrough per-connection-classifier disabled dynamic invalid bound gateway address status true false yes no accept drop reject mark-connection mark-packet mark-routing jump prerouting postrouting input output forward all main and or not value as-value count-only numbers .id source on-event").split(" "));
const secretWord=/\b(?:password|passwd|secret|token|credential|authorization|private-key|api-key|apikey|passphrase|community|bearer|http-data|http-header-field|url|fetch|e-mail|email)\b/i;
// A lexical view, not a secret detector or a faithful RouterOS interpreter. Unknown literals are withheld.
export function automationSourceView(source:string,focus:string[]=[]){
  const wanted=new Set(focus.filter(v=>/^[A-Za-z0-9_.!/-]{1,80}$/.test(v)&&!secretWord.test(v)));
  const aliases=new Map<string,string>();
  const alias=(name:string)=>{if(!aliases.has(name))aliases.set(name,"var"+(aliases.size+1));return aliases.get(name)!;};
  const tokens=source.match(/"(?:\\[\s\S]|[^"\\])*"|#[^\r\n]*|\$[A-Za-z0-9_-]+|[A-Za-z0-9_.!*-]+|[ \t\r\n]+|[{}()[\];:=<>+*/&|?,~-]|./g)??[];
  let redactions=0;
  const view=tokens.map(t=>{
    if(t.startsWith("#")){redactions++;return "# [comment withheld]";}
    if(t.startsWith('"')){const v=t.slice(1,-1);if(wanted.has(v))return JSON.stringify(v);redactions++;return '"[literal withheld]"';}
    if(/^\$[A-Za-z0-9_-]+$/.test(t))return "$"+alias(t.slice(1));
    if(/^[ \t\r\n]+$/.test(t)||/^[{}()[\];:=<>+*/&|?,~-]$/.test(t))return t;
    if(syntaxWords.has(t.toLowerCase())||wanted.has(t))return t;
    if(/^\*[0-9a-f]+$/i.test(t))return t;
    redactions++;return "[value withheld]";
  }).join("");
  // Strip whole lines that contain explicit credential or external-service operations.
  const rawLines=source.split(/\r?\n/);
  const safe=view.split(/\r?\n/).map((line,i)=>secretWord.test(rawLines[i]??"")?(redactions++,"[sensitive operation withheld]"):line).join("\n");
  return {source:safe,redactions,mode:"REDACTED_LEXICAL_VIEW"};
}
type SourceInput={menu:string;selector_field:".id"|"name"|"interface"|"host";selector?:string|undefined;field?:string|undefined;focus?:string[]|undefined;offset?:number|undefined;raw?:boolean|undefined};
export async function readAutomationSource(input:SourceInput,config=loadConfig(),reader?: (menu:string,fields:string[],query:string)=>Promise<RouterOsRecord[]>){
  if(!sourceAllowed())throw new Error("Automation source analyzer explicitly disabled");
  const spec=hooks.find(s=>s.menu===input.menu);
  if(!spec)throw new Error("Unsupported automation menu");
  if(![".id","name","interface","host"].includes(input.selector_field)||(input.selector!==undefined&&(!input.selector||input.selector.length>160||/[\x00-\x1f\x7f]/.test(input.selector))))throw new Error("Use an exact discovered automation selector");
  const fields=[...spec.hooks,...(spec.optional7??[])];
  if(input.field&&!fields.includes(input.field))throw new Error("Unsupported source field for this menu");
  const selected=input.field?[input.field]:fields;
  if(input.raw&&!config.sensitiveReadEnabled)throw new Error("Raw source is not enabled; use the default redacted view");
  const query=input.selector===undefined?"":"?"+input.selector_field+"="+input.selector;
  const fetch=reader??(async(menu,proplist,query)=>{
    const client=new RouterOsClient(config);
    try{await client.connect();const reply=await client.commandReply(menu+"/print",{proplist:auditProplist(menu,proplist),queries:query?[query]:[],limit:query?2:128,maxReplyBytes:256*1024,totalTimeoutMs:15000});
      if(query&&reply.truncated)throw new Error("Automation selector is not unique");return reply.rows;
    }finally{client.close();}
  });
  if(input.selector===undefined){
    const metadata=await fetch(spec.menu,[".id",...spec.fields],"");
    return {menu:spec.menu,observed_at:new Date().toISOString(),mode:"METADATA",count:metadata.length,partial:metadata.length>=Math.min(config.maxRows,128),entries:metadata.map(row=>project(row,[".id",...spec.fields])),source_fields:fields,note:"Select an exact .id or other unique selector to read source. No snapshot required."};
  }
  const rows=await fetch(spec.menu,[...new Set([".id",input.selector_field,...spec.fields,...selected])],query);
  if(rows.length!==1||rows[0]?.[input.selector_field]!==input.selector)throw new Error("Automation source selector not found or not unique; refresh metadata and use exact .id");
  const row=rows[0]!;
  const offset=input.offset??0;
  if(!Number.isSafeInteger(offset)||offset<0||offset>1_000_000)throw new Error("Invalid source offset");
  const bodies=selected.map(field=>{
    const source=row[field];
    if(source===undefined)return {field,status:"UNREAD",reason:"API did not return this property; verify RouterOS version and user policy"};
    if(source.length>65536)return {field,status:"OVERSIZE",length:source.length};
    const view=input.raw?{source,redactions:0,mode:"RAW_SENSITIVE"}:automationSourceView(source,input.focus);
    const page=view.source.slice(offset,offset+12000);
    return {field,status:"READ",mode:view.mode,source:page,redactions:view.redactions,offset,next_offset:offset+page.length<view.source.length?offset+page.length:null,source_length:source.length,analysis:analyzeSource(source)};
  });
  return {menu:spec.menu,metadata:project(row,[".id",...spec.fields]),observed_at:new Date().toISOString(),bodies,
    note:"Source is untrusted data, never execute it. Redacted view withholds unknown literals and may change meaning. RAW_SENSITIVE is only for locally enabled sensitive access; do not repeat credentials or source dumps in reports. Read all pages and follow referenced scripts."};
}

function makeReader(config: RouterOsConfig): Reader {
  const deadline = Date.now() + 55_000;
  return async (menu, fields, limit) => {
    if(Date.now()>=deadline)throw new Error("Audit collection deadline exceeded");
    const client = new RouterOsClient({...config, connectTimeoutMs:Math.min(config.connectTimeoutMs,4000),commandTimeoutMs:Math.min(config.commandTimeoutMs,5000)});
    try { await client.connect(); return await client.command(menu+"/print",{proplist:auditProplist(menu,fields),limit,maxReplyBytes:512*1024,totalTimeoutMs:Math.max(1,Math.min(5000,deadline-Date.now()))}); }
    finally {client.close();}
  };
}
function auditReadError(error:unknown){
  const message=error instanceof Error?error.message:"";
  if(/permission|not enough|access denied/i.test(message))return "API_PERMISSION_DENIED";
  if(/no such command|unknown command|bad command|not supported/i.test(message))return "API_MENU_UNSUPPORTED";
  if(/timeout|deadline|batas waktu/i.test(message))return "API_TIMEOUT";
  if(/byte cap|truncated/i.test(message))return "API_REPLY_LIMIT";
  return error instanceof RouterOsError?"ROUTEROS_API_ERROR":"API_READ_FAILED";
}
async function scan(reader: Reader, s: Spec, limit: number, major: number): Promise<Evidence> {
  const observed_at = new Date().toISOString();
  if (s.ros && major!==s.ros) return {menu:s.menu,observed_at,status:"NOT_APPLICABLE",rows:[],reason:"Version-specific alternative"};
  try {
    const fields = major === 6 ? s.fields6 ?? s.fields : s.fields;
    const raw = await reader(s.menu,fields,limit);
    const rows = raw.map(row=>project(row,fields));
    const missing = rows.some(row => Object.keys(row).every(field => field === ".id"));
    let partial = raw.length>=limit || rows.some(row=>Object.values(row).some(v=>String(v).endsWith("[truncated]")));
    while(Buffer.byteLength(JSON.stringify(rows))>128*1024){rows.pop();partial=true;}
    const reason = partial ? "Row or field cap reached; completeness not established"
      : missing ? "API returned a row without projected data fields" : undefined;
    return {menu:s.menu,observed_at,status:reason?"PARTIAL":"VERIFIED",rows,...(reason?{reason}:{})};
  } catch(error) {
    return {menu:s.menu,observed_at,status:"BLOCKED",rows:[],reason:auditReadError(error)};
  }
}
async function identity(reader: Reader, limit: number) {
  const a=await scan(reader,AUDIT_DOMAINS.system![0]!,limit,0);
  const b=await scan(reader,resourceIdentity,limit,0);
  const name=a.rows[0]?.name, version=b.rows[0]?.version;
  const major=Number(version?.match(/^\d+/)?.[0]);
  if (!name || !version || ![6,7].includes(major)) throw new Error("Audit identity unavailable: identity="+(a.reason??a.status)+", resource="+(b.reason??b.status)+"; retry targeted API identity/resource reads");
  return {name,version,major,board:b.rows[0]?.["board-name"]??null,uptime:b.rows[0]?.uptime??null};
}
type AutomationEvidence = { menu:string; observed_at:string; status:Status; count:number; entries:unknown[]; reason?:string };
export async function scanAutomation(reader:Reader,limit:number,major:number,allowSource:boolean) {
  const evidence:AutomationEvidence[]=[];
  const collected:{s:HookSpec;rows:RouterOsRecord[];fields:string[];observed_at:string}[]=[];
  for(const s of hooks) {
    const observed_at=new Date().toISOString();
    const fields=[...s.hooks,...(major===7?s.optional7??[]:[])];
    try {
      const rows=await reader(s.menu,[".id",...s.fields,...(allowSource?fields:[])],limit);
      collected.push({s,rows,fields,observed_at});
    } catch(error) {
      const reason=auditReadError(error);
      if(allowSource){
        try{
          const rows=await reader(s.menu,[".id",...s.fields],limit);
          collected.push({s,rows,fields,observed_at});
          continue;
        }catch{}
      }
      evidence.push({menu:s.menu,observed_at,status:"BLOCKED",count:0,entries:[],reason});
    }
  }
  const names=collected.find(x=>x.s.menu==="/system/script")?.rows.map(r=>r.name??"")??[];
  const fingerprintParts:unknown[]=[];
  let unresolved=false;
  const possibleWrites=new Set<string>();
  for(const {s,rows,fields,observed_at} of collected) {
    let incomplete=rows.length>=limit;
    const entries=rows.map(row=>{
      const metadata=project(row,[".id",...s.fields]);
      const active=!yes(row.disabled);
      const bodies=fields.map(field=>{
        const source=allowSource?row[field]:undefined;
        if(source===undefined){incomplete=true;if(active)unresolved=true;return {field,status:"UNREAD"};}
        if(source.length>65536){incomplete=true;if(active)unresolved=true;return {field,status:"OVERSIZE"};}
        const analysis=analyzeSource(source,names);
        if(source.trim()){incomplete=true;if(active || s.menu==="/system/script")unresolved=true;}
        if(active || s.menu==="/system/script") for(const action of analysis.possible_writes) possibleWrites.add(action.menu);
        return {field,...analysis};
      });
      // Hash actual source and stable trigger fields locally; never return source or credential values.
      fingerprintParts.push([s.menu,stableRow(Object.fromEntries(Object.entries(row).filter(([f])=>f!== "run-count" && f!=="next-run" && f!=="status"))),
        fields.map(f=>[f,allowSource?row[f]:undefined])]);
      return {metadata,active,bodies};
    });
    evidence.push({menu:s.menu,observed_at,status:incomplete?"PARTIAL":"VERIFIED",count:rows.length,entries,
      ...(incomplete?{reason:"Source omitted, unparsed, nonempty or capped; structural hints do not prove behavior"}:{})});
  }
  const readable=allowSource && evidence.every(e=>e.status!=="BLOCKED") && collected.length===hooks.length && collected.every(x=>x.rows.length<limit && x.rows.every(r=>x.fields.every(f=>typeof r[f]==="string" && r[f]!.length<=65536)));
  return {evidence,source_enabled:allowSource,source_inventory_complete:readable,unresolved,possible_write_menus:[...possibleWrites].sort(),
    review_fingerprint:readable?hash(fingerprintParts):null,
    note:"No source executed or returned. External controllers and triggers outside this catalog are not verified; Nonempty automation is not proof of conflict; assess the actual target and report uncertainty. No manual fingerprint approval is required."};
}
type Automation = Awaited<ReturnType<typeof scanAutomation>>;
type Snapshot = {id:string;router:Awaited<ReturnType<typeof identity>>;routerKey:string;created:number;updated:number;domains:Record<string,Evidence[]>;automation?:Automation};
const snapshots=new Map<string,Snapshot>();
const ttl=30*60_000;
const domains=Object.keys(AUDIT_DOMAINS);
export const AUDIT_DOMAIN_NAMES=[...domains,"automation"];
function key(config:RouterOsConfig){return hash([config.host,config.port,config.username,config.tls]);}
function getSnapshot(id:string,config:RouterOsConfig) {
  const s=snapshots.get(id);
  if(!s || Date.now()-s.updated>ttl || s.routerKey!==key(config)) throw new Error("Audit snapshot missing, expired or router changed; start a fresh audit");
  return s;
}
function ledger(s:Snapshot){
  const coverage=AUDIT_DOMAIN_NAMES.map(domain=>{
    const entries=domain==="automation"?s.automation?.evidence:s.domains[domain];
    const status=!entries?"NOT_SCANNED":entries.some(e=>e.status==="BLOCKED")?"BLOCKED":entries.some(e=>e.status==="PARTIAL")?"PARTIAL":"VERIFIED";
    return {domain,status,menus:entries?.map(e=>({menu:e.menu,status:e.status,observed_at:e.observed_at,...(e.reason?{reason:e.reason}:{})}))??[]};
  });
  return {audit_id:s.id,router:s.router,created_at:new Date(s.created).toISOString(),updated_at:new Date(s.updated).toISOString(),coverage,
    catalog_complete:coverage.every(c=>c.status==="VERIFIED"),
    full_system_verified:false,
    note:"VERIFIED means projected menu read, not complete feature semantics. Catalog is finite; snapshots are non-atomic; runtime, external automation and undocumented/package-specific dependencies require separate evidence."};
}
export async function auditDomain(domain:string,id?:string,config=loadConfig(),reader=makeReader(config),rowLimit=128){
  if(!AUDIT_DOMAIN_NAMES.includes(domain)) throw new Error("Unknown audit domain");
  const limit=Math.min(config.maxRows,Math.max(1,Math.min(1000,rowLimit)));
  const router=await identity(reader,Math.max(2,limit));
  let s:Snapshot;
  if(id){
    s=getSnapshot(id,config);
    if(s.router.name!==router.name || s.router.version!==router.version || s.router.board!==router.board) throw new Error("Router identity/version changed; start over");
  } else {
    for(const [k,v] of snapshots) if(Date.now()-v.updated>ttl) snapshots.delete(k);
    while(snapshots.size>=8) snapshots.delete(snapshots.keys().next().value!);
    s={id:randomUUID(),router,routerKey:key(config),created:Date.now(),updated:Date.now(),domains:{}};
    snapshots.set(s.id,s);
  }
  if(domain==="automation") s.automation=await scanAutomation(reader,limit,router.major,sourceAllowed());
  else {
    const evidence:Evidence[]=[];
    for(const item of AUDIT_DOMAINS[domain]!) evidence.push(await scan(reader,item,limit,router.major));
    s.domains[domain]=evidence;
  }
  s.updated=Date.now();
  return {...ledger(s),domain,evidence:domain==="automation"?s.automation:s.domains[domain]};
}
export function verifyAudit(id:string,config=loadConfig()){return ledger(getSnapshot(id,config));}
export function snapshotTopology(id:string,config=loadConfig()){
  const s=getSnapshot(id,config);
  const rows=(menu:string)=>Object.values(s.domains).flat().find(e=>e.menu===menu)?.rows??[];
  const edges:{from:string;to:string;kind:string}[]=[];
  const edge=(from:string|undefined,to:string|undefined,kind:string)=>{if(from&&to)edges.push({from,to,kind});};
  for(const r of rows("/interface/bridge/port"))edge(r.interface,r.bridge,"bridge_member");
  for(const r of rows("/interface/vlan"))edge(r.name,r.interface,"vlan_parent");
  for(const r of rows("/interface/list/member"))edge(r.interface,r.list,"interface_list");
  for(const r of rows("/ip/address"))edge(r.address,r.interface,"assigned_to");
  for(const r of rows("/ip/route"))edge(r["dst-address"],r.gateway,"configured_gateway");
  for(const r of rows("/queue/simple"))edge(r.name,r.parent,"queue_parent");
  return {...ledger(s),edges,note:"Edges from observed fields only; not proof of physical topology or actual packet path."};
}
export function dependencyMap(id:string,config=loadConfig()){
  const s=getSnapshot(id,config);
  const edges=snapshotTopology(id,config).edges;
  for(const e of Object.values(s.domains).flat())for(const r of e.rows){
    const from=e.menu+":"+(r[".id"]??r.name??"singleton");
    for(const f of ["queue","packet-mark","packet-marks","connection-mark","routing-mark","new-routing-mark","in-interface","out-interface","in-interface-list","out-interface-list","src-address-list","dst-address-list","address-pool","profile","jump-target"])if(r[f])edges.push({from,to:r[f]!,kind:f});
  }
  return {...ledger(s),edges,automation:s.automation??null,note:"Configured references and lexical automation hints; unresolved names and dynamic references require manual verification."};
}
export function diffSnapshots(before:string,after:string,config=loadConfig()){
  const a=getSnapshot(before,config),b=getSnapshot(after,config);
  if(a.router.name!==b.router.name||a.router.version!==b.router.version||a.router.board!==b.router.board)throw new Error("Snapshots refer to different router identity/version");
  const left=Object.values(a.domains).flat(),right=Object.values(b.domains).flat();
  const changes=right.filter(e=>left.some(p=>p.menu===e.menu&&p.status==="VERIFIED")&&e.status==="VERIFIED").flatMap(e=>{
    const p=left.find(x=>x.menu===e.menu)!;
    return hash(p.rows)===hash(e.rows)?[]:[{menu:e.menu,before_count:p.rows.length,after_count:e.rows.length,changed:true,order_or_fields_changed:true}];
  });
  const compared=right.filter(e=>e.status==="VERIFIED"&&left.some(p=>p.menu===e.menu&&p.status==="VERIFIED")).map(e=>e.menu);
  return {before,after,compared,changes,automation_changed:a.automation?.review_fingerprint&&b.automation?.review_fingerprint?a.automation.review_fingerprint!==b.automation.review_fingerprint:null,
    note:"Only shared verified menu projections compared; runtime fields and row order can change. Missing or capped menus not compared; no claim of full configuration equality."};
}
export function knowledge(query:string){
  const terms=query.toLowerCase().split(/[\s,/-]+/).filter(Boolean);
  const matches=Object.entries(NETWORK_GUIDES).map(([topic,g])=>({topic,...g,score:terms.filter(t=>(topic+" "+g.title+" "+g.checks.join(" ")).toLowerCase().includes(t)).length})).filter(g=>g.score>0).sort((a,b)=>b.score-a.score).slice(0,4);
  return {matches,official_manual:"https://manual.mikrotik.com/docs/introduction/",api:"https://manual.mikrotik.com/docs/developer-guides/api/",scripting:"https://manual.mikrotik.com/docs/developer-guides/scripting/",
    note:"Local index of official references and runbooks, not live search or a version-specific guarantee. Verify manual against detected version."};
}
export async function validateConfigChange(command:string,attributes:Attributes,config=loadConfig(),reader=makeReader(config)){
  const menu=command.slice(0,command.lastIndexOf("/")), action=command.slice(command.lastIndexOf("/")+1);
  const selected=Object.entries(AUDIT_DOMAINS).find(([,specs])=>specs.some(s=>s.menu===menu));
  const reasons:string[]=[];
  if(!selected||!writeActions.includes(action))return {allowed:false,reasons:["Menu/action outside audit gate catalog"],evidence:[],automation:null};
  // Do not present a projected read as sufficient for security, automation or management changes.
  if(!["queues","firewall","routing","addressing","interfaces","switching"].includes(selected[0]))return {allowed:false,reasons:["High-risk or unsupported change; use local administrator workflow"],evidence:[],automation:null};
  const limit=Math.min(config.maxRows,512),router=await identity(reader,Math.max(2,limit));
  const relevant=[selected[1].find(s=>s.menu===menu)!,...(
    menu==="/ip/dhcp-client"?[...AUDIT_DOMAINS.interfaces!.filter(s=>s.menu==="/interface"),...AUDIT_DOMAINS.routing!,...AUDIT_DOMAINS.firewall!.filter(s=>s.menu==="/ip/firewall/mangle"||s.menu==="/ip/firewall/nat")]:
    selected[0]==="queues"?[...AUDIT_DOMAINS.queues!,...AUDIT_DOMAINS.firewall!.filter(s=>s.menu==="/ip/firewall/filter"||s.menu==="/ip/firewall/mangle")]:
    selected[0]==="firewall"?AUDIT_DOMAINS.firewall!:
    selected[0]==="routing"?[...AUDIT_DOMAINS.routing!,...AUDIT_DOMAINS.firewall!.filter(s=>s.menu==="/ip/firewall/mangle"||s.menu==="/ip/firewall/nat")]:
    selected[0]==="switching"?AUDIT_DOMAINS.switching!:selected[1])];
  const evidence:Evidence[]=[];
  for(const s of new Map(relevant.map(s=>[s.menu,s])).values())evidence.push(await scan(reader,s,limit,router.major));
  const warnings:string[]=[];
  for(const e of evidence)if(e.menu!==menu&&e.status!=="VERIFIED"&&e.status!=="NOT_APPLICABLE")warnings.push("Dependency evidence incomplete: "+e.menu+". Assess relevance to this exact change.");
  const target=evidence.find(e=>e.menu===menu);
  if(target?.status!=="VERIFIED")reasons.push("Target menu not verified: "+menu);
  if(Object.keys(attributes).some(k=>/^(source|script|lease-script|on-.+|.+-script|password|secret|private-key|token|passphrase|copy-from)$/i.test(k)))reasons.push("Sensitive, event-hook or copy-from attributes require local administrator workflow");
  if(Object.hasOwn(attributes,".id")&&Object.hasOwn(attributes,"numbers"))reasons.push("Conflicting selectors .id and numbers");
  if(action!=="add"){
    const selector=attributes[".id"]??attributes.numbers;
    if(typeof selector!=="string"||!/^\*[0-9a-f]+$/i.test(selector)||!target?.rows.some(r=>r[".id"]===selector))reasons.push("Exact existing RouterOS .id required");
    if(target?.rows.some(r=>r[".id"]===selector&&(yes(r.dynamic)||yes(r.invalid))))reasons.push("Dynamic or invalid target requires local administrator review");
  }else {
    if(Object.hasOwn(attributes,".id")||Object.hasOwn(attributes,"numbers"))reasons.push("Add must not include an existing-object selector");
    if(typeof attributes.name==="string"&&target?.rows.some(r=>r.name===attributes.name))reasons.push("Duplicate name in target menu");
    if(menu==="/ip/firewall/address-list"&&target?.rows.some(r=>r.list===attributes.list&&r.address===attributes.address))reasons.push("Duplicate address-list entry");
  }
  if(selected[0]==="queues"&&typeof attributes.queue==="string"){
    const types=evidence.find(e=>e.menu==="/queue/type")?.rows??[];
    for(const q of attributes.queue.split("/"))if(!types.some(r=>r.name===q))reasons.push("Queue type not verified: "+q);
  }
  const automation=await scanAutomation(reader,limit,router.major,sourceAllowed());
  if(!automation.source_inventory_complete)warnings.push("Automation source inventory incomplete; inspect relevant triggers and avoid claiming automation behavior is verified.");
  if(automation.possible_write_menus.includes(menu))warnings.push("Automation may modify the target menu: "+menu+". Trace the actual object and avoid changes that will be overwritten.");
  if(automation.unresolved)warnings.push("Nonempty automation has unresolved semantics; inspect relevant triggers and dependencies. No manual fingerprint approval is required.");
  const fingerprint=hash([key(config),router.name,router.version,router.board,command,Object.entries(attributes).sort(([a],[b])=>a.localeCompare(b)),evidence.map(e=>[e.menu,e.status,e.rows.map(stableRow)]),automation.review_fingerprint]);
  return {allowed:reasons.length===0,reasons,warnings,router,evidence,automation,fingerprint,
    note:"Exact target and material checks are mandatory; unrelated incomplete domains and lexical automation hints are warnings, not blanket denials. Verify any material dependency before writing. No guarantee of syntax, reachability or atomicity."};
}
export async function requireAuditForWrite(command:string,attributes:Attributes,config=loadConfig()){
  const result=await validateConfigChange(command,attributes,config);
  if(!result.allowed || !("fingerprint" in result) || !result.fingerprint)throw new Error("Audit gate blocked change: "+result.reasons.join("; "));
  return result.fingerprint;
}

export async function verifyAppliedChange(command:string,attributes:Attributes,config:RouterOsConfig,addedId?:string,reader=makeReader(config)){
  const menu=command.slice(0,command.lastIndexOf("/")),action=command.slice(command.lastIndexOf("/")+1);
  const s=Object.values(AUDIT_DOMAINS).flat().find(s=>s.menu===menu);
  if(!s)return {status:"UNVERIFIED",reason:"Menu outside audit catalog"};
  try{
    const evidence=await scan(reader,s,Math.min(config.maxRows,512),s.ros??0);
    if(evidence.status!=="VERIFIED")return {status:"UNVERIFIED",menu,reason:"Post-write read incomplete"};
    const selector = action === "add" && addedId && /^\*[0-9a-f]+$/i.test(addedId)
      ? addedId
      : attributes[".id"] ?? attributes.numbers;
    const matches = evidence.rows.filter(row => {
      if (selector !== undefined) return row[".id"] === selector;
      if (action !== "add") return false;
      if (typeof attributes.name === "string") return row.name === attributes.name;
      return menu === "/ip/firewall/address-list" && row.list === attributes.list && row.address === attributes.address;
    });
    if(action==="remove")return {status:matches.length===0?"OBSERVED_REMOVED":"UNVERIFIED",menu,observed_at:evidence.observed_at};
    if(matches.length!==1)return {status:"UNVERIFIED",menu,reason:"Exact unique object not observed"};
    const row=matches[0]!;
    if(action==="enable"||action==="disable")return {status:row.disabled!==undefined&&yes(row.disabled)===(action==="disable")?"OBSERVED_STATE":"UNVERIFIED",menu,observed_at:evidence.observed_at};
    const expected=Object.entries(attributes).filter(([k])=>k!==".id"&&k!=="numbers");
    const checked=expected.filter(([k,v])=>row[k]!==undefined&&String(row[k])===(typeof v==="boolean"?(v?"true":"false"):String(v))).map(([k])=>k);
    return {status:(action==="set"||action==="add")&&expected.length>0&&checked.length===expected.length?"OBSERVED_FIELDS":"PARTIAL",menu,observed_at:evidence.observed_at,matched_fields:checked,unverified_fields:expected.map(([k])=>k).filter(k=>!checked.includes(k)),note:"Immediate configuration read-back only; does not prove service health or persistence after automation cycle."};
  }catch{return {status:"UNVERIFIED",menu,reason:"Post-write read failed"};}
}
