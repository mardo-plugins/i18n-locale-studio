const object = () => Object.create(null);
const isObject = value => !!value && typeof value === "object" && !Array.isArray(value);
const error = (message, line = 1) => ({ code: "json", line, message });

function collect(root, locations) {
  const entries = [], emptyPaths = [], errors = [], seen = new Map();
  function walk(value, path, location, invalid = false) {
    invalid = invalid || !!location?.duplicate;
    const line = location?.line || 1;
    if (path.length > 128) { errors.push(error("Nesting exceeds 128 levels", line)); return; }
    if (isObject(value)) {
      const keys = Object.keys(value);
      if (!keys.length && path.length) emptyPaths.push(path);
      for (const k of keys) walk(value[k], path.length ? path.concat(k) : [k], location?.children?.get(k), invalid);
    } else if (typeof value === "string") {
      const name = path.length === 1 ? path[0] : path.join(".");
      if (seen.has(name)) {
        errors.push(error("Ambiguous dot path " + name, line));
        seen.get(name).invalid = invalid = true;
      }
      const entry = { key: name, forms: [value], path, line };
      if (invalid) entry.invalid = true;
      seen.set(name, entry);
      entries.push(entry);
    } else errors.push(error(`Expected a message string at “${path.join(".")}”`, line));
  }
  if (!isObject(root)) errors.push(error("Expected a JSON object of messages"));
  else walk(root, [], locations);
  return { format: "json", entries, emptyPaths, errors };
}

// JSON.parse validates the syntax. Locate keys independently so escaped keys,
// numeric ordering and repeated names in separate branches jump correctly.
export function parseJSON(source) {
  const text = source.replace(/^\uFEFF/, "");
  let root;
  try { root = JSON.parse(text); }
  catch (e) { return { format: "json", entries: [], emptyPaths: [], errors: [error(e.message)] }; }
  const locations = {}, stack = [], errors = [];
  const tokens = /"(?:[^"\\]|\\.)*"|[{}\n]/g;
  let token, location = locations, line = 1;
  while ((token = tokens.exec(text))) {
    const v = token[0];
    if (v === "\n") line++;
    else if (v === "{") {
      if (stack.length > 128) return { format: "json", entries: [], emptyPaths: [], errors: [error("Nesting exceeds 128 levels", line)] };
      location.children = new Map();
      stack.push(location.children);
    } else if (v === "}") stack.pop();
    else {
      let next = tokens.lastIndex;
      while (/\s/.test(text[next] || "")) next++;
      if (text[next] !== ":" || !stack.length) continue;
      const key = v.includes("\\") ? JSON.parse(v) : v.slice(1, -1);
      const siblings = stack[stack.length - 1];
      if (siblings.has(key)) errors.push(error("Duplicate key " + key, line));
      location = { line, duplicate: siblings.has(key) };
      siblings.set(key, location);
    }
  }
  const catalog = collect(root, locations);
  catalog.errors.push(...errors);
  return catalog;
}

function place(root, path, value) {
  let scope = root;
  for (const part of path.slice(0, -1)) {
    if (!(part in scope)) scope[part] = object();
    if (!isObject(scope[part])) throw new Error("Conflicting path " + path.join("."));
    scope = scope[part];
  }
  const last = path[path.length - 1];
  if (last in scope) throw new Error("Conflicting path " + path.join("."));
  scope[last] = value;
}

export function flatten(root) {
  const catalog = collect(root);
  if (catalog.errors.length) throw new Error(catalog.errors[0].message);
  const flat = object();
  for (const entry of catalog.entries) flat[entry.key] = entry.forms[0];
  return flat;
}

export function unflatten(flat) {
  const result = object();
  for (const [key, text] of Object.entries(flat)) place(result, key.split("."), text);
  return result;
}

export function serializeJSON(catalog, style = "original") {
  if (catalog.errors.length) throw new Error(catalog.errors[0].message);
  const result = object();
  for (const { key, forms, path } of catalog.entries) {
    const dest = style === "flat" ? [key] : style === "nested" ? key.split(".") : path;
    place(result, dest, forms[0]);
  }
  if (style === "original") for (const path of catalog.emptyPaths) place(result, path, object());
  return JSON.stringify(result, null, 2) + "\n";
}
