// Pace (Evolution v1, phase B; plan docs/plans/2026-11-12-rupert-maintains-himself.md 1.2).
//
// A region of Rupert can't keep changing without settling first. Each surface's soak counts its production calls since
// the last change that REACHED it, not since the last deploy: every Life deploy stamps a new build.commit on every
// surface, so counting per build reset every surface on every deploy (2026-11-12: chat was "soaking 11 of 30" on the
// build of #218, which never touched chat). A surface's last change is the newest commit on main whose blast radius
// (evolution-blast.cjs) or contract fields reached it; calls on that build and every build after it count.
//
// The rule, for each surface a change reaches:
//   soaked              → it goes ahead (within its tier)
//   soaking or no calls → it waits, unless the last change was made under the same record (a repair continues that
//                         change, and its soak restarts anyway). Brian approves the pace by merging it himself.
//   a fix               → it goes ahead. A record of kind "fix" repairs a defect, and holding it back would soak the
//                         defect (Brian, 2026-11-13). The fix is itself the newest change, so the soak restarts on it.
//   experimental        → free (the record's experiment rule)
//
// Pure: commits, blasts and events in; each surface's last change and soak out. The gate does the git and lens reads.
'use strict';

/**
 * Each surface's last change: walk main's commits newest first and keep the first commit whose reach includes it.
 * `reachOf(commit)` gives the surfaces a commit reached. Stops once every wanted surface is found. Surfaces not found in
 * the walked history have no recent change (`null`).
 */
function lastChanges(commits, wanted, reachOf) {
  const out = new Map(wanted.map((s) => [s, null]));
  let left = new Set(wanted);
  for (const c of commits) {
    if (!left.size) break;
    for (const s of reachOf(c)) {
      if (left.has(s)) { out.set(s, c); left.delete(s); }
    }
  }
  return out;
}

/**
 * A surface's soak since its last change. `events` are production events, newest first; `since(build, occurredAt)` says
 * whether the call came after the change (null last change: every call counts). Unstamped events never count.
 */
function soakSince(events, n, since) {
  const prod = events.filter((e) => e.substrate?.runMode === 'production');
  if (!prod.length) return { state: 'no-traffic', count: 0, n };
  let count = 0;
  for (const e of prod) {
    const build = e.substrate?.columns?.['build.commit'];
    if (!build || !since(String(build), e.occurredAt)) break;
    count++;
  }
  return { state: count >= n ? 'soaked' : 'soaking', count, n };
}

/** Record ids a commit message names. */
const recordsIn = (text) => [...new Set(String(text ?? '').match(/\bLC-\d{4}\b/g) ?? [])];

/**
 * What pace blocks. `pace` maps each region surface to { state, count, n, lastChange: {sha, records} | null }.
 * A soaking surface whose last change was made under this same record doesn't block: the repair continues it.
 * A fix (a record of kind "fix") never blocks: its soak restarts on the fix.
 */
function paceBlocks(region, pace, recordId, importance, { fix = false } = {}) {
  if (fix) return [];
  const out = [];
  for (const s of region) {
    if (importance.get(s) === 'experimental') continue;
    const p = pace[s];
    if (!p) { out.push(`couldn't read ${s}'s soak`); continue; }
    if (p.state === 'soaked') continue;
    const own = p.lastChange && recordId && p.lastChange.records.length === 1 && p.lastChange.records[0] === recordId;
    if (own) continue;
    const since = p.lastChange ? ` since ${p.lastChange.sha.slice(0, 7)}${p.lastChange.records.length ? ` (${p.lastChange.records.join(', ')})` : ''}` : '';
    const what = p.state === 'no-traffic' ? `${s} has no production calls to soak on${since}` : `${s} is soaking: ${p.count} of ${p.n} calls${since}`;
    out.push(`${what}. Wait for it to soak, or merge it yourself to approve the pace`);
  }
  return out;
}

module.exports = { lastChanges, soakSince, recordsIn, paceBlocks };
