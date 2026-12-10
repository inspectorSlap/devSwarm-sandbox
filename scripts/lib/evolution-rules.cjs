// The evolution rules, v1, pure, so the gate, its tests and the Director's pre-check read the same logic.
// Design: docs/plans/2026-11-12-rupert-maintains-himself.md (sections 1 and 2). v0: docs/plans/2026-11-07-rupertdev-and-evolution-control.md
//
// v0 asked "is every file on the record's hand-written list, and is Rupert's level high enough?", so every drive needed
// a list written in advance and a level raised for it and lowered after. v1 asks what the change reaches:
//   - DNA, by area (2026-11-29): a `never` area refuses the change at any tier; a `record` area refuses it unless the
//     record unlocks that area (Brian's approval writes `unlocks`), and makes it tier 3 at least.
//   - The region is the set of surfaces the change reaches (evolution-blast.cjs), worked out from the code. It must be
//     inside the record's surfaces.
//   - The tier is computed by code from the blast, and must be at most the record's ceiling, which Brian set on approval.
//   - The ledger holds Brian's approval. Whether the work under a record is still open (in progress, waiting for QA,
//     QA found something) or over (done, failed, reverted, cancelled) is worked out by Life from what happened, never
//     stored, and posted on the PR as the `record` check (functions/src/swarm/record-status.ts, Brian 2026-11-16: "my
//     last action is merge"). A repair under an open record needs nothing toggled.
//   - An agent's PR names its record. There is no guessing a record from the surfaces a change reaches: an old
//     approval must never be picked up by a new change.
//   - Pace (phase B, evolution-pace.cjs): a surface reached by the change must have soaked since the last change that
//     reached it, unless that change was made under the same record. Brian approves the pace by merging it himself.
//     A record of kind "fix" repairs a defect and passes pace and the soaking lock: holding it back soaks the defect
//     (Brian, 2026-11-13). Its soak restarts on the fix. Brian sees the kind when he approves the record.
'use strict';
const { paceBlocks } = require('./evolution-pace.cjs');

/** `**` crosses directories, `*` doesn't. A leading `**\/` also matches at the root. */
function globToRegExp(glob) {
  const body = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0001').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*')
    .replace(/\u0001/g, '(?:.*/)?').replace(/\u0000/g, '.*');
  return new RegExp(`^${body}$`);
}
const matches = (globs, file) => (globs ?? []).some((g) => globToRegExp(g).test(file));

/**
 * DNA by area (Brian 2026-11-29: "separate the DNA into areas that can be unlocked for LC planning"). A file is in the
 * FIRST area whose paths match it (dna.json lists the never areas first). `never`: Rupert never changes it, at any
 * tier. `record`: Brian can unlock the area for one record on approval (its `unlocks`).
 */
function dnaAreaOf(dna, file) {
  // Fail closed: rules read beside a dna.json without areas (an old one) must never read as "nothing is DNA".
  if (!Array.isArray(dna?.dna?.areas) || !dna.dna.areas.length) throw new Error('dna.json has no dna.areas: the DNA can\'t be read, so nothing passes');
  return dna.dna.areas.find((a) => matches(a.paths, file)) ?? null;
}

/** The DNA a change touches, by area: `locked` (never Rupert's) and `unlockable` (Brian can unlock it for a record). */
function dnaTouched(dna, changed) {
  const by = new Map();
  for (const f of changed) {
    const a = dnaAreaOf(dna, f);
    if (!a) continue;
    if (!by.has(a.id)) by.set(a.id, { area: a.id, unlock: a.unlock, files: [] });
    by.get(a.id).files.push(f);
  }
  const all = [...by.values()];
  const strip = ({ area, files }) => ({ area, files });
  return { locked: all.filter((t) => t.unlock !== 'record').map(strip), unlockable: all.filter((t) => t.unlock === 'record').map(strip) };
}

/** The agent a surface belongs to: the part before the first dot. */
const agentOf = (surfaceId) => surfaceId.split('.')[0];
/** A judge surface has a second dot (`life.morning-brief.quality-v1`). */
const isJudgeSurface = (surfaceId) => surfaceId.split('.').length > 2;

/**
 * What a contract change touches. Surfaces and routings are compared by id; anything else in the contract is
 * structural. A judge surface is an instrument: changing one is refused (it would move the measuring stick mid-soak).
 */
function contractChanges(before, after) {
  const byId = (list, key) => new Map((list ?? []).map((x) => [x[key], JSON.stringify(x)]));
  const sb = byId(before.surfaces, 'id'), sa = byId(after.surfaces, 'id');
  const rb = byId(before.routings, 'surfaceId'), ra = byId(after.routings, 'surfaceId');
  const touched = new Set(), added = [], removed = [];
  for (const [id, v] of sa) { if (!sb.has(id)) added.push(id); else if (sb.get(id) !== v) touched.add(id); }
  for (const id of sb.keys()) if (!sa.has(id)) removed.push(id);
  for (const id of new Set([...rb.keys(), ...ra.keys()])) if (rb.get(id) !== ra.get(id)) touched.add(id);
  const rest = (c) => JSON.stringify({ ...c, surfaces: null, routings: null });
  const judges = [...touched, ...added, ...removed].filter(isJudgeSurface);
  return { touched: [...touched].sort(), added, removed, judges, structural: rest(before) !== rest(after) };
}

/**
 * A record's stated constraints (K1…): what Brian says must not be done. Optional; checked for form only. The record
 * holds requirements in plain words (intent, why). Turning them into numbered requirements and test cases is the
 * Director's job, and QA attacks that suite against the record's own text before seal (plan #212 section 7, Brian
 * 2026-11-13: "we make the director required to build a proper test case suite out of ruperts (my) requirements").
 */
function constraintProblems(record) {
  const out = [];
  const list = record.constraints ?? [];
  if (!Array.isArray(list)) return [`${record.id}: constraints must be a list`];
  const ids = new Set();
  for (const c of list) {
    if (!c || typeof c.id !== 'string' || !/^K\d+$/.test(c.id)) out.push(`${record.id}: ${JSON.stringify(c?.id)} isn't a K<n> id`);
    else if (ids.has(c.id)) out.push(`${record.id}: ${c.id} is used twice`);
    else ids.add(c.id);
    if (!c?.text || typeof c.text !== 'string') out.push(`${record.id}: ${c?.id ?? '?'} has no text`);
  }
  if (record.clauses !== undefined) out.push(`${record.id}: a record holds requirements in plain words, not clauses; the Director writes the test cases`);
  return out;
}

/** A proposal: new records only, in state proposed, each saying why with evidence that isn't only a judge. */
function ledgerViolations(before, after) {
  const was = new Map(before.changes.map((c) => [c.id, JSON.stringify(c)]));
  const now = new Map(after.changes.map((c) => [c.id, c]));
  const out = [];
  for (const id of was.keys()) if (!now.has(id) || JSON.stringify(now.get(id)) !== was.get(id)) out.push(`ledger: ${id} can only be changed by an operator`);
  for (const c of after.changes) {
    if (was.has(c.id)) continue;
    if (c.state !== 'proposed') out.push(`ledger: ${c.id} must start as proposed`);
    if (!c.why) out.push(`ledger: ${c.id} has no why`);
    if (c.ceiling !== undefined) out.push(`ledger: ${c.id} can't set its own ceiling (Brian sets it on approval)`);
    if (c.unlocks !== undefined) out.push(`ledger: ${c.id} can't unlock DNA itself (Brian unlocks an area on approval)`);
    const kinds = (c.evidence ?? []).map((e) => e.kind);
    if (!kinds.length || kinds.every((k) => k === 'judge')) out.push(`ledger: ${c.id} needs evidence that isn't a judge`);
    for (const p of constraintProblems(c)) out.push(`ledger: ${p}`);
  }
  return out;
}

/**
 * The tier code computes for a change, with every reason. Floors first, then the dna.json limits.
 * `blast` comes from evolution-blast.cjs; `contract` from contractChanges (or null); `newFiles` are added source files.
 */
function tierOf({ dna, changed, blast, contract, newFiles = [] }) {
  const reasons = [];
  let tier = 1;
  const raise = (t, why) => { if (t > tier) tier = t; reasons.push(`tier ${t}: ${why}`); };
  const free = (f) => matches(dna.free.paths, f);
  const source = changed.filter((f) => f !== dna.ledger.file && !free(f));
  const importance = new Map(dna.soak.surfaces.map((s) => [s.id, s.importance]));

  const region = new Set(blast.surfaces);
  if (contract) for (const id of [...contract.touched, ...contract.added, ...contract.removed]) region.add(id);

  if (contract?.added.length) raise(3, `a new surface: ${contract.added.join(', ')}`);
  if (contract?.removed.length) raise(3, `a surface removed: ${contract.removed.join(', ')}`);
  if (contract?.structural) raise(3, 'the contract changes outside its surfaces and routings');
  const agents = new Set([...region].map(agentOf));
  if (agents.size > 1) raise(3, `it reaches more than one agent (${[...agents].sort().join(', ')})`);

  // An area Brian can unlock is still DNA: a change that needs one is tier 3 at least, whatever else it touches.
  for (const t of dnaTouched(dna, changed.filter((f) => f !== dna.ledger.file)).unlockable) raise(3, `DNA area ${t.area}, which Brian must unlock: ${t.files.join(', ')}`);

  const sensitive = [...new Set([...source, ...blast.files])].filter((f) => matches(dna.sensitive.paths, f));
  if (sensitive.length) raise(2, `sensitive in the blast: ${sensitive.join(', ')}`);
  if (blast.unfollowable.length) raise(2, `the scanner couldn't follow: ${blast.unfollowable.join('; ')}`);

  const high = [...region].filter((s) => importance.get(s) === 'high');
  const t1 = dna.tiers['1'], t2 = dna.tiers['2'];
  if (region.size > t2.maxSurfaces) raise(3, `${region.size} surfaces reached (tier 2 allows ${t2.maxSurfaces})`);
  else if (region.size > t1.maxSurfaces) raise(2, `${region.size} surfaces reached (tier 1 allows ${t1.maxSurfaces})`);
  if (high.length > t2.maxHighSurfaces) raise(3, `${high.length} high-importance surfaces (tier 2 allows ${t2.maxHighSurfaces})`);
  else if (high.length > t1.maxHighSurfaces) raise(2, `${high.length} high-importance surfaces (tier 1 allows ${t1.maxHighSurfaces})`);
  if (source.length > t2.maxSourceFiles) raise(3, `${source.length} source files (tier 2 allows ${t2.maxSourceFiles})`);
  else if (source.length > t1.maxSourceFiles) raise(2, `${source.length} source files (tier 1 allows ${t1.maxSourceFiles})`);
  const added = newFiles.filter((f) => !free(f));
  if (added.length && !t1.newSourceFiles) raise(2, `new source files: ${added.join(', ')}`);

  return { tier, reasons, region: [...region].sort() };
}

const idsIn = (...texts) => [...new Set(texts.filter(Boolean).flatMap((t) => String(t).match(/\bLC-\d{4}\b/g) ?? []))];
/**
 * The record a PR is made under: the one its title names, e.g. "LC-0004 repair: …". Other records in the body are
 * references (Brian, 2026-12-05: LC-0013, the re-plan of LC-0012, couldn't name LC-0012 anywhere). A title that names
 * none falls back to the body and branch. Two in the title is still two.
 */
const namedRecords = (title, body, branch) => {
  const inTitle = idsIn(title);
  return inTitle.length ? inTitle : idsIn(body, branch);
};

const USABLE = new Set(['approved', 'experiment']);
const LOCKING = new Set(['merged', 'soaking']);

/**
 * The record a change is made under: the one the PR names, approved in the ledger. Whether its work is still open is
 * Life's record check, not this. Returns { record } or { why } when there's none.
 */
function findRecord(ledger, named) {
  if (named.length > 1) return { why: `the PR names more than one record (${named.join(', ')}); name one` };
  if (!named.length) return { why: 'name the record this change is made under (LC-…) in the PR title' };
  const r = ledger.changes.find((c) => c.id === named[0]);
  if (!r) return { why: `${named[0]} isn't in the ledger` };
  if (!USABLE.has(r.state)) return { why: `${r.id} is ${r.state}, not approved` };
  return { record: r };
}

/**
 * What blocks this pull request, and the tier and region code computed for it. An operator is never blocked (human
 * override is a rule, and the soak resets anyway because it's derived from the build); the tier is still reported.
 * Anyone else is an agent, so this fails closed.
 *
 * `blast` is evolution-blast.cjs's result for the change. Without it the blast is unknown, which raises the tier.
 */
function evaluate({ author, title, body, branch, changed, newFiles = [], dna, blast, pace, ledgerBefore, ledgerAfter, contractBefore, contractAfter }) {
  const operator = dna.operators.includes(author);
  const known = blast ?? { files: [], surfaces: [], unfollowable: ['the blast radius wasn\'t computed'] };
  const contract = changed.includes(dna.contract.file) && contractBefore && contractAfter ? contractChanges(contractBefore, contractAfter) : null;
  const { tier, reasons, region } = tierOf({ dna, changed, blast: known, contract, newFiles });
  // The DNA the change needs, by area: `unlocks` are the areas Brian would unlock on approval (the seal reports them and
  // his approval writes them on the record, as the tier becomes its ceiling); `locked` are never Rupert's.
  const dnaNeeds = dnaTouched(dna, changed.filter((f) => f !== dna.ledger.file));
  const report = { tier, reasons, region, unlocks: dnaNeeds.unlockable.map((t) => t.area), locked: dnaNeeds.locked };
  if (operator) return { blocked: [], operator: true, ...report };

  const blocked = [];
  if (changed.includes(dna.ledger.file)) blocked.push(...ledgerViolations(ledgerBefore, ledgerAfter));
  for (const t of dnaNeeds.locked) for (const f of t.files) blocked.push(`DNA (${t.area}, never Rupert's): ${f}`);
  if (contract?.judges.length) blocked.push(`the contract: judge surfaces are instruments, and only Brian changes them (${contract.judges.join(', ')})`);
  const code = changed.filter((f) => f !== dna.ledger.file);
  if (!code.length) return { blocked: [...new Set(blocked)], operator: false, ...report };

  const found = findRecord(ledgerBefore, namedRecords(title, body, branch));
  if (!found.record) blocked.push(found.why);
  const record = found.record;
  for (const t of dnaNeeds.unlockable) {
    if ((record?.unlocks ?? []).includes(t.area)) continue;
    for (const f of t.files) blocked.push(`DNA (${t.area}): ${f}: ${record ? `${record.id} doesn't unlock ${t.area}` : 'no record unlocks it'}; Brian unlocks it when he approves a record`);
  }
  if (record) {
    const outside = region.filter((s) => !(record.surfaces ?? []).includes(s));
    if (outside.length) blocked.push(`it reaches ${outside.join(', ')}, which ${record.id} doesn't cover`);
    const ceiling = record.ceiling ?? 0;
    if (tier > ceiling) blocked.push(`it's tier ${tier}, above ${record.id}'s ceiling (${ceiling || 'none set'}): ${reasons.join('; ')}`);
    if (record.state === 'experiment') {
      const importance = new Map(dna.soak.surfaces.map((s) => [s.id, s.importance]));
      const notFree = region.filter((s) => importance.get(s) !== 'experimental');
      if (!region.length || notFree.length) blocked.push(`${record.id} is an experiment, which is free only on experimental surfaces${notFree.length ? ` (not: ${notFree.join(', ')})` : ''}`);
    }
  }

  // Pace, from each surface's soak since its last change (the gate reads it; the Director's pre-check can't yet).
  const fix = record?.kind === 'fix';
  if (pace) blocked.push(...paceBlocks(region, pace, record?.id, new Map(dna.soak.surfaces.map((s) => [s.id, s.importance])), { fix }));
  // A record Brian has marked merged or soaking also locks its surfaces against other records, except against a fix.
  for (const c of fix ? [] : ledgerBefore.changes) {
    if (!LOCKING.has(c.state) || (record && c.id === record.id)) continue;
    const overlap = (c.surfaces ?? []).filter((s) => region.includes(s));
    if (overlap.length) blocked.push(`locked by ${c.id} (soaking): ${overlap.join(', ')}`);
  }
  return { blocked: [...new Set(blocked)], operator: false, ...report, ...(record ? { record: record.id } : {}) };
}

/**
 * A surface's soak, from its production events, newest first. It's only a count of the newest run on one
 * build, so a change can't skip a reset: there's no reset to skip.
 */
function soakState(events, n) {
  if (!events.length) return { state: 'no-traffic', count: 0, n };
  const build = events[0].substrate?.columns?.['build.commit'];
  if (!build) return { state: 'unstamped', count: 0, n };
  let count = 0;
  for (const e of events) { if (e.substrate?.columns?.['build.commit'] !== build) break; count++; }
  return { state: count >= n ? 'soaked' : 'soaking', count, n, build: build.slice(0, 8) };
}

module.exports = { evaluate, tierOf, findRecord, namedRecords, contractChanges, ledgerViolations, constraintProblems, soakState, matches, agentOf, isJudgeSurface, dnaAreaOf, dnaTouched };
