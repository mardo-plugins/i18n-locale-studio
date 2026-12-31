// GNU gettext uses U+0004 to distinguish contextual translations.
function decode(raw, line, problem) {
  if (!/^"(?:[^"\\]|\\.)*"$/.test(raw)) {
    problem("Expected a quoted PO string", line);
    return "";
  }
  const control = { n: "\n", r: "\r", t: "\t", v: "\v", b: "\b", f: "\f", a: "\x07", "\\": "\\", '"': '"', "'": "'", "?": "?" };
  return raw.slice(1, -1).replace(/\\(x[\da-fA-F]{1,2}|[0-7]{1,3}|u[\da-fA-F]{4}|.)/g, (_, esc) => {
    if (esc in control) return control[esc];
    if (esc.length > 1 && /^[ux]/.test(esc)) return String.fromCharCode(parseInt(esc.slice(1), 16));
    if (/^[0-7]/.test(esc)) return String.fromCharCode(parseInt(esc, 8));
    problem("Unknown escape \\" + esc, line);
    return "\\" + esc;
  });
}

export function parsePO(source) {
  const entries = [], errors = [], seen = new Map(), commentsOnly = [];
  const lines = source.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  let header = null, comments = [], record = null, field = "";
  const problem = (message, line) => errors.push({ code: "po", line, message });
  function finish() {
    field = "";
    if (!record) {
      if (comments.length) { commentsOnly.push(comments); comments = []; }
      return;
    }
    const { fields, line, errorStart } = record;
    record = null;
    const flags = comments.filter(c => c.startsWith("#,")).flatMap(c =>
      c.slice(2).split(",").map(s => s.trim()).filter(Boolean));
    const context = fields.msgctxt, id = fields.msgid, plural = fields.msgid_plural;
    const forms = [], formLines = [];
    const item = { id, context, plural, forms, formLines, comments, flags, fuzzy: flags.includes("fuzzy"), line };
    comments = [];
    if (id === undefined) { problem("Entry has no msgid", line); return; }
    item.key = context === undefined ? id : context + "\x04" + id;
    if (seen.has(item.key)) {
      seen.get(item.key).invalid = true;
      problem("Duplicate gettext key " + item.key, line);
    } else seen.set(item.key, item);
    for (const name of Object.keys(fields)) {
      if (!name.startsWith("msgstr")) continue;
      const index = name === "msgstr" ? 0 : Number(name.slice(7, -1));
      if ((plural === undefined) !== (name === "msgstr")) problem("Plural form and msgstr index disagree", line);
      if (index > 255) { problem("Invalid plural index", line); continue; }
      if (forms[index] !== undefined) {
        problem("Duplicate msgstr[" + index + "]", fields["@" + name]);
        continue;
      }
      forms[index] = fields[name];
      formLines[index] = fields["@" + name];
    }
    if (!forms.length) { problem("Entry has no msgstr", line); forms.push(""); }
    for (let i = 0; i < forms.length; i++) if (forms[i] == null) forms[i] = "";
    if (errors.length > errorStart) item.invalid = true;
    if (id === "" && context === undefined) header = item;
    else entries.push(item);
  }
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim(), line = i + 1;
    if (!raw) { finish(); continue; }
    if (raw[0] === "#") {
      if (record) finish();
      comments.push(raw);
      continue;
    }
    if (raw[0] === '"') {
      if (!record || !field) problem("Orphan PO continuation", line);
      else record.fields[field] += decode(raw, line, problem);
      continue;
    }
    const match = /^(msgctxt|msgid_plural|msgid|msgstr(?:\[\d+\])?)[ \t]+(\S.*)$/.exec(raw);
    if (!match) { problem("Unknown PO directive", line); field = ""; continue; }
    if (record && (match[1] === "msgctxt" || (match[1] === "msgid" && "msgid" in record.fields))) finish();
    if (!record) record = { line, fields: Object.create(null), errorStart: errors.length };
    field = match[1];
    if (field in record.fields) {
      problem("Duplicate " + field, line);
      field = "";
      continue;
    }
    record.fields[field] = decode(match[2], line, problem);
    record.fields["@" + field] = line;
  }
  finish();
  const metadata = header?.forms[0] || "";
  const pluralHeader = /^Plural-Forms:([^\r\n]*)/im.exec(metadata)?.[1] || "";
  const count = /(?:^|;)\s*nplurals\s*=([^;]*)/i.exec(pluralHeader)?.[1].trim();
  let nplurals = 0;
  if (count !== undefined) {
    if (/^\d+$/.test(count) && Number(count) > 0 && Number(count) <= 256) nplurals = Number(count);
    else problem("Invalid nplurals in header", header.line);
  }
  const language = /^Language:[ \t]*(\S+)/im.exec(metadata)?.[1] || "";
  return { format: "po", entries, errors, commentsOnly, header, language, nplurals };
}

function quote(value) {
  // Escape raw characters once. Replacing escape sequences in an already
  // quoted value corrupts literal text such as a backslash followed by u0001.
  return '"' + value.replace(/[\x00-\x1f"\\]/g, c => {
    const escaped = JSON.stringify(c).slice(1, -1);
    return escaped.startsWith("\\u") ? "\\" + c.charCodeAt(0).toString(8).padStart(3, "0") : escaped;
  }) + '"';
}
function fieldText(name, value) {
  if (!value.includes("\n")) return name + " " + quote(value);
  const chunks = value.match(/[^\n]*\n|[^\n]+$/g);
  return name + ' ""\n' + chunks.map(quote).join("\n");
}
export function serializePO(catalog) {
  if (catalog.errors.length) throw new Error(catalog.errors[0].message);
  const blocks = [];
  for (const entry of catalog.header ? [catalog.header, ...catalog.entries] : catalog.entries) {
    const lines = entry.comments.filter(s => !s.startsWith("#,"));
    const flags = entry.flags.filter(f => f !== "fuzzy" || entry.fuzzy);
    if (entry.fuzzy && !flags.includes("fuzzy")) flags.push("fuzzy");
    if (flags.length) lines.push("#, " + flags.join(", "));
    if (entry.context !== undefined) lines.push(fieldText("msgctxt", entry.context));
    lines.push(fieldText("msgid", entry.id));
    if (entry.plural !== undefined) {
      lines.push(fieldText("msgid_plural", entry.plural));
      entry.forms.forEach((text, i) => lines.push(fieldText(`msgstr[${i}]`, text)));
    } else lines.push(fieldText("msgstr", entry.forms[0]));
    blocks.push(lines.join("\n"));
  }
  for (const comments of catalog.commentsOnly) blocks.push(comments.join("\n"));
  return blocks.join("\n\n") + "\n";
}

// A standalone PO can serve as its own source template even without en.po.
export function gettextSource(catalog) {
  return { format: "po", errors: [], nplurals: 2, entries: catalog.entries.map(e => ({
    ...e, fuzzy: false, forms: e.plural === undefined ? [e.id] : [e.id, e.plural]
  })) };
}
