// Only top-level fences can contain a catalog. Count lines on the unmodified
// source so jumps and the exact bytes around a replacement survive mixed EOLs.
export function* blocks(text) {
  const rows = /([^\r\n]*)(?:\r\n?|\n|$)/g;
  let line = 0, front = false, fence;
  while (rows.lastIndex < text.length) {
    const row = rows.exec(text), body = row[1];
    line++;
    if (line === 1 && /^---[ \t]*$/.test(body)) { front = true; continue; }
    if (front) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(body)) front = false;
      continue;
    }
    if (fence) {
      const close = /^ {0,3}(\x60{3,}|~{3,})[ \t]*$/.exec(body);
      if (close && close[1].startsWith(fence.mark)) {
        yield { ...fence, end: row.index };
        fence = null;
      }
      continue;
    }
    if (/^ {0,3}>/.test(body)) continue;
    const open = /^ {0,3}(\x60{3,}|~{3,})/.exec(body);
    if (open) {
      const info = body.slice(open[0].length).trim();
      if (open[1][0] === '~' || !info.includes('\x60')) {
        fence = { mark:open[1], kind:info.toLowerCase(), start:rows.lastIndex, line };
        continue;
      }
    }
    yield { body };
  }
  if (fence) yield { ...fence, end: null };
}

export function usageProse(text) {
  const rows = [];
  for (const row of blocks(text.replace(/^\uFEFF/, ''))) rows.push(row.body || '');
  return rows.join('\n');
}
