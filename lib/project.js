import { parseCatalog } from "./catalog.js";
import { gettextSource } from "./po.js";
import { prepareSource, auditLocale } from "./audit.js";
import { usageProse } from "./markdown.js";

const localeName = /^[a-zA-Z]{2,3}(?:[-_][a-zA-Z0-9]{2,8})*$/;
const family = /\.(?:json|ya?ml|md|markdown)$/i;

function openBuffers(mardo, prefix) {
  const map=new Map();
  for(const editor of mardo.appInfo?.().editors || []) {
    const info=mardo.editorInfo({editor});
    if (info?.path?.startsWith(prefix)) map.set(info.path.slice(prefix.length),editor);
  }
  return map;
}

// Usage is a separate, explicit operation. Dynamic keys are never deletion
// evidence. Prefix matches protect t("foo." + id) and template literals.
async function usage(project, read, base, report, current) {
  if (!project) throw Error("Open a project for usage search.");
  const dirs=[""],used=new Set(),prefixes=new Set();
  let budget=2000000, files=0, partial=false, dynamic=false;
  while(dirs.length && !partial) {
    const dir=dirs.pop(), entries=await project.list({dir});
    if(!current()) return;
    if(!entries){partial=true;break;}
    for (const entry of entries) {
      if (entry.name.startsWith(".") || ["node_modules","dist","build","vendor"].includes(entry.name)) continue;
      const path=(dir?dir+"/":"")+entry.name;
      if(entry.symlink || entry.isSymbolicLink || entry.isSymlink || path.split("/").length>64) {partial=true;break;}
      if(entry.dir) {dirs.push(path);continue;}
      if(!/\.(?:[cm]?[jt]sx?|vue|svelte|html?|mdx?|swift|py|rb)$/i.test(path)) continue;
      if (++files>500 || entry.size>500000 || budget<=0){partial=true;break;}
      const text=await read(path);
      if(!current())return;
      if(text==null || (budget-=text.length)<0) {partial=true;break;}
      const source=/\.mdx?$/i.test(path)?usageProse(text):text;
      for(const m of source.matchAll(/(?:^|[^\w])(?:\$?t|translate|gettext|NSLocalizedString)\s*\(\s*/g)) {
        const pos=m.index+m[0].length;
        const arg=/^(["'\x60])([^"'\x60\r\n]{1,512})\1\s*([,)+]?)/.exec(source.slice(pos,pos+520));
        if(!arg){dynamic=true;continue;}
        const prefix=arg[2].split("$"+"{")[0];
        if(arg[3]==="+" || prefix!==arg[2]) {prefixes.add(prefix);dynamic=true;}
        else used.add(arg[2]);
      }
    }
  }
  const notice = message => report.issues.push({key:"",code:"usage",line:null,message});
  if (partial || !files) {notice("No unused verdict · partial or empty source scan");return;}
  if (dynamic) notice("Dynamic calls found. Review possible unused keys manually.");
  // Remove redundant descendants. The closest preceding prefix is then
  // the only possible match. Avoid building a Map for every input character.
  const roots=[];
  for(const p of [...prefixes].sort()) {
    if(!roots.length || !p.startsWith(roots.at(-1)))roots.push(p);
  }
  function covered(id) {
    let a=0,b=roots.length;
    while(a<b) {
      const i=(a+b)>>>1;
      if(roots[i]<=id) a=i+1;
      else b=i;
    }
    return a>0 && id.startsWith(roots[a-1]);
  }
  for (const [key,{entry}] of base.index) {
    const id=entry.id??key;
    if(!used.has(id) && !covered(id))
      report.issues.push({key,code:"possibly-unused",line:entry.line,message:"No literal use in "+files+" source files"});
  }
}

export async function inspectSiblings(mardo, doc, info, settings, current, command) {
  if (info.capped) return null;
  const root = info.root, prefix = root && (root.endsWith("/") ? root : root + "/");
  const path = info.path || "";
  const relative = prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path;
  const file = relative.split("/").pop(), folder = relative.slice(0, -file.length);
  const ext = file.slice(file.lastIndexOf("."));
  const active = file.slice(0, -ext.length), isPO = ext.toLowerCase() === ".po";
  let sourceLocale = typeof settings?.source === "string" && settings.source.trim() || "en";
  const project = root && !relative.startsWith("/") ? mardo.project({ root }) : null;
  const listing = project ? await project.list({ dir: folder.slice(0, -1) }) : null;
  if (!current()) return null;
  if (project && !listing) throw Error("Could not list the catalog folder.");
  const files = new Map([[active, file]]), collisions=new Set();
  const live=openBuffers(mardo,prefix), snapshots=[];
  const names=new Set((listing || []).filter(item=>!item.dir).map(item=>item.name));
  for(const name of live.keys()) if(name.startsWith(folder) && !name.slice(folder.length).includes("/")) names.add(name.slice(folder.length));
  for (const filename of [...names].sort()) {
    if (isPO ? !/\.po$/i.test(filename) : !family.test(filename)) continue;
    const name = filename.slice(0, filename.lastIndexOf("."));
    if (name!==sourceLocale && !localeName.test(name)) continue;
    if (files.has(name) && files.get(name)!==filename) {
      collisions.add(name);
      if(name===active || !filename.endsWith(ext)) continue;
    }
    files.set(name,filename);
  }
  async function readPath(key) {
    if(key===relative) return doc.readText({all:true});
    const editor=live.get(key);
    if(editor) {
      const metadata=mardo.editorInfo({editor}), handle=mardo.editor({editor});
      if(!metadata || metadata.capped || !handle || handle.length>1000000) return null;
      snapshots.push([editor,handle.version,metadata.path]);
      return handle.readText({all:true});
    }
    return project.read({path:key,range:"all"});
  }
  function fresh() {
    return current() && snapshots.every(([editor,version,path])=>{
      const info=mardo.editorInfo({editor});
      return info && !info.capped && info.path===path && mardo.editor({editor})?.version===version;
    });
  }
  let snapshot;
  async function read(name) {
    if (name===active && snapshot) return snapshot;
    const filename=files.get(name), text=await readPath(folder+filename);
    if(!current()) return null;
    if(text==null) throw Error("Cannot read "+filename);
    const catalog=parseCatalog(filename,text);
    if(name===active) snapshot=catalog;
    return catalog;
  }
  let source, template = false;
  if (files.has(sourceLocale)) source = await read(sourceLocale);
  else if (isPO) {
    const catalog=await read(active);
    if(!catalog)return null;
    source=gettextSource(catalog);
    sourceLocale="msgid";
    template=true;
  } else throw Error("Open a folder with "+sourceLocale+ext+" or set the source locale in Settings.");
  if(!source || !current())return null;
  const base=prepareSource(source), diff=["csv","xliff"].includes(command);
  const report={sourceLocale,sourceKeyCount:base.index.size,issues:base.issues,rows:[],
    readFailure:!!source.errors.length || !!collisions.size,differences:diff?[]:undefined};
  for(const key of collisions) report.issues.push({key,code:"ambiguous",line:null,message:"Multiple catalogs. Using "+files.get(key)});
  if(command==="usage") await usage(project,readPath,base,report,current);
  else for (const label of template ? [active] : [...files.keys()].sort()) {
    if (!template && label===sourceLocale)continue;
    let target;
    try { target=await read(label); }
    catch(e) {
      if (!current())return null;
      report.readFailure=true;
      report.issues.push({key:files.get(label),message:e.message,code:"read",line:null});
      continue;
    }
    if(!current() || !target)return null;
    if(target.errors.length)report.readFailure=true;
    report.rows.push(auditLocale(base,target,label,{identical:settings?.identical===true,
      expansion:Number.isFinite(settings?.expansion) && settings.expansion>=0 ? settings.expansion : 50,
      differences:report.differences}));
  }
  if (!fresh()) return null;
  const paths=new Map();
  for(const [name,filename] of files)paths.set(name,folder+filename);
  if(template)paths.set(sourceLocale,relative);
  return {report,paths,relative,fresh};
}
