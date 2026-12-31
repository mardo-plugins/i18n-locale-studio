// ICU MessageFormat 1. Keep the type of every use of a variable, irrespective
// of the selector or nesting depth in which the use appears.
const categories = new Set(["zero", "one", "two", "few", "many", "other"]);
const identifier = /^[\p{L}\p{N}\p{M}_]+$/u;
const exact = /^=-?(?:\d+(?:\.\d+)?|\.\d+)$/;

export function parseICU(source) {
  return parseMessage(source, true);
}

// Audits still parse every branch but can discard message bodies immediately.
// Evaluation uses the very same grammar with the tree enabled.
export function validateICU(source) {
  const { signature, errors, valid } = parseMessage(source, false);
  return { signature, errors, valid };
}

export function inspectICU(source) {
  const selectors = [];
  const parsed = parseMessage(source, false, selectors);
  return { ...parsed, selectors: selectors.sort() };
}

function parseMessage(source, buildTree, selectors) {
  const text = String(source);
  const errors = [], types = new Map();
  // Interpolation is an audit-only extension for simple catalogs. Recognize
  // it inside the lexer so ICU apostrophe literals can never invent fields.
  const template = selectors && text.includes("{{") && !/\{[^{}]*,/.test(text)
    ? /\{\{[ \t]*([\p{L}\p{N}\p{M}_.]+)[ \t]*\}\}/uy : null;
  let pos = 0, truncated = false;
  function report(code, message, at = pos) {
    if (errors.length === 32) {
      errors.push({ code:"limit", message:"Further ICU errors omitted", offset:at });
      truncated = true;
      pos = text.length;
      return;
    }
    if (truncated) return;
    errors.push({ code, message, offset: at });
  }
  function space() { while (pos < text.length && /\s/.test(text[pos])) pos++; }
  function word() {
    space();
    const start = pos;
    while (pos < text.length && !/[\s{},]/.test(text[pos])) pos++;
    const value = text.slice(start, pos);
    space();
    return value;
  }
  function quoted(pound) {
    pos++;
    if (text[pos] === "'") { pos++; return "'"; }
    if (text[pos] !== "{" && text[pos] !== "}" && !(pound && text[pos] === "#")) return "'";
    let value = "";
    while (pos < text.length) {
      const ch = text[pos++];
      if (ch !== "'") { if (buildTree) value += ch; }
      else if (text[pos] === "'") { if (buildTree) value += "'"; pos++; }
      else break;
    }
    return value;
  }
  function message(nested, pound, depth, scope) {
    const parts = buildTree ? [] : null;
    let buffer = "", sawPound = false;
    function flush() { if (buffer) { parts.push(buffer); buffer = ""; } }
    while (pos < text.length) {
      const ch = text[pos];
      if (ch === "}") {
        if (nested) break;
        report("brace", "Unexpected closing brace");
        pos++;
      } else if (ch === "{") {
        if (template && !nested) {
          template.lastIndex = pos;
          const match = template.exec(text);
          if (match) {
            selectors.push("i18next/" + match[1]);
            pos = template.lastIndex;
            continue;
          }
        }
        flush();
        const arg = argument(pound, depth + 1, scope);
        if (buildTree) parts.push(arg);
      } else if (ch === "#" && pound) {
        flush();
        if (buildTree) parts.push({ type: "pound" });
        if (selectors && !sawPound) { selectors.push(scope + "#"); sawPound = true; }
        pos++;
      } else if (ch === "'") {
        const value = quoted(pound);
        if (buildTree) buffer += value;
      } else { if (buildTree) buffer += ch; pos++; }
    }
    flush();
    return parts;
  }
  function close(at) {
    if (truncated) return;
    if (text[pos] === "}") pos++;
    else report("brace", "Unclosed argument or branch", at);
  }
  function argument(inheritedPound, depth, scope) {
    const at = pos++;
    if (depth > 64) {
      report("depth", "ICU nesting exceeds 64 levels", at);
      // The skipped suffix may contain all the closing braces and fallbacks.
      truncated = true;
      pos = text.length;
      return "";
    }
    const name = word();
    if (!identifier.test(name)) report("argument", "Invalid placeholder name", at);
    let type = "string";
    const typed = text[pos] === ",";
    if (typed) { pos++; type = word(); }
    if (!types.has(name)) types.set(name, new Set());
    types.get(name).add(type);
    if (scope) selectors.push(scope + name + ":" + type);
    const node = { name, type, at };
    const plural = type === "plural" || type === "selectordinal";
    if (plural || type === "select") {
      node.options = Object.create(null);
      node.offset = 0;
      if (text[pos] === ",") { pos++; space(); }
      else report("syntax", "Expected a comma before selectors");
      if (plural && text.startsWith("offset:", pos)) {
        pos += 7;
        const offset = word();
        if (!/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset))) report("offset", "Invalid plural offset");
        else node.offset = Number(offset);
      }
      while (pos < text.length && text[pos] !== "}") {
        const start = pos;
        const key = word();
        const numeric = plural && exact.test(key);
        const quantity = numeric ? Number(key.slice(1)) : NaN;
        const valid = plural ? categories.has(key) || (numeric && Math.abs(quantity) <= Number.MAX_SAFE_INTEGER)
          : identifier.test(key);
        if (!valid) report("selector", `Invalid ${type} selector “${key}”`, start);
        const selector = numeric ? "=" + quantity : key;
        if (selector in node.options) report("selector", `Duplicate selector “${key}”`, start);
        if (text[pos] !== "{") {
          report("syntax", "Expected a braced message after selector", start);
          if (pos === start) pos++;
          continue;
        }
        const open = pos++;
        // Preserve branch ownership while allowing different locale-specific
        // plural categories, reordered cases and repeated uses in a branch.
        const path = selectors ? scope + name + "[" + (plural && !numeric ? "*" : selector) + "]/" : "";
        node.options[selector] = message(true, plural || inheritedPound, depth, path);
        close(open);
        space();
      }
      if (!truncated && !("other" in node.options)) report("missing-other", `${type} requires an other branch`, at);
      // Plural categories vary by language. Exact quantities, offsets and
      // named select cases carry application meaning across locales.
      if (selectors) {
        const keys = Object.keys(node.options).filter(k => !plural || k.startsWith("=")).sort();
        if (node.offset || keys.length) selectors.push(scope + name + "/" + type + "/" + node.offset + "/" + keys.join(","));
      }
    } else {
      if (typed && !["number", "date", "time"].includes(type))
        report("type", `Unsupported argument type “${type}”`, at);
      if (text[pos] === ",") {
        const start = ++pos;
        while (pos < text.length && text[pos] !== "}" && text[pos] !== "{") pos++;
        node.style = text.slice(start, pos).trim();
        if (!node.style) report("style", "Expected a format style", start);
      }
    }
    close(at);
    return node;
  }
  const ast = message(false, false, 0, "");
  const signature = [...types.keys()].sort().map(name => ({ name, types: [...types.get(name)].sort() }));
  return { ast, signature, errors, valid: !errors.length };
}

function numberOptions(style, currency) {
  if (style === "integer") return { maximumFractionDigits: 0 };
  if (style === "percent") return { style: "percent" };
  if (style === "currency") return { style: "currency", currency };
  if (/^::currency\/[A-Z]{3}$/.test(style)) return { style: "currency", currency: style.slice(-3) };
  if (style) throw new Error("Unsupported number style " + style);
  return {};
}

export function formatICU(input, values = {}, options = {}) {
  const parsed = typeof input === "string" ? parseICU(input) : input;
  const errors = parsed.errors.slice();
  if (errors.length) return { text: "", errors };
  const { locale = "en", currency = "USD", timeZone = "UTC" } = options;
  const numbers = new Map(), rules = new Map(), dates = new Map();
  function number(n, style) {
    if (!numbers.has(style)) numbers.set(style, new Intl.NumberFormat(locale, numberOptions(style, currency)));
    return numbers.get(style).format(n);
  }
  function render(parts, pound) {
    let out = "";
    for (const node of parts) {
      if (typeof node === "string") { out += node; continue; }
      const { name, type, style, at } = node;
      try {
        if (type === "pound") { out += number(pound); continue; }
        if (!Object.prototype.hasOwnProperty.call(values, name) || values[name] == null) {
          errors.push({ code: "missing-value", message: "No value for " + name, offset: at });
          continue;
        }
        const value = values[name];
        if (type === "string") out += String(value);
        else if (type === "select") out += render(node.options[String(value)] || node.options.other, pound);
        else if (type === "date" || type === "time") {
          const key = type + "/" + (style || "medium");
          if (!dates.has(key)) dates.set(key, new Intl.DateTimeFormat(locale,
            { timeZone, [type + "Style"]: style || "medium" }));
          out += dates.get(key).format(new Date(value));
        } else {
          const n = Number(value);
          if (!Number.isFinite(n) || !(typeof value === "number" || (typeof value === "string" && value.trim())))
            throw new Error("Expected a finite number for " + name);
          if (type === "number") out += number(n, style);
          else {
            const adjusted = n - node.offset;
            let branch = node.options["=" + n];
            if (!branch) {
              if (!rules.has(type)) rules.set(type, new Intl.PluralRules(locale, {
                type: type === "selectordinal" ? "ordinal" : "cardinal"
              }));
              branch = node.options[rules.get(type).select(adjusted)] || node.options.other;
            }
            out += render(branch, adjusted);
          }
        }
      } catch (e) { errors.push({ code: "format", message: e.message, offset: at }); }
    }
    return out;
  }
  return { text: render(parsed.ast), errors };
}
