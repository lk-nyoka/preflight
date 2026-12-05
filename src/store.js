/**
 * Storage layer (Forge Key-Value Store).
 *
 * Everything that decides whether work may move lives in app storage, written
 * only by Preflight's server-side functions. Nothing authoritative is kept in
 * Jira issue properties, which users with edit permission can change via REST.
 *
 * Keys
 *   rules                     array of rule objects
 *   settings                  approvers, failure mode, declaration settings
 *   rec:<issueId>             evidence record for one work item
 *   queue:<issueId>           approvals-inbox entry (only while review is open)
 *   gates                     { [projectKey]: { lastRunAt, lastIssueKey, stages } } validator heartbeat
 *   audit:<scope>:<seq>       WRITE-ONCE audit events (scope = issue id, or "admin")
 *   lock:<issueId>            short-lived mutex (10 s TTL) around record updates
 */
import { kvs, WhereConditions } from '@forge/kvs';

export const DEFAULT_SETTINGS = {
  approverAccountIds: [],
  // Fail closed: Preflight is a control. If it cannot evaluate, the transition is held.
  failClosed: true,
  separationOfDuties: false,
  // Empty means every space on the site. Set it to bound which spaces Preflight comments on.
  projectKeys: [],
  // When on, the build gate also asks for a Yes/No/Unsure declaration on work no rule matched.
  requireDeclaration: false,
};

/* ---------------- rules and settings ---------------- */

export async function getRules() {
  return (await kvs.get('rules')) || [];
}

export async function saveRules(rules) {
  await kvs.set('rules', rules);
  return rules;
}

export async function getSettings() {
  return { ...DEFAULT_SETTINGS, ...((await kvs.get('settings')) || {}) };
}

export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await kvs.set('settings', next);
  return next;
}

/* ---------------- evidence records ---------------- */

export function emptyRecord() {
  return { answers: {}, drafts: {}, approvals: {}, manual: [], matched: {}, dismissals: {}, exception: null, declaration: null };
}

export async function getRecord(issueId) {
  return { ...emptyRecord(), ...((await kvs.get(`rec:${issueId}`)) || {}) };
}

export async function deleteRecord(issueId) {
  await kvs.delete(`rec:${issueId}`);
  await kvs.delete(`queue:${issueId}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Run `fn` while holding a per-issue lock, so two people (or the validator and
 * a person) saving at the same moment cannot overwrite each other's changes.
 * The lock expires after 10 seconds even if a function crashes.
 */
export async function withLock(issueId, fn, { attempts = 10 } = {}) {
  const key = `lock:${issueId}`;
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  for (let i = 0; i < attempts; i += 1) {
    let acquired = false;
    try {
      await kvs.set(key, { token, exp: Date.now() + 10000 }, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 10, unit: 'SECONDS' } });
      acquired = true;
    } catch {
      // If storage did not expire a crashed holder's lock, take it over once its own deadline has passed.
      const held = await kvs.get(key).catch(() => null);
      if (held && (!held.exp || held.exp < Date.now() - 1000)) {
        await kvs.delete(key).catch(() => {});
        continue;
      }
      await sleep(120 + i * 80);
    }
    if (acquired) {
      try {
        return await fn({ key, token });
      } finally {
        // Only release our own lock: if we overran the TTL, someone else may hold it now.
        const held = await kvs.get(key).catch(() => null);
        if (held?.token === token) await kvs.delete(key).catch(() => {});
      }
    }
  }
  const error = new Error('Someone else is updating this work item. Try again in a moment.');
  error.code = 'BUSY';
  throw error;
}

/**
 * Still ours? A Forge function can outlive its 10-second lease, after which
 * another writer may hold the lock. Checking immediately before the write
 * narrows that window; it does not close it, because check and write are not
 * one atomic operation. A fencing token in the record would close it properly.
 */
async function holdsLease(key, token) {
  const held = await kvs.get(key).catch(() => null);
  return held?.token === token;
}

/**
 * Read-modify-write a record under the lock and write an audit event.
 * `mutate` receives the record and changes it in place.
 */
export async function updateRecord(issueId, actor, event, mutate, details = {}) {
  return withLock(issueId, async ({ key, token }) => {
    const record = await getRecord(issueId);
    mutate(record);
    // Every change carries the next sequence number, and its audit event carries the same one.
    // The record is written first, so if the audit write fails the record's seq runs ahead of the
    // highest seq in its history: a missing event becomes detectable rather than silent.
    record.seq = (record.seq || 0) + 1;
    if (!(await holdsLease(key, token))) {
      const error = new Error('This work item was updated by someone else while you were saving. Try again.');
      error.code = 'BUSY';
      throw error;
    }
    await kvs.set(`rec:${issueId}`, record);
    await appendAudit(issueId, { by: actor || 'app', event, seq: record.seq, ...details });
    return record;
  });
}

/**
 * Gaps in a work item's audit history. The record's seq counts every committed change;
 * each change's event carries the same number. A number present on the record but missing
 * from the history means that change was saved and its event was not.
 */
export async function auditGaps(issueId) {
  const record = await getRecord(issueId);
  const highest = record?.seq || 0;
  if (!highest) return { highest: 0, missing: [] };
  // Look back over at least as many events as there have been changes. A flat cap would report
  // old numbers as missing once the history outgrew it, which is a false alarm, not a finding.
  const CAP = 5000;
  const want = Math.min(CAP, highest + 50);
  const seen = new Set((await listAudit(issueId, { limit: want })).map((e) => e.seq).filter(Boolean));
  const missing = [];
  for (let n = 1; n <= highest; n += 1) if (!seen.has(n)) missing.push(n);
  // Past the cap the answer is "cannot tell", never "events are missing".
  if (highest > CAP) return { highest, missing: [], truncated: true };
  return { highest, missing, truncated: false };
}

/* ---------------- append-only audit ---------------- */

/**
 * Sortable, unique sequence id that sorts NEWEST FIRST: an inverted base-36
 * timestamp plus a random suffix. Prefix queries return keys in ascending
 * order, so the most recent events always come back first.
 */
const MAX_TS = 9999999999999;
function sequenceId() {
  return `${(MAX_TS - Date.now()).toString(36).padStart(9, '0')}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Append an audit event. Each event is its own key written with
 * FAIL_IF_EXISTS, and Preflight has no code path that updates or deletes an
 * audit key, so history cannot be rewritten through the app.
 */
export async function appendAudit(scope, entry) {
  const event = { at: Date.now(), via: 'panel', ...entry };
  for (let i = 0; i < 3; i += 1) {
    try {
      await kvs.set(`audit:${scope}:${sequenceId()}`, event, { keyPolicy: 'FAIL_IF_EXISTS' });
      return event;
    } catch (error) {
      if (i === 2) throw error;
    }
  }
  return event;
}

/** Newest-first audit events for a scope (issue id or "admin"). Keys already sort newest first. */
export async function listAudit(scope, { limit = 50 } = {}) {
  const results = [];
  let cursor;
  while (results.length < limit) {
    let q = kvs.query().where('key', WhereConditions.beginsWith(`audit:${scope}:`)).limit(Math.min(100, limit - results.length));
    if (cursor) q = q.cursor(cursor);
    const { results: batch = [], nextCursor } = await q.getMany();
    results.push(...batch);
    if (!nextCursor || !batch.length) break;
    cursor = nextCursor;
  }
  return results
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .slice(0, limit)
    .map((r) => r.value);
}

/* ---------------- approvals inbox index ---------------- */

export async function setQueueEntry(issueId, entry) {
  if (entry) await kvs.set(`queue:${issueId}`, entry);
  else await kvs.delete(`queue:${issueId}`);
}

export async function listQueue({ maxPages = 50 } = {}) {
  const out = [];
  let cursor;
  for (let page = 0; page < maxPages; page += 1) {
    let q = kvs.query().where('key', WhereConditions.beginsWith('queue:')).limit(100);
    if (cursor) q = q.cursor(cursor);
    const { results = [], nextCursor } = await q.getMany();
    out.push(...results.map((r) => r.value));
    if (!nextCursor) break;
    cursor = nextCursor;
  }
  return out;
}

/* ---------------- gate heartbeat ---------------- */

/** Record that a gate ran in a project (at most one write per project, stage and hour). */
export async function markGateSeen(projectKey, issueKey, stage) {
  if (!projectKey) return;
  const gates = (await kvs.get('gates')) || {};
  const current = gates[projectKey] || { stages: {} };
  if (current.stages?.[stage] > Date.now() - 60 * 60 * 1000) return;
  gates[projectKey] = { lastRunAt: Date.now(), lastIssueKey: issueKey, stages: { ...(current.stages || {}), [stage]: Date.now() } };
  await kvs.set('gates', gates);
}

export async function getGates() {
  return (await kvs.get('gates')) || {};
}
