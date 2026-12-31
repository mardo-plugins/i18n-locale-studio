import { xml } from "./xml.js";

const keyName = d => d.key.includes("\x04") ? d.key.slice(d.key.indexOf("\x04")+1) : d.key;
function csvCell(input) {
  const text=String(input);
  const safe=/^[ \t\r\n]*[=+\-@]|^[\t\r\n]/.test(text) ? "'"+text : text;
  return '"' + safe.replace(/"/g,'""') + '"';
}
export function renderDiff(report,kind) {
  if (report.readFailure) throw Error("Resolve unreadable or malformed catalogs before exporting a diff.");
  const rows=report.differences;
  if (!rows.length) return "";
  if (kind==="csv") {
    const out=["sourceLocale,locale,key,context,form,source,target,findings,line"];
    for(const d of rows) out.push([report.sourceLocale,d.locale,keyName(d),d.context,d.form,d.source,d.target,d.codes,d.line].map(csvCell).join(","));
    return out.join("\r\n")+"\r\n";
  }
  const out=['<?xml version="1.0" encoding="UTF-8"?>','<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">'];
  let last=null,index=0;
  for(const d of rows){
    if(last!==d.locale){
      if(last!==null) out.push("</body></file>");
      last=d.locale;
      out.push('<file original="'+xml(d.locale)+'" datatype="plaintext" source-language="'+xml(report.sourceLocale)+
        '" target-language="'+xml(d.locale)+'"><body>');
    }
    out.push('<trans-unit xml:space="preserve" id="u'+(++index)+'" resname="'+xml(keyName(d))+'"><source>'+xml(d.source)+
      '</source><target state="needs-translation">'+xml(d.target)+'</target><note>'+xml(d.context ? d.context+' · ' : '')+
      'form '+d.form+' · '+xml(d.codes)+'</note></trans-unit>');
  }
  out.push("</body></file>","</xliff>");
  return out.join("\n");
}
