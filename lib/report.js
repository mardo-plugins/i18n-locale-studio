import { xml, clip } from "./xml.js";

const themes = {
  light: { bg: "#f4f6fb", panel: "#ffffff", ink: "#15253e", muted: "#50617e", track: "#e3e8f3",
    accent: "#4c50cb", good: "#08795e", warm: "#a75609", soft: "#e8e9ff" },
  dark: { bg: "#101925", panel: "#192639", ink: "#f5f7fe", muted: "#adbed6", track: "#30415b",
    accent: "#aaa9ff", good: "#61dec0", warm: "#ffbf72", soft: "#32335c" }
};
// Preserve the distinction between nearly complete and fully translated.
const percent = value => value === 100 ? "100%" : Math.min(99.9, value).toFixed(1) + "%";
const counted = (n, noun) => n + " " + noun + (n === 1 ? "" : "s");

function cell(value) {
  return xml(value).replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
}

export function renderMarkdown(report) {
  const { sourceLocale, sourceKeyCount, issues, rows } = report;
  const lines = ["## Translation coverage", "",
    `Source **${cell(sourceLocale)}** · ${counted(sourceKeyCount, "key")} · ${counted(issues.length, "source finding")}`, "",
    "| Locale | Coverage | Translated | Missing | Absent | Empty | Unchanged | Fuzzy | Mismatch | Invalid | Extra |",
    "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"];
  for (const r of rows) {
    lines.push("| " + [cell(r.locale), percent(r.percent), r.translated, r.missing, r.missingKeys, r.empty,
      r.untranslated, r.fuzzy, r.mismatches, r.invalid, r.extra].join(" | ") + " |");
  }
  lines.push("", "Missing includes absent keys and incomplete translations. Reason counts can overlap. Extra keys do not affect coverage.");
  if (issues.length || rows.some(row => row.issues.length)) {
    lines.push("", "### Findings", "", "| Locale | Key | Finding | Details |", "| :--- | :--- | :--- | :--- |");
    for (const r of [{ locale: sourceLocale, issues }, ...rows]) {
      for (const d of r.issues)
        lines.push("| " + [r.locale, d.key.replace(/\x04/g, " · "), d.code, d.message].map(cell).join(" | ") + " |");
    }
  }
  return lines.join("\n") + "\n";
}

export function renderDashboard(report, theme = "light") {
  const t = theme === "dark" ? themes.dark : themes.light;
  const { rows, sourceLocale, sourceKeyCount } = report;
  const height = 205 + Math.max(1, rows.length) * 58;
  const total = sourceKeyCount * rows.length;
  const complete = rows.reduce((sum, r) => sum + r.translated, 0);
  const overall = total ? percent(complete * 100 / total) : "—";
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="${height}" viewBox="0 0 820 ${height}" role="img" font-family="Helvetica Neue,Arial,sans-serif">`,
    `<title>Translation coverage · ${xml(sourceLocale)} · ${complete} of ${total} complete</title>`,
    `<rect width="820" height="${height}" rx="18" fill="${t.bg}"/>`,
    `<rect x="26" y="24" width="5" height="53" rx="2.5" fill="${t.accent}"/>`,
    `<text x="46" y="45" fill="${t.ink}" font-weight="700" font-size="24">Translation coverage</text>`,
    `<text x="46" y="71" fill="${t.muted}" font-size="14">${clip(sourceLocale, 23)} source  ·  ${counted(sourceKeyCount, "key")}  ·  ${counted(rows.length, "target")}</text>`,
    `<rect x="652" y="22" width="142" height="59" rx="13" fill="${t.soft}"/>`,
    `<text x="723" y="49" text-anchor="middle" fill="${t.accent}" font-weight="700" font-size="23">${overall}</text>`,
    `<text x="723" y="68" text-anchor="middle" fill="${t.accent}" font-weight="600" font-size="10" letter-spacing="1">OVERALL</text>`,
    `<rect x="22" y="102" width="776" height="${height - 153}" rx="12" fill="${t.panel}"/>`
  ];
  for (const [label, x] of [["LOCALE", 40], ["COVERAGE", 186], ["TRANSLATED", 565], ["MISSING", 685], ["EXTRA", 772]]) {
    parts.push(`<text x="${x}" y="130" font-size="11" fill="${t.muted}" font-weight="700" letter-spacing="1" text-anchor="${x < 200 ? "start" : "end"}">${label}</text>`);
  }
  rows.forEach((r, i) => {
    const y = 148 + i * 58, color = !r.missing ? t.good : r.percent < 50 ? t.warm : t.accent;
    parts.push(`<g transform="translate(0 ${y})"><title>${xml(r.locale)} · ${r.translated} of ${sourceKeyCount} · ${r.issues.length} findings</title>`,
      `<path d="M40 -4 H778" stroke="${t.track}"/>`,
      `<text x="40" y="30" fill="${t.ink}" font-size="15" font-family="Menlo,monospace" font-weight="600">${clip(r.locale, 13)}</text>`,
      `<rect x="186" y="19" width="178" height="11" rx="5.5" fill="${t.track}"/>`,
      `<rect x="186" y="19" width="${(178 * r.percent / 100).toFixed(2)}" height="11" rx="5.5" fill="${color}"/>`,
      `<text x="430" y="30" fill="${color}" font-size="15" text-anchor="end" font-weight="700">${percent(r.percent)}</text>`);
    for (const [x, value, ink] of [[565, r.translated, t.ink], [685, r.missing, r.missing ? t.warm : t.muted], [772, r.extra, t.muted]])
      parts.push(`<text x="${x}" y="30" text-anchor="end" font-size="15" fill="${ink}">${value}</text>`);
    parts.push("</g>");
  });
  if (!rows.length) parts.push(`<text x="40" y="178" fill="${t.muted}" font-size="14">No target locales found.</text>`);
  const targetIssues = rows.reduce((s, r) => s + r.issues.length, 0);
  parts.push(`<text x="28" y="${height - 21}" font-size="12" fill="${t.muted}">Missing includes absent and incomplete keys  ·  ${counted(report.issues.length, "source finding")}  ·  ${counted(targetIssues, "target finding")}</text></svg>`);
  return parts.join("");
}
