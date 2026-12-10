// A change's blast radius, from the code itself (Evolution v1, plan docs/plans/2026-11-12-rupert-maintains-himself.md 2.1).
//
// Which surfaces can a change reach? Every model call in Life goes through `lensCall(<surface>, …)`, and the surface is
// named in the code: a literal ('life.morning-brief-v3') or a constant (MINER_SURFACE). A changed file reaches a surface
// when the file holding that call imports it, directly or through other files. So the blast is: the changed files, every
// file that imports them (transitively), and the surfaces of the lens calls in those files.
//
// This is the import-graph walk (draft 1 of 2.1). It over-counts: a file that imports gather.ts is counted whether or
// not the change can reach its call. That errs toward a higher tier, never a lower one. Holonograph's AST taint walk is
// the planned replacement (phase B). Anything it can't follow (an import it can't resolve, a call whose surface it can't
// read) is reported as unfollowable, which raises the tier instead of being ignored.
//
// Pure: files in (path → text), blast out. It reads the PR's code as text and never runs it.
'use strict';

const path = require('path').posix;

/** A surface id: `<agent>.<name>-v<n>`, or a judge `<agent>.<name>.<dimension>-v<n>`. */
const SURFACE_ID = /['"`]((?:life|pm|pr|otto|dev|bzd)\.[a-z0-9-]+(?:\.[a-z0-9-]+)?-v\d+)['"`]/g;
const SOURCE_ROOT = 'functions/src/';

/**
 * The text with comments blanked (newlines kept, so line numbers hold). Strings are respected, so a URL's `//` stays.
 * A comment that mentions `lensCall(` or an import is prose, not code.
 */
function stripComments(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') { while (i < text.length && text[i] !== '\n') { out += ' '; i++; } continue; }
    if (ch === '/' && next === '*') {
      out += '  '; i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) { out += text[i] === '\n' ? '\n' : ' '; i++; }
      out += '  '; i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      out += ch; i++;
      while (i < text.length && text[i] !== ch) {
        if (text[i] === '\\') { out += text[i] + (text[i + 1] ?? ''); i += 2; continue; }
        if (ch !== '`' && text[i] === '\n') break; // an unterminated quote ends at the line
        out += text[i]; i++;
      }
      if (i < text.length && text[i] === ch) { out += ch; i++; }
      continue;
    }
    out += ch; i++;
  }
  return out;
}

const isSource = (f) => f.startsWith(SOURCE_ROOT) && /\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(f) && !/\.d\.ts$/.test(f);

/** Relative module specifiers a file imports or re-exports, static or dynamic. */
function importSpecifiers(text) {
  const out = new Set();
  const patterns = [
    /\bimport\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})(?:\s+as\s+\w+)?\s+from\s+['"]([^'"]+)['"]/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) for (const m of text.matchAll(re)) if (m[1].startsWith('.')) out.add(m[1]);
  return [...out];
}

/** A type-only import can't carry a change's behaviour; it still counts, because a changed type can. */
function resolveSpecifier(from, spec, has) {
  const base = path.normalize(path.join(path.dirname(from), spec));
  const stem = base.replace(/\.(js|mjs|cjs)$/, '');
  for (const c of [base, `${stem}.ts`, `${stem}.tsx`, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${stem}.js`, `${base}.js`]) if (has(c)) return c;
  return null;
}

/** Named imports: local name → { module spec, exported name }. */
function namedImports(text) {
  const out = new Map();
  for (const m of text.matchAll(/\bimport\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]([^'"]+)['"]/g)) {
    for (const part of m[1].split(',')) {
      const t = part.trim().replace(/^type\s+/, '');
      if (!t) continue;
      const [exported, local] = t.split(/\s+as\s+/).map((s) => s.trim());
      out.set(local ?? exported, { spec: m[2], name: exported });
    }
  }
  return out;
}

/** The text of `const NAME = …;` in a file, or null. */
function constInitializer(text, name) {
  const m = new RegExp(`\\b(?:export\\s+)?const\\s+${name}\\b[^=]*=`).exec(text);
  if (!m) return null;
  let depth = 0;
  let i = m.index + m[0].length;
  const start = i;
  for (; i < text.length; i++) {
    const ch = text[i];
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    else if (depth <= 0 && (ch === ';' || (ch === '\n' && depth === 0 && text.slice(start, i).trim()))) break;
  }
  return text.slice(start, i);
}

const surfaceIdsIn = (s) => [...s.matchAll(SURFACE_ID)].map((m) => m[1]);

/** The first argument of each `lensCall(` in a file, as text. */
function lensCallArgs(text) {
  const out = [];
  const re = /\blensCall\s*\(/g;
  for (const m of text.matchAll(re)) {
    // Skip the definition and type positions: `function lensCall(`, `lensCall(surfaceId: string`.
    const before = text.slice(Math.max(0, m.index - 12), m.index);
    if (/function\s+$/.test(before)) continue;
    let depth = 0;
    let i = m.index + m[0].length;
    const start = i;
    for (; i < text.length; i++) {
      const ch = text[i];
      if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) { if (depth === 0) break; depth--; }
      else if (ch === ',' && depth === 0) break;
    }
    const arg = text.slice(start, i).trim();
    const line = text.slice(0, m.index).split('\n').length;
    out.push({ arg, line });
  }
  return out;
}

/**
 * Build the graph once for a tree: each file's resolved imports, its unresolved relative imports, and its lens calls
 * with their surfaces (a call whose surface can't be read is unfollowable).
 */
function buildGraph(files) {
  const has = (p) => files.has(p);
  const imports = new Map();     // file → resolved files it imports
  const importers = new Map();   // file → files that import it
  const unresolved = new Map();  // file → specifiers it imports that don't resolve
  const calls = new Map();       // file → [{ line, surfaces, unfollowable }]
  for (const [file, raw] of files) {
    if (!isSource(file)) continue;
    const text = stripComments(raw);
    const resolved = [];
    const missing = [];
    for (const spec of importSpecifiers(text)) {
      const r = resolveSpecifier(file, spec, has);
      if (r) resolved.push(r); else missing.push(spec);
    }
    imports.set(file, resolved);
    if (missing.length) unresolved.set(file, missing);
    for (const r of resolved) {
      if (!importers.has(r)) importers.set(r, new Set());
      importers.get(r).add(file);
    }
    if (file === `${SOURCE_ROOT}platform/lens-call.ts`) continue; // the definition, not a call site
    const named = namedImports(text);
    const found = lensCallArgs(text).map(({ arg, line }) => {
      const ids = new Set(surfaceIdsIn(arg));
      for (const ident of arg.match(/\b[A-Za-z_$][\w$]*\b/g) ?? []) {
        let init = constInitializer(text, ident);
        if (init === null && named.has(ident)) {
          const { spec, name } = named.get(ident);
          const mod = resolveSpecifier(file, spec, has);
          if (mod) init = constInitializer(stripComments(files.get(mod)), name);
        }
        if (init) for (const id of surfaceIdsIn(init)) ids.add(id);
      }
      return { line, surfaces: [...ids].sort(), unfollowable: ids.size === 0 ? `${file}:${line} lensCall(${arg.slice(0, 60)}) names no surface the scanner can read` : null };
    });
    if (found.length) calls.set(file, found);
  }
  return { imports, importers, unresolved, calls };
}

/**
 * What a change reaches in one tree: the files that import the changed files (transitively), the surfaces of the lens
 * calls in all of them, and what couldn't be followed. `changed` may hold files that aren't in this tree (deleted).
 */
function blastIn(graph, changed) {
  const reached = new Set();
  const queue = changed.filter(isSource);
  while (queue.length) {
    const f = queue.shift();
    if (reached.has(f)) continue;
    reached.add(f);
    for (const imp of graph.importers.get(f) ?? []) if (!reached.has(imp)) queue.push(imp);
  }
  const surfaces = new Set();
  const unfollowable = new Set();
  for (const f of reached) {
    for (const c of graph.calls.get(f) ?? []) {
      for (const s of c.surfaces) surfaces.add(s);
      if (c.unfollowable) unfollowable.add(c.unfollowable);
    }
  }
  for (const f of changed) for (const spec of graph.unresolved.get(f) ?? []) unfollowable.add(`${f} imports ${spec}, which doesn't resolve`);
  return { files: reached, surfaces, unfollowable };
}

/** A registry line: `name: value,` or `name = value`. Blank and comment-only lines carry no meaning. */
const REGISTRY_LINE = /^\s*(?:export\s+)?(?:const\s+)?([A-Za-z_$][\w$]*)\s*[:=]/;
const isInert = (line) => !line.trim() || /^\s*(\/\/|\/\*|\*)/.test(line);

/**
 * The names an edit to a registry module changed, or null when the edit isn't purely names (then it counts in full).
 * Compares the changed lines both ways: every line added or removed must be a `name: …` line or inert. Pure.
 */
function changedNames(beforeText, afterText) {
  const count = (t) => { const m = new Map(); for (const l of (t ?? '').split('\n')) m.set(l, (m.get(l) ?? 0) + 1); return m; };
  const b = count(beforeText), a = count(afterText);
  const names = new Set();
  for (const [x, y] of [[a, b], [b, a]]) {
    for (const [line, n] of x) {
      if ((y.get(line) ?? 0) >= n || isInert(line)) continue;
      const m = REGISTRY_LINE.exec(line);
      if (!m) return null;
      names.add(m[1]);
    }
  }
  return [...names];
}

/**
 * The files a change starts from. A changed registry module (dna.json blast.shallow) is replaced by the files that use
 * a name it changed, so adding one collection name reaches the code that reads that collection, not every file that
 * imports the registry (2026-11-12: #216 added one and "reached" nearly every Life surface). An edit that isn't purely
 * names counts in full. PITFALL: a value read under a changed name is followed only through files naming it directly.
 */
function registrySeeds({ before, after, changed, shallow }) {
  if (!shallow) return changed;
  const out = new Set();
  for (const f of changed) {
    if (!isSource(f) || !shallow(f)) { out.add(f); continue; }
    const names = changedNames(before.get(f), after.get(f));
    if (names === null) { out.add(f); continue; }
    for (const tree of [before, after]) {
      for (const [file, text] of tree) {
        if (file === f || !isSource(file)) continue;
        const code = stripComments(text);
        if (names.some((n) => new RegExp(`\\b${n.replace(/\$/g, '\\$')}\\b`).test(code))) out.add(file);
      }
    }
  }
  return [...out];
}

/**
 * The blast of a change across its before and after trees (a removed import still reached its importers before), as
 * sorted lists. `before` and `after` are Map(path → text); `shallow(path)` marks registry modules (dna.json).
 */
function blastRadius({ before, after, changed, shallow }) {
  const seeds = registrySeeds({ before, after, changed, shallow });
  const parts = [blastIn(buildGraph(before), seeds), blastIn(buildGraph(after), seeds)];
  const union = (k) => [...new Set(parts.flatMap((p) => [...p[k]]))].sort();
  return { files: union('files'), surfaces: union('surfaces'), unfollowable: union('unfollowable') };
}

/** Every lens call site in a tree and its surfaces: the scanner's own coverage, for tests and the gate's log. */
function callSites(files) {
  const g = buildGraph(files);
  return [...g.calls.entries()].flatMap(([file, cs]) => cs.map((c) => ({ file, ...c })));
}

module.exports = { blastRadius, blastIn, registrySeeds, changedNames, callSites, buildGraph, importSpecifiers, lensCallArgs, stripComments, isSource, SOURCE_ROOT };
