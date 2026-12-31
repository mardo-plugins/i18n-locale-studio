import { inspectICU } from "./icu.js";

function displaySignature(sig) {
  return sig.map(v => v.name + " (" + v.types.join(", ") + ")").join(", ") || "none";
}

// The parser puts both names and types in canonical order. Compare directly
// without allocating a second, serialized representation of every signature.
function sameSignature(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x.name !== y.name || x.types.length !== y.types.length) return false;
    for (let j = 0; j < x.types.length; j++) if (x.types[j] !== y.types[j]) return false;
  }
  return true;
}

const plain = { valid:true, errors:[], signature:[], selectors:[] };

// Keep a small per-catalog cache of valid message patterns. A translated
// prefix has no effect on ICU syntax. Reparse errors with the original text
// so their UTF-16 offsets include any prefix, including astral characters.
function inspectMessage(text, patterns) {
  if (!/[{}%]/.test(text)) return plain;
  const start = text.search(/[{}%']/);
  const key = text.slice(start);
  const cached = patterns.get(key);
  if (cached) return cached;
  const parsed = inspectICU(text);
  if (text.includes("%")) {
    let position = 0;
    for (const match of text.matchAll(/%%|%(?:(\d+)\$)?[-+#]*\d*(?:\.\d+)?([diuoxXfFeEgGsc@])|%\((\w+)\)([dfs])/g)) {
      if (match[0] === "%%") continue;
      parsed.selectors.push("printf/" + (match[3] || match[1] || ++position) + "/" + (match[2] || match[4]));
    }
  }
  if (parsed.selectors.length>1) parsed.selectors = [...new Set(parsed.selectors)].sort();
  if (parsed.valid && patterns.size < 512) patterns.set(key,parsed);
  return parsed;
}

function prepareCatalog(catalog, asSource) {
  const patterns = new Map(), index = new Map(), issues = catalog.errors.map(e => ({ ...e, key: "" }));
  for (const entry of catalog.entries) {
    if (index.has(entry.key)) continue;
    let messages = entry.forms;
    if (asSource && catalog.format === "po") {
      // Source-language PO files often have blank msgstr fields. The message
      // IDs supply the reference signature in that case, never for a target.
      messages = entry.forms.map((text, i) => text.trim() ? text : (i && entry.plural !== undefined ? entry.plural : entry.id));
      if (entry.plural !== undefined && messages.length === 1) messages.push(entry.plural);
    }
    const forms = messages.map((text, i) => {
      const { valid, signature, errors, selectors } = inspectMessage(text, patterns);
      for (const error of errors) {
        issues.push({ code: "icu-" + error.code, key: entry.key,
          message: `${error.message} at offset ${error.offset}`, line: entry.formLines?.[i] || entry.line });
      }
      return { valid, text, signature, selectors };
    });
    index.set(entry.key, { entry, forms });
  }
  return { index, issues, nplurals: catalog.nplurals, format: catalog.format };
}

export function prepareSource(catalog) {
  return prepareCatalog(catalog, true);
}

export function auditLocale(source, target, locale, { identical = false, expansion, differences } = {}) {
  const base = source.index ? source : prepareSource(source);
  const dest = prepareCatalog(target, false);
  const issues = dest.issues.slice();
  const rtl = expansion !== undefined && /^(?:ar|he|fa|ur|ps|yi)(?:[-_]|$)/i.test(locale);
  const row = { locale, sourceKeyCount: base.index.size, translated: 0, missing: 0,
    missingKeys: 0, extra: 0, empty: 0, untranslated: 0, fuzzy: 0, mismatches: 0, invalid: 0, issues };
  for (const [key, expected] of base.index) {
    const actual = dest.index.get(key);
    if (!actual) {
      row.missingKeys++;
      issues.push({ code: "missing", key, message: "Key absent from target", line: null });
      continue;
    }
    const { entry, forms } = actual;
    const codes = new Set();
    function flag(code, message, i = 0) {
      if (!codes.has(code)) { codes.add(code); row[code]++; }
      issues.push({ code, key, message, line: entry.formLines?.[i] || entry.line });
    }
    // A malformed or ambiguous PO entry may still have nonempty forms.
    if (entry.invalid || expected.entry.invalid) flag("invalid", "Malformed or duplicate entry");
    if (entry.fuzzy) flag("fuzzy", "Needs translator review");
    const plural = expected.entry.plural !== undefined;
    if (plural !== (entry.plural !== undefined)) flag("mismatches", "Singular and plural entries differ");
    if (plural && forms.length < (dest.nplurals || 2)) flag("empty", "Missing plural forms");
    if (plural && dest.nplurals && forms.length > dest.nplurals) flag("invalid", "More forms than nplurals");
    for (let i = 0; i < forms.length; i++) {
      const translation = forms[i];
      const ref = expected.forms[Math.min(i, expected.forms.length - 1)];
      if (!translation.text.trim()) { flag("empty", `Empty translation in form ${i}`, i); continue; }
      if (!identical && (translation.text === ref.text || translation.text === (i ? entry.plural : entry.id)))
        flag("untranslated", `Unchanged source text in form ${i}`, i);
      if (!translation.valid || !ref.valid) {
        if (!codes.has("invalid")) {
          codes.add("invalid");
          row.invalid++;
          if (!ref.valid) issues.push({ code: "source-icu", key, message: "Invalid source message", line: null });
        }
      } else if (!sameSignature(translation.signature, ref.signature)) {
        flag("mismatches", `Expected ${displaySignature(ref.signature)}. Found ${displaySignature(translation.signature)} in form ${i}.`, i);
      } else if (ref.selectors.join("|") !== translation.selectors.join("|")) {
        flag("mismatches", "Check selectors, plural offsets or interpolation. Expected " +
          (ref.selectors.join(" · ") || "no fixed branches") + ", found " + (translation.selectors.join(" · ") || "none"), i);
      }
      // Layout hints should never change translated + missing.
      const hint = (code,message) => issues.push({code,key,line:entry.formLines?.[i] || entry.line,message});
      if (Number.isFinite(expansion) && expansion > 0) {
        const length = Array.from(translation.text).length, original = Array.from(ref.text).length;
        if (original && length > original * (1 + expansion / 100))
          hint("expansion", "Check fit · " + length + " characters versus " + original + " in source");
      }
      if (rtl && /[a-z]/i.test(translation.text) && !/[\u0590-\u08ff]/.test(translation.text))
        hint("rtl", "Check direction · no RTL script in this translation");
      else if (/[\u202a-\u202e]/.test(translation.text)) hint("rtl", "Review explicit bidirectional controls");
    }
    if (!codes.size) row.translated++;
  }
  for (const [key, { entry }] of dest.index) {
    if (!base.index.has(key)) {
      row.extra++;
      issues.push({ code: "extra", key, line: entry.line, message: "Orphan key outside the source catalog" });
    }
  }
  // Categories may overlap, but each source key contributes exactly once.
  row.missing = row.sourceKeyCount - row.translated;
  row.percent = row.sourceKeyCount ? 100 * row.translated / row.sourceKeyCount : 100;
  if (differences) {
    const keys = new Map();
    for (const issue of issues) {
      if (!base.index.has(issue.key) && !dest.index.has(issue.key)) continue;
      if (!keys.has(issue.key)) keys.set(issue.key, new Set());
      keys.get(issue.key).add(issue.code);
    }
    for (const [key,codes] of keys) {
      const a = base.index.get(key), b = dest.index.get(key);
      const count = (a || b).entry.plural === undefined ? 1 : Math.max(dest.nplurals || 2,b?.forms.length || 0);
      for (let form = 0; form < count; form++) differences.push({
        locale,key,form,codes:[...codes].join(" "),source:a?.forms[Math.min(form,a.forms.length-1)]?.text ?? "",
        target:b?.forms[form]?.text ?? "",context:b?.entry.context ?? a?.entry.context ?? "",
        line:b?.entry.formLines?.[form] || b?.entry.line || ""
      });
    }
  }
  return row;
}

export function auditLocales(sourceLocale, source, targets, options) {
  const base = prepareSource(source);
  const rows = Object.entries(targets).map(([name, catalog]) => auditLocale(base, catalog, name, options));
  return { sourceLocale, sourceKeyCount: base.index.size, issues: base.issues, rows };
}
