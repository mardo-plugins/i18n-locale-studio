import { parseJSON, serializeJSON } from "./json.js";
import { blocks } from "./markdown.js";
import { parsePO, serializePO } from "./po.js";

const order = (a,b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
const failure = (format,message,line=1) => ({format,entries:[],errors:[{code:format,message,line}]});

// Mapping-only YAML. Keep source slices with each node so sorting moves notes,
// inline comments and block scalar bytes with their key, without re-emitting YAML.
function scalar(raw, key=false) {
  if (raw.startsWith('"')) return JSON.parse(raw);
  if (raw.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(raw)) throw Error("Unclosed single quote");
    return raw.slice(1,-1).replace(/''/g,"'");
  }
  if (!raw || /^[&*!%[\]{}|>@\x60]/.test(raw) || /^-(?: |$)/.test(raw) || /: /.test(raw) ||
      (!key && /^(?:true|false|null|~|[-+]?\d+(?:\.\d+)?)$/i.test(raw)))
    throw Error("Use a string mapping. Quote special values and ICU messages.");
  return raw;
}
function yaml(text) {
  const rows=text.split("\n"), entries=[], seen=new Set(), groups=new Set();
  const trailing=text.endsWith("\n");
  if(trailing) rows.pop();
  let at=0, prefix=[], suffix=[];
  if (rows[0]?.trim()==="---") prefix.push(rows[at++]);
  const root={indent:-1,path:[],children:[]}, stack=[root];
  let notes=[];
  try {
    while (at<rows.length) {
      const line=at+1, row=rows[at++];
      if (/^ *(?:#.*)?$/.test(row)) {notes.push(row);continue;}
      if (row==="..." && rows.slice(at).every(s=>!s.trim())) {suffix=[...notes,row,...rows.slice(at)];notes=[];break;}
      const m=/^( *)("(?:\\.|[^"\\])*"|'(?:[^']|'')*'|[^"'\s:][^:]*):(?=[ \t]|$)/.exec(row);
      if (!m || /^ *\t/.test(row)) throw Error("Expected a space-indented key and colon");
      const indent=m[1].length, key=scalar(m[2].trim(),true);
      while (stack.at(-1).indent>=indent) stack.pop();
      const parent=stack.at(-1);
      if (parent.children.length && parent.children[0].indent!==indent) throw Error("Inconsistent indentation");
      if (stack.length>64) throw Error("Nesting exceeds 64 levels");
      const path=[...parent.path,key], dotted=path.join(".");
      if(seen.has(dotted)) throw Error("Duplicate or ambiguous path "+dotted);
      seen.add(dotted);
      const node={key,indent,path,children:[],rows:[...notes,row]};
      parent.children.push(node); notes=[];
      let raw=row.slice(m[0].length).trim();
      if (/^["']/.test(raw)) {
        const quote=/^(?:"(?:\\.|[^"\\])*"|'(?:[^']|'')*')(?=[ \t]+#|$)/.exec(raw);
        if (!quote) throw Error("Check quotes for "+dotted);
        raw=quote[0];
      } else raw=raw.replace(/(?:^|[ \t])#.*/,"").trimEnd();
      if (!raw) { stack.push(node);groups.add(node);continue; }
      let value;
      if (/^[|>]-?$/.test(raw)) {
        let margin;
        const body=[];
        while (at<rows.length) {
          const next=rows[at], spaces=next.length-next.trimStart().length;
          if (next.trim()) {
            if (spaces<=indent) break;
            margin??=spaces;
            if (spaces<margin) throw Error("Invalid block indentation");
          }
          node.rows.push(rows[at++]);
          body.push(next.slice(margin||0));
        }
        while (body.at(-1)==="") body.pop();
        value=body.join("\n");
        if (raw[0]===">") value=value.replace(/([^\n])\n(?=[^\n])/g,"$1 ");
        if (!raw.endsWith("-") && value) value+="\n";
      } else value=scalar(raw);
      entries.push({key:dotted,path,forms:[value],line});
    }
    for (const g of groups) if(!g.children.length) throw Error("Quote an empty string at "+g.path.join("."));
    const out=prefix.slice();
    function sorted(parent) {
      for(const node of parent.children.sort(order)) {
        for(const row of node.rows)out.push(row);
        sorted(node);
      }
    }
    sorted(root);
    return {format:"yaml",entries,errors:[],normalized:out.concat(notes,suffix).join("\n")+(trailing?"\n":"")};
  } catch(e) {return failure("yaml",e.message,Math.max(1,at));}
}

export function parseCatalog(file, input) {
  const text=input.replace(/^\uFEFF/,"");
  let ext=file.split(".").pop().toLowerCase(), body=text, before="",after="",offset=0;
  if (ext==="md" || ext==="markdown") {
    let catalog;
    for (const row of blocks(text)) {
      if (!row.mark || !/^(?:json|ya?ml|po)$/.test(row.kind)) continue;
      if (row.end===null) return failure("markdown","Unclosed catalog fence.",row.line);
      if (catalog) return failure("markdown","Use one fenced JSON, YAML or PO catalog per Markdown file.",row.line);
      catalog=row;
    }
    if (!catalog) return failure("markdown","Use one fenced JSON, YAML or PO catalog per Markdown file.");
    ext=catalog.kind;
    body=text.slice(catalog.start,catalog.end);
    before=text.slice(0,catalog.start);
    after=text.slice(catalog.end);
    offset=catalog.line;
  }
  const eol=body.includes("\r\n")?"\r\n":body.includes("\r")?"\r":"\n";
  body=body.replace(/\r\n?/g,"\n");
  const result=ext==="po"?parsePO(body):ext==="json"?parseJSON(body):yaml(body);
  if (offset) for(const record of [...result.entries,...result.errors]){
    record.line+=offset;
    if(record.formLines) record.formLines=record.formLines.map(line=>line+offset);
  }
  return {...result,before,after,eol};
}

export function normalizeCatalog(file,input) {
  const catalog=parseCatalog(file,input);
  if (catalog.errors.length) throw Error(catalog.errors[0].message);
  catalog.entries.sort(order);
  let body=catalog.normalized;
  if(catalog.format==="po") {
    catalog.entries.sort((a,b)=>a.id < b.id ? -1 : a.id > b.id ? 1 : order(a,b));
    body=serializePO(catalog);
  }
  if(catalog.format==="json"){
    const tree=JSON.parse(serializeJSON(catalog));
    // Sort by component so literal dotted keys and empty maps stay intact.
    body=JSON.stringify(tree,(_,v)=>v && typeof v==="object" ?
      Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v,2)+"\n";
  }
  const result=catalog.before+(catalog.eol==="\n"?body:body.replace(/\n/g,catalog.eol))+catalog.after;
  const check=parseCatalog(file,result);
  const semantics=c=>c.entries.slice().sort(order).map(e=>[e.key,e.forms,e.flags,e.plural]);
  if(check.errors.length || JSON.stringify(semantics(check))!==JSON.stringify(semantics(catalog)))
    throw Error("Sort would change translation data");
  return (input.startsWith("\uFEFF")?"\uFEFF":"")+result;
}
