export const dc = x => JSON.parse(JSON.stringify(x));
export const uid = () => 'ex-' + Math.random().toString(36).slice(2, 9);
export const duid = () => 'day-' + Math.random().toString(36).slice(2, 9);

export function weekKey(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - x.getDay());
  return x.toISOString().slice(0, 10);
}

export function getExSets(setData, dayId, exId, exercise) {
  return setData?.[dayId]?.[exId]
    ?? Array.from({ length: exercise.sets }, () => ({ weight: '', reps: 0 }));
}

// Sorts sessions chronologically by weekKey (a reliable YYYY-MM-DD string),
// falling back to the locale date string as a same-week tiebreaker. Never
// trust an incoming sessions array's own order — it's newest-first in
// production but that isn't guaranteed everywhere (e.g. debug fixtures).
export function sortSessionsByWeek(sessions) {
  return [...sessions].sort((a, b) =>
    (a.weekKey || '').localeCompare(b.weekKey || '') || (new Date(a.date) - new Date(b.date))
  );
}

// The "last weight you lifted" pre-fill has always lived only in local
// device storage (setData/ij_sets4), never synced to Supabase — so it's
// wiped by anything that clears local storage (browser data clear, iOS
// treating a re-added home-screen icon as a fresh storage bucket, a new
// device, etc.), even though the actual session history is completely
// safe in the cloud. This rebuilds any MISSING local entries from that
// durable history so the feature self-heals instead of just staying
// blank. Matches exercises by name (stable across id changes from a
// swap) and never overwrites setData that already has real content.
// For assisted (reverseProgress) exercises, less assistance weight means more
// strength, but more reps also means more strength — plotting raw weight x
// reps volume pits those two signals against each other (less assist + more
// reps can raise "volume" even though the lifter clearly got stronger). This
// converts logged assistance weight into effective load lifted, anchored to
// bodyweight if known (else the heaviest assistance ever logged for this
// exercise, so it's at least self-consistent), so less assistance and more
// reps both push the number the same direction: up is always "stronger",
// same as every other exercise.
export function assistAnchor(sessions, exerciseName, bodyweight) {
  if (bodyweight) return bodyweight;
  let max = 0;
  sessions.forEach(s => {
    const exRef = (s.exercises || []).find(e => e.name === exerciseName);
    if (!exRef) return;
    (s.sets?.[exRef.id] || []).forEach(r => {
      const w = parseFloat(r.weight);
      if (!isNaN(w) && w > max) max = w;
    });
  });
  return max;
}

export function assistedEffectiveValue(rows, anchor) {
  return rows.reduce((sum, r) => {
    const w = parseFloat(r.weight);
    if (isNaN(w)) return sum;
    return sum + Math.max(0, anchor - w) * (r.reps || 0);
  }, 0);
}

// Epley estimated 1RM for a single set. Used to normalize progress across
// rep-scheme changes (ramping to a top single vs. straight sets, 3x5 vs.
// 5x3, etc.) that make raw volume or top-weight look like regression even
// when the lifter is actually stronger — e.g. a straight 130x5 has a HIGHER
// e1RM (~152) than a ramp that only ever touched 135 for one single (135),
// even though the ramp's peak weight plots higher on a top-weight chart.
export function estimatedOneRepMax(weight, reps) {
  return weight * (1 + reps / 30);
}

// A session's best working set by e1RM, not the sum of its sets — the
// question this answers is "how strong is this lift right now," not "how
// much total work got done" (that's volume, a separate metric). Taking the
// single best set also means submaximal warmup sets naturally don't drag the
// number down the way they would in a volume total.
export function bestSessionE1RM(rows) {
  return rows.reduce((max, r) => {
    const w = parseFloat(r.weight);
    if (isNaN(w) || !r.reps) return max;
    return Math.max(max, estimatedOneRepMax(w, r.reps));
  }, 0);
}

// Exercise name -> logType/reverseProgress. Starts from the current program;
// a name the current program no longer has (renamed away via a swap — same
// underlying id, new name; see handleEditExSwap in App.jsx) falls back to
// whatever the session itself recorded (saveSession stamps this going
// forward), then to a heuristic for older sessions saved before that existed:
// a duration set's reps is never incremented (see SetRow), so a name whose
// logged rows are mostly reps === 0 was a duration hold. Majority rather than
// "every row" tolerates a stray legacy reps:1 predating the duration UI.
export function resolveExerciseTypes(program, sessions) {
  const logTypes = {};
  const reverse = {};
  (program?.days || []).forEach(d => {
    (d.exercises || []).forEach(ex => {
      logTypes[ex.name] = ex.logType === 'duration' ? 'duration' : 'weight';
      reverse[ex.name] = !!ex.reverseProgress;
    });
  });

  const unresolvedRows = {}; // name -> logged rows across all its sessions
  (sessions || []).forEach(sess => {
    (sess.exercises || []).forEach(exRef => {
      if (exRef.name in logTypes) return;
      if (exRef.logType) {
        logTypes[exRef.name] = exRef.logType === 'duration' ? 'duration' : 'weight';
        reverse[exRef.name] = !!exRef.reverseProgress;
        return;
      }
      const rows = (sess.sets?.[exRef.id] || []).filter(r => r.weight !== '' || r.reps > 0);
      if (!rows.length) return;
      (unresolvedRows[exRef.name] || (unresolvedRows[exRef.name] = [])).push(...rows);
    });
  });
  Object.entries(unresolvedRows).forEach(([name, rows]) => {
    if (name in logTypes) return; // already resolved via a recorded logType above
    const zeroRepRows = rows.filter(r => !r.reps).length;
    logTypes[name] = zeroRepRows > rows.length / 2 ? 'duration' : 'weight';
  });

  return { logTypes, reverseProgress: reverse };
}

export function backfillSetDataFromHistory(program, sessions, existingSetData) {
  const next = { ...existingSetData };
  (program?.days || []).forEach(day => {
    const daySets = { ...(next[day.id] || {}) };
    let changed = false;
    (day.exercises || []).forEach(ex => {
      const existing = daySets[ex.id];
      const hasRealData = existing?.some(r => r.weight !== '' || r.reps > 0);
      if (hasRealData) return;
      if (ex.logType === 'duration') return; // never carry duration forward — see saveSession
      const matches = sessions.filter(s => (s.exercises || []).some(e => e.name === ex.name));
      if (!matches.length) return;
      const mostRecent = sortSessionsByWeek(matches).at(-1);
      const exRef = mostRecent.exercises.find(e => e.name === ex.name);
      const lastRows = mostRecent.sets?.[exRef.id];
      if (!lastRows?.length) return;
      daySets[ex.id] = Array.from({ length: ex.sets }, (_, i) => ({
        weight: lastRows[i]?.weight ?? lastRows.at(-1).weight ?? '',
        reps: 0,
      }));
      changed = true;
    });
    if (changed) next[day.id] = daySets;
  });
  return next;
}
