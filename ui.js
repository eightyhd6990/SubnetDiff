"use strict";
(() => {
const $ = id => document.getElementById(id);
const el = (tag,value,css) => {
  const x = document.createElement(tag);
  if (value !== undefined) x.textContent = value;
  if (css) x.className = css;
  return x;
};
const compact = s => s.length > 17 ? s.slice(0,8) + "…" + s.slice(-6) : s;
const int = v => v.toLocaleString("en-US");
const dec = v => v.toLocaleString("en-US",{maximumFractionDigits:9});
const alpha = n => (n < 0 ? "−" : "") + int(Math.trunc(Math.abs(n)/1e9)) +
  ("." + String(Math.abs(n)%1e9).padStart(9,"0")).replace(/0+$/,"").replace(/\.$/,"");
const signed = (n,f) => n == null ? "—" : (n>0 ? "+" : "") + f(n);
const display = {left:"Left",joined:"Joined",moved:"Moved",inactive:"Now inactive",reactivated:"Now active",metrics:"Metrics",unchanged:"Unchanged"};
const priority = {left:1,joined:2,moved:3,inactive:4,reactivated:5,metrics:6,unchanged:7};
const sameSlot = (a,b) => a && b && a.hotkey === b.hotkey;
const pill = (text,type) => el("span",text,"pill "+type);
let report, selected, slots, byKey, ordered, page = 0;
const PAGE_SIZE = 12;
function inspect(uid) {
  selected = uid;
  for (const node of $("grid").children) node.setAttribute("aria-pressed", String(node.dataset.uid===String(uid)));
  const {a,b} = slots.get(uid);
  const reused = a && b && !sameSlot(a,b);
  const result = reused ? "New occupant" : !a ? "Slot added" : !b ? "Slot removed" : "Same hotkey";
  const title = el("div",undefined,"slotline");
  title.append(el("span","UID " + uid),pill(result,reused?"reused":"good"));
  const flow = el("div",undefined,"route");
  for (const [i,r] of [a,b].entries()) {
    if(i) flow.append(el("strong","→"));
    const pane = el("div"), name = el("b",r ? compact(r.hotkey) : "Empty");
    if(r) name.title = r.hotkey;
    pane.append(el("small",i ? "Later" : "Earlier"),name,el("span",r ? alpha(r.emission)+" α" : "—"));
    flow.append(pane);
  }
  let msg;
  if (reused) {
    const dest = byKey.get(a.hotkey).after, orig = byKey.get(b.hotkey).before;
    const delta = a.emission ? ((b.emission-a.emission)/a.emission * 100) : null;
    const naive = delta == null ? "The occupant changed." : "Comparing by UID gives a " + Math.abs(delta).toFixed(1) + "% " + (delta < 0 ? "drop" : delta > 0 ? "rise" : "change") + ".";
    msg = naive + " " + (dest ? "The earlier key moved to UID "+dest.uid+"." : "The earlier key left.") +
      (orig ? " The later key came from UID "+orig.uid+"." : " A new key joined.") + " Compare each key separately.";
  } else if (a && b) {
    msg = "Same hotkey at both blocks. Emission changed by " + signed(b.emission-a.emission,alpha) +
      " α. The active flag " + (a.active===b.active ? "stayed "+String(a.active) : "changed to "+String(b.active)) + ".";
  } else {
    msg = "This UID is present at one endpoint only. Check hotkey history for a move.";
  }
  $("detail").replaceChildren(title,flow,el("p",msg));
  table();
}
function table() {
  const search = $("search").value.toLowerCase().trim(), f = $("filter").value;
  const rows = ordered.filter(row => {
    const has = s => row.flags.includes(s);
    const wanted = f==="all" || has(f) || (f==="members" && (has("left")||has("joined"))) ||
      (f==="active" && (has("inactive")||has("reactivated")));
    return wanted && (!search || row.hotkey.toLowerCase().includes(search) ||
      [row.before,row.after].some(n=>n && String(n.uid)===search));
  });
  const pages = Math.max(1,Math.ceil(rows.length/PAGE_SIZE));
  page = Math.min(pages-1,Math.max(0,page));
  $("prev").disabled = page===0; $("next").disabled = page===pages-1;
  $("pages").textContent = (page+1)+" / "+pages;
  $("shown").textContent = int(rows.length)+" of "+int(ordered.length)+" hotkeys";
  $("rows").replaceChildren();
  const pair = (a,b) => a === b ? String(a) : (a ?? "—") + " → " + (b ?? "—");
  for (const row of rows.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE)) {
    const {before:a,after:b,delta:d,hotkey:key} = row;
    const tr = el("tr");
    if (a?.uid===selected || b?.uid===selected) tr.className="selected";
    const first = el("td");
    if(key.length>17) {
      const details = el("details");
      details.append(el("summary",compact(key)),el("span",key)); first.append(details);
    } else first.textContent=key;
    const state = el("td");
    for(const flag of row.flags) if(flag!=="metrics" || row.flags.length===1) state.append(pill(display[flag],flag));
    const active = n => n ? n.active ? "Yes" : "No" : null;
    const color = n => n>0 ? "positive" : n<0 ? "negative" : "";
    tr.append(first,el("td",pair(a?.uid,b?.uid)),state,el("td",pair(active(a),active(b))),
      el("td",pair(a ? alpha(a.emission) : null,b ? alpha(b.emission) : null)),
      el("td",signed(d?.emission,alpha),color(d?.emission)),el("td",signed(d?.incentive,dec),color(d?.incentive)));
    $("rows").append(tr);
  }
  if(!rows.length) { const tr=el("tr"), td=el("td","No matches. Try another filter or search term."); td.colSpan=7;tr.append(td);$("rows").append(tr); }
}
function render(data,demo=false) {
  report=data;
  const c=data.counts;
  $("search").value=""; $("filter").value="all"; page=0;
  $("source").textContent = (demo ? "Simulated example" : "Local snapshots") + "    /    " + data.network;
  $("heading").textContent="Subnet "+data.netuid+" · Identity changes";
  $("blocks").textContent="Block "+int(data.from)+" → "+int(data.to);
  $("stats").replaceChildren();
  for (const [title,n,sub] of [
    ["Reassigned UIDs",int(c.reused),"Different keys in one slot"],
    ["Retained hotkeys",int(c.retained),int(c.moved)+" moved between slots"],
    ["Joined / left",int(c.joined)+" / "+int(c.left),int(c.sizeAfter)+" keys at the later block"],
    ["Active flag",int(c.activeBefore)+" → "+int(c.activeAfter),int(c.reactivated)+" turned on · "+int(c.inactive)+" turned off"]]) {
    const x=el("div",undefined,"metric"); x.append(el("span",title),el("strong",n),el("small",sub)); $("stats").append(x);
  }
  slots=new Map(); byKey = new Map(data.changes.map(r=>[r.hotkey,r]));
  for(const {before:a,after:b} of data.changes) {
    if(a) slots.set(a.uid,{...slots.get(a.uid),a});
    if(b) slots.set(b.uid,{...slots.get(b.uid),b});
  }
  ordered = [...data.changes].sort((a,b)=>priority[a.flags[0]]-priority[b.flags[0]] ||
    Math.abs(b.delta?.emission??0)-Math.abs(a.delta?.emission??0));
  const ids=[...slots.keys()].sort((a,b)=>a-b);
  const first = [...data.reused].sort((a,b)=>Number(b.previousNowAt===null)-Number(a.previousNowAt===null) ||
    Math.abs(b.before.emission-b.after.emission)-Math.abs(a.before.emission-a.after.emission))[0]?.uid ??
    ordered[0].after?.uid ?? ordered[0].before.uid;
  $("grid").replaceChildren();
  $("slotsummary").textContent = int(ids.length)+" distinct UIDs";
  $("legend").textContent = "Amber shows reassignment. Green shows your selection.";
  const frag=document.createDocumentFragment();
  for (const id of ids) {
    const {a,b}=slots.get(id),changed=a&&b&&!sameSlot(a,b);
    const btn=el("button",String(id).padStart(2,"0"),changed?"changed":"");
    btn.setAttribute("aria-label","UID "+id+(changed?", changed occupant":""));
    btn.dataset.uid=String(id);
    frag.append(btn);
  }
  $("grid").append(frag);
  inspect(first);
  const marked = $("grid").querySelector('[aria-pressed="true"]');
  $("grid").scrollTop=marked.offsetTop-$("grid").firstElementChild.offsetTop-48;
}
$("grid").addEventListener("click",e=>{if(e.target.dataset.uid) inspect(Number(e.target.dataset.uid));});
$("search").oninput=$("filter").onchange=()=>{page=0;table();};
$("prev").onclick=()=>{page--;table();}; $("next").onclick=()=>{page++;table();};
$("open").onclick=()=>{$("error").textContent="";$("dialog").showModal();};
$("close").onclick=()=>$("dialog").close();
$("load").onsubmit=async e=>{
  e.preventDefault();
  const read=async id=>{
    const file=$(id).files[0];
    if(!file || file.size>16*1024*1024) throw new Error("Choose two files of at most 16 MiB each.");
    try {return JSON.parse(await file.text());}
    catch {throw new Error("Cannot read the "+id+" file. Choose UTF-8 JSON.");}
  };
  try {
    const [a,b]=await Promise.all([read("before"),read("after")]);
    const data=SubnetDiff.compare(a,b,$("chain").value);
    render(data);$("dialog").close();$("load").reset();
  } catch(err){$("error").textContent=err.message;}
};
$("save").onclick=()=>{
  const link=el("a");
  const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:"application/json"}));
  link.href=url;link.download="subnet-"+report.netuid+"-"+report.from+"-"+report.to+".json";
  link.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
};
$("demo").onclick=()=>render(SubnetDiff.compare(Demo.before,Demo.after),true);
$("demo").click();
})();
