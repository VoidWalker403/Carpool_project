// The application never grants operator rights. Only a database administrator
// can provision a separately authenticated reviewer in safety_staff.
import { id, insist, clean, key } from './rides.js';
const day = 86400000;
const assigned = 'EXISTS (SELECT 1 FROM safety_staff WHERE actor=?)';
const permitted = 'reporter<>? AND subject<>? AND ' + assigned;
const openWindow = '(closed_at IS NULL OR closed_at>?)';
const categories = [
  'Unsafe driving',
  'Vehicle mismatch',
  'Harassment',
  'Pickup safety',
  'Lost item',
  'Payment issue',
  'Other',
];
const outcomes = [
  'Contacted parties',
  'Restrictions applied',
  'Referred for help',
  'Insufficient information',
];
async function isStaff(db, who) {
  return !!(await db.prepare('SELECT 1 FROM safety_staff WHERE actor=?').bind(who).first());
}
// Bind actor references and a time window into the same conditional write
// as the ride mutation, so a concurrent operator decision cannot be missed.
export function clearToRide(actors, now) {
  return {
    condition: `NOT EXISTS (SELECT 1 FROM safety_cases
      WHERE subject IN (${actors.map(() => '?').join(',')}) AND outcome='Restrictions applied' AND closed_at>?
      AND lifted_at IS NULL)`,
    values: [...actors, now - 7 * day],
  };
}
export async function report(db, row, g, me, q, now) {
  const r = g.rides.find((r) => r.id === q.ride);
  insist(r, 'Ride unavailable.', 409);
  const people = [r.driver, ...r.passengers];
  const subject = g.people.find((p) => p.id === q.member) ?? r.former?.[q.member];
  const together =
    (people.includes(me.id) && people.includes(subject?.id)) ||
    (r.former?.[me.id]?.partners ?? []).includes(subject?.id) ||
    (r.former?.[subject?.id]?.partners ?? []).includes(me.id);
  insist(together && subject?.who && subject.who !== me.who, 'Select another participant on your ride.', 403);
  insist(categories.includes(q.category), 'Choose a category.');
  const detail = clean(q.detail ?? '', 'a short description', 350, false);
  const ref = id();
  await db
    .prepare('DELETE FROM safety_cases WHERE id IN (SELECT id FROM safety_cases WHERE closed_at<=? LIMIT 25)')
    .bind(now - 30 * day)
    .run();
  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO safety_cases(id,ride,reporter,subject,category,detail,created)
    SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM ride_groups WHERE id=? AND revision=? AND expires_at>?)
    AND (SELECT count(*) FROM safety_cases WHERE reporter=? AND created>?)<10`,
    )
    .bind(
      ref,
      r.id,
      me.who,
      subject.who,
      q.category,
      detail,
      now,
      row.id,
      row.revision,
      now,
      me.who,
      now - day,
    )
    .run();
  insist(
    result.meta.changes,
    'Report not added. Refresh and check My reports. Limit one per person per ride and ten per day.',
    409,
  );
  return { ref };
}
export async function safetyAPI(db, who, q, now) {
  if (q.action === 'myReports') {
    const records = await db
      .prepare(
        `SELECT id,category,status,created,outcome FROM safety_cases
      WHERE reporter=? AND ${openWindow} ORDER BY created DESC LIMIT 50`,
      )
      .bind(who, now - 30 * day)
      .all();
    return { reports: records.results, staff: await isStaff(db, who), reference: who };
  }
  insist(await isStaff(db, who), 'Operator access required.', 403);
  if (q.action === 'setPolicy') {
    insist(typeof q.halted === 'boolean' && Number.isSafeInteger(q.version), 'Refresh the operator console.');
    const result = await db
      .prepare(
        `UPDATE safety_policy SET halted=?,version=version+1,changed_by=?,changed_at=?
      WHERE singleton=1 AND version=? AND ${assigned}`,
      )
      .bind(+q.halted, who, now, q.version, who)
      .run();
    insist(result.meta.changes, 'Policy changed. Refresh the console.', 409);
  }
  if (q.action === 'liftRestriction') {
    insist(key(q.ref), 'Check the case reference.');
    const result = await db
      .prepare(
        `UPDATE safety_cases SET lifted_at=?,lifted_by=?
      WHERE id=? AND outcome='Restrictions applied' AND lifted_at IS NULL AND closed_at>? AND ${permitted}`,
      )
      .bind(now, who, q.ref, now - 7 * day, who, who, who)
      .run();
    insist(result.meta.changes, 'Restriction already ended or inaccessible.', 409);
  }
  if (q.action === 'handleCase') {
    insist(key(q.ref), 'Check the case reference.');
    const closing = q.next === 'Closed';
    insist(closing ? outcomes.includes(q.outcome) : q.next === 'Reviewing', 'Choose a case action.');
    const sql = closing
      ? `UPDATE safety_cases SET status='Closed',closed_by=?,closed_at=?,outcome=? WHERE status='Reviewing'`
      : `UPDATE safety_cases SET status='Reviewing',reviewed_by=?,reviewed_at=? WHERE status='Received'`;
    const args = closing ? [who, now, q.outcome] : [who, now];
    const result = await db
      .prepare(sql + ' AND id=? AND ' + permitted)
      .bind(...args, q.ref, who, who, who)
      .run();
    insist(result.meta.changes, 'Case changed or unavailable. Refresh the queue.', 409);
  }
  const policy = await db
    .prepare('SELECT halted,version,changed_at FROM safety_policy WHERE singleton=1')
    .bind()
    .first();
  const cases = await db
    .prepare(
      `SELECT id,category,detail,status,created FROM safety_cases
    WHERE status IN ('Received','Reviewing') AND ${permitted} ORDER BY created LIMIT 50`,
    )
    .bind(who, who, who)
    .all();
  const holds = await db
    .prepare(
      `SELECT id,category,closed_at FROM safety_cases WHERE outcome='Restrictions applied'
    AND lifted_at IS NULL AND closed_at>? AND ${permitted} ORDER BY closed_at LIMIT 50`,
    )
    .bind(now - 7 * day, who, who, who)
    .all();
  const totals = await db
    .prepare(
      `SELECT count(*) AS openGroups,
    coalesce(sum(json_array_length(payload,'$.people')),0) AS memberships,
    coalesce(sum(json_array_length(payload,'$.rides')),0) AS rides,
    coalesce(sum((SELECT count(*) FROM json_each(payload,'$.rides') t WHERE json_extract(t.value,'$.status')='running')),0) AS running,
    coalesce(sum((SELECT count(*) FROM json_each(payload,'$.rides') t WHERE json_extract(t.value,'$.status')='cancelled')),0) AS cancelled,
    coalesce(sum((SELECT count(*) FROM json_each(payload,'$.requests') t WHERE json_extract(t.value,'$.status')='waiting' AND json_extract(t.value,'$.departure')>?)),0) AS waiting
    FROM ride_groups WHERE expires_at>?`,
    )
    .bind(now, now)
    .first();
  return { policy, cases: cases.results, holds: holds.results, totals };
}
