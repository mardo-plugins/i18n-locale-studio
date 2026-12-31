# i18n Locale Studio

Audit JSON, YAML, Markdown and GNU gettext PO catalogs, preview ICU messages and export translator handoffs. Version 1.0.0 requires Mardo 1.2.8+.

```sh
mardo plugin install mardo.i18n-locale-studio
```

For a local checkout, run `mardo plugin install ./i18n-locale-studio` from its parent directory.

## Use in Mardo

Open a catalog such as `locales/en.json`, invoke **View → Command Palette** (⇧⌘K) and type **Locales**. The **source locale** defaults to `en`. JSON, YAML and Markdown siblings can use different extensions. For example, keep `en.json`, `de.yaml`, `es.yml`, `fr.md`, `ja.json` and `ar.yaml` together. Use one file per locale in that folder. The active buffer and open siblings take precedence over saved text. Closed siblings have a 1 MiB read limit. Catalog commands stop above one million UTF-16 units in the active editor.

PO files form their own sibling group. A PO without a sibling source can use its own `msgid` and `msgid_plural` as a template. In Markdown, put one catalog in a fenced block tagged `json`, `yaml`, `yml` or `po`. The surrounding prose remains intact. The YAML subset supports nested string mappings, quoted keys, inline comments and literal or folded blocks. Quote ICU values beginning with a brace and strings that look like numbers or booleans. Lists, anchors, tags and flow collections are unsupported.

| Locales command | Result |
| --- | --- |
| Inspect coverage | Open the light or dark SVG dashboard. |
| Browse findings | Filter the first 1,000 issues, jump to active lines or preview a sibling file. Absent keys have no target line. |
| Copy Markdown report | Copy a coverage table and the full findings list. |
| Copy coverage SVG | Copy a standalone, script-free dashboard. |
| Preview selected ICU message | Select the message, optionally with JSON quotes, and enter a JSON object of sample values. |
| Find possibly unused source keys | Search the project for literal calls to `t`, `$t`, `translate`, `gettext` and `NSLocalizedString`. Review candidates without deleting anything. |
| Sort and normalize active catalog | Reorder keys in one undoable edit. Preserve YAML comments, PO flags and Markdown prose. A unique selection follows its text. |
| Copy translator CSV diff | Export keys with findings, their source and target text, locale, context, plural form and line. Formula-like cells get a protective apostrophe. |
| Copy translator XLIFF-lite diff | Export XML with a file group per target and a translation unit per affected form. |

Try selecting `{n, plural, =0 {No files} one {# file} other {# files for {user}}}` and entering `{"n":3,"user":"Ana"}`. In YAML, select the whole single-quoted scalar to decode YAML’s doubled apostrophes before ICU preview. In Markdown, use one top-level catalog fence. Quoted examples, front matter and catalog snippets inside longer fences are ignored.

## Reading coverage

**Translated + missing = unique source keys** for each target. A missing key is either absent or incomplete. Empty forms, fuzzy flags, unchanged text, invalid ICU and mismatched typed variables prevent completion. One key may have multiple findings. Extra keys stay outside the denominator. Enable **Count identical nonempty translations as complete** for invariant names and terms.

Check **Browse findings** before sharing a diff. Ambiguous filenames, unreadable siblings and malformed catalogs block the handoff. The XLIFF 1.2 subset is a review export. Import and full schema validation are outside its scope.

Fixed plural quantities, offsets and select labels must agree. The audit checks which variables and unquoted `#` markers belong to each fixed branch, so switching two variables between cases produces a finding. Plural categories can differ by language. The audit also recognizes simple i18next double braces outside typed ICU and common positional or named printf fields. **Preview** uses strict ICU. RTL hints and expansion above 50% are advisory. Set expansion to zero to disable length hints.

Usage search covers JS/TS, templates, Markdown, Swift, Python and Ruby, up to 500 files and two million UTF-16 units. It excludes hidden and dependency/build folders. Dynamic calls, comments and framework-specific namespaces can make literal matching inconclusive. An incomplete scan withholds unused-key suggestions.

## Local ES modules

- `lib/icu.js` exports `parseICU(text)`, `validateICU(text)` and `formatICU(textOrParseResult, values, { locale, timeZone, currency })`. Parsing returns an AST, a sorted signature of names and type sets, and diagnostics with UTF-16 offsets. Validation uses the same grammar without retaining the AST. Formatting returns `{text, errors}`. Nested select, cardinal and ordinal plural, exact selectors, offsets, apostrophe quoting and `#` use ICU MessageFormat 1 syntax. Built-in `Intl` supplies plural rules and date, time and number formats. Time defaults to UTC. Custom date patterns and general ICU skeletons are outside this subset.
- `lib/json.js` provides `parseJSON`, `serializeJSON`, `flatten` and `unflatten`. Original serialization preserves nested and literal dotted keys. Choose `"flat"` or `"nested"` for conversion. Arrays, non-string leaves and ambiguous paths produce diagnostics.
- `lib/po.js` provides `parsePO`, `serializePO` and `gettextSource`. Context distinguishes identical IDs. Headers, comments, flags and multiline text survive normalized serialization. Blank source translations inherit their reference signatures from the message IDs. Plural completeness uses `nplurals` when declared. The header formula is never executed.
- `auditLocales("en", source, { es, ja })` in `lib/audit.js` takes parsed catalogs. Pass the report to `renderMarkdown(report)` or `renderDashboard(report, "dark")` in `lib/report.js`.

## Verification and privacy

Run `npm test` and `npm run test:jsc` from this directory. They include 600 seeded JSON and PO cases, workflow parity and `test/critic-torture.test.mjs`. The edge benchmark parses and audits 20 catalogs of 3,000 ICU messages each, including one deliberate type mismatch per target, then renders the dashboard.

The Node edge suite checks its SVGs with `xmllint --noout --nonet`. Run `node test/xml.mjs` for 120 additional dashboards. On macOS, `node test/xml.mjs --suites` also captures and validates every dashboard from all three suites under both engines, including the actual JSC output. XML checks run outside the timed interval.

`files` enables sibling reads and previews. `clipboard` enables explicit exports. `edit` enables the explicit sort command. The plugin never saves a file, runs a shell or makes a network request. Run `node test/workflow-parity.test.mjs` for eight editor journeys, including Node/JSC XML comparison on macOS. MIT © 2026 Floof Logic LLC.
