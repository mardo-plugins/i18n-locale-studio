// i18n Locale Studio · read siblings on demand, retain only the active scene.
import { inspectSiblings } from "./lib/project.js";
import { parseICU, formatICU } from "./lib/icu.js";
import { renderDashboard, renderMarkdown } from "./lib/report.js";
import { xml, clip } from "./lib/xml.js";
import { normalizeCatalog } from "./lib/catalog.js";
import { renderDiff } from "./lib/exchange.js";

function selection(doc) {
  const [a,b] = doc.selection();
  return a <= b ? [a,b] : [b,a];
}

// Follow a unique selection or a caret inside a unique nearby fragment.
// If formatting removed that fragment, keep a valid UTF-16 position.
function remap(input, output, [a,b]) {
  if (a===0 && b===input.length) return [0,output.length];
  if (a===b && (a===0 || a===input.length)) return a ? [output.length,output.length] : [0,0];
  for (const radius of [0,2,4,12,40]) {
    const left=Math.max(0,a-radius), part=input.slice(left,b+radius);
    if (!part) continue;
    const at=output.indexOf(part);
    if (at>=0 && output.indexOf(part,at+1)<0) return [at+a-left,at+b-left];
  }
  function clamp(pos) {
    const p=Math.min(pos,output.length);
    return p && /[\udc00-\udfff]/.test(output[p]) ? p-1 : p;
  }
  return [clamp(a),clamp(b)];
}

export function onLoad({ mardo, doc, settings }) {
  let scene = [], generation = 0, version = -1, preview = null, fresh = null, alive = true;
  const lookup = () => mardo.editorInfo({ editor: doc.id });
  function clear() {
    generation++;
    scene = [];
    preview = null;
    fresh = null;
  }
  function modal(window, text) {
    scene = [{ id: "locale-" + generation, kind: "text", at: { window, place: "modal" }, text }];
  }
  function browse(window, result, usage) {
    const { report, paths, relative } = result;
    const choices = [];
    let count = 0;
    for (const group of [{ locale: report.sourceLocale, issues: report.issues }, ...report.rows]) {
      count += group.issues.length;
      for (const d of group.issues) {
        if (choices.length >= 1000) break;
        const path = paths.get(group.locale);
        choices.push({
          title: group.locale + " · " + (d.key.replace(/\x04/g, " / ") || "Catalog") + " · " + d.code,
          detail: (d.line ? "L" + d.line + " · " : "") + d.message,
          data: { path: path || "", active: path === relative, line: d.line }
        });
      }
    }
    if (!count) return modal(window, usage ? "No unused keys found in literal calls." :
      report.rows.length ? "No translation findings." : "No target catalogs found.");
    fresh = result.fresh;
    scene = [{ id: "locale-findings-" + generation, kind: "picker", mode: "filter", at: { window }, choices,
      placeholder: count > 1000 ? `First 1,000 of ${count} findings` : "Filter by locale, key or finding" }];
  }
  function startPreview(window) {
    const range = selection(doc);
    if (range[1]-range[0] > 32000) return modal(window,"Select one message under 32,000 characters.");
    let text = doc.readText({ range });
    const trimmed = text.trim();
    if (!trimmed) return modal(window, "Select an ICU message first.");
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      try { text = JSON.parse(trimmed); } catch { /* Raw message with literal quotes. */ }
    } else if (/\.ya?ml$/i.test(lookup().path || "") && /^'(?:[^']|'')*'$/.test(trimmed)) {
      text = trimmed.slice(1,-1).replace(/''/g,"'");
    }
    preview = parseICU(text);
    if (!preview.valid) return modal(window, preview.errors.map(d => `${d.message} at offset ${d.offset}`).join("\n"));
    const names = preview.signature.map(s => s.name + " (" + s.types.join(", ") + ")");
    scene = [{ id: "variables-" + generation, kind: "picker", at: { window }, mode: "prompt",
      placeholder: names.length ? "JSON values for " + names.join(", ") : "Enter {} to preview" }];
  }
  function sortActive(info, window) {
    const input = doc.readText({all:true}), range = selection(doc);
    const output = normalizeCatalog(info.path || "",input);
    if (input === output) return modal(window,"Catalog already sorted.");
    const anchor = remap(input,output,range);
    if (!doc.edit({range:[0,input.length],text:output})) return modal(window,"Enter Edit mode to sort this catalog.");
    doc.select({range:anchor,align:"nearest"});
    version = doc.version;
    modal(window,"Catalog sorted. Undo restores the original.");
  }
  async function command({ command, window, editor }) {
    const info = { ...lookup() };
    if (!alive || info.window !== window || (editor && editor !== doc.id)) return;
    if (info.capped) return clear();
    if (!["preview","sort","usage","issues","dashboard","markdown","svg","csv","xliff"].includes(command)) return;
    clear();
    version = doc.version;
    const turn = generation;
    const current = () => {
      if (turn !== generation || version !== doc.version) return false;
      const live = lookup();
      return live && !live.capped && live.window === window && live.path === info.path && live.root === info.root &&
        (scene.length || !info.focused || live.focused !== false);
    };
    try {
      if (command === "preview") { fresh=current; return startPreview(window); }
      if (doc.length > 1000000) return modal(window,"Split catalogs above one million characters.");
      if (command === "sort") return sortActive(info,window);
      const result = await inspectSiblings(mardo, doc, info, settings, current, command);
      if (!result || !result.fresh()) return;
      if (command === "issues" || command === "usage") return browse(window, result,command==="usage");
      const { report } = result;
      const diff = command==="csv" || command==="xliff";
      const text = diff ? renderDiff(report,command) : command === "markdown" ? renderMarkdown(report) : renderDashboard(report, settings?.theme);
      if (diff && !text) return modal(window,"No translation differences to export.");
      if (diff || command === "svg" || command === "markdown") {
        const ok = await mardo.clipboard({ mode: "write", text });
        if (current()) modal(window, ok ? (diff ? report.differences.length+" translator rows copied." : "Coverage report copied.") : "Could not copy report.");
        return;
      }
      const warnings = report.issues.slice(0, 2).map(e => `<div>${xml(e.key)} ${clip(e.message, 96)}</div>`).join("");
      scene = [{ id: "locale-" + turn, kind: "html", at: { window, place: "modal" },
        html: `<section style="font:13px -apple-system,sans-serif;color:var(--mardo-text);padding:12px">
        ${text.replace("<svg ", '<svg style="display:block;width:100%;height:auto;max-height:64vh" ')}
        ${warnings}<div style="margin-top:8px;color:var(--mardo-muted)">Use Browse findings to review translations by key.</div></section>` }];
    } catch (e) {
      if (current()) modal(window, "Locale inspection failed. " + e.message);
    }
  }
  async function pick({ id, cancelled, query, data, editor, window: eventWindow }) {
    if (scene[0]?.kind !== "picker" || scene[0].id !== id || (editor && editor !== doc.id) ||
        (eventWindow && eventWindow !== scene[0].at.window)) return;
    if (fresh && !fresh()) return clear();
    const message = preview;
    clear();
    const turn = generation, info = lookup();
    if (cancelled || !info || info.capped || version !== doc.version) return;
    const { window, root } = info;
    try {
      if (message) {
        const values = JSON.parse(query || "{}");
        if (!values || typeof values !== "object" || Array.isArray(values)) throw Error("Enter a JSON object.");
        const locale = (info.path || "").split("/").pop().split(".")[0].replace(/_/g, "-");
        const result = formatICU(message, values, { locale: /^[a-z]{2,3}(-|$)/i.test(locale) ? locale : "en" });
        modal(window, result.errors.length ? result.errors.map(e => e.message).join("\n") : result.text);
      } else if (data) {
        if (!data.line) return modal(window, "This finding has no target line. See the Markdown report for details.");
        if (data.active) doc.select({ range: doc.lineAt({ line: data.line - 1 }).range, align: "center" });
        else if (data.path && root) await mardo.previewFile({ root, window, path: data.path, line: data.line });
      }
    } catch (e) {
      if (turn === generation) modal(window, "Preview failed. " + e.message);
    }
  }
  return {
    on: { command, pick, settings: clear, files({root}) { if (lookup()?.root===root) clear(); },
      editorChanged({editor}) { if ((editor && editor !== doc.id) || (scene.length && fresh && !fresh())) clear(); },
      dismiss({ id }) { if (id === scene[0]?.id) clear(); },
      pause() { if (doc.version !== version) clear(); } },
    onRender() { return scene; },
    onUnload() { alive = false; clear(); }
  };
}
