import { uid, duid } from './helpers.js';
import { DAY_COLORS } from './constants.js';

function numOr(...vals) {
  for (const v of vals) {
    if (v === null || v === undefined || v === '') continue;
    const n = Number(v);
    if (!isNaN(n)) return n;
  }
  return undefined;
}

// Parses and validates a pasted import payload before anything gets applied.
// Accepts either a bare { days: [...] } object or a full export payload
// (see exportData.js) with { program: { days } }, so a round-tripped export
// can be pasted back with edits without needing to strip anything out.
// Field names tolerate both the internal program shape (sets/reps) and the
// export's (targetSets/targetReps/assisted), since an external LLM might use
// either. Returns { days, bodyweight, errors } — errors is non-empty if any
// part of the input couldn't be understood, so the caller can show exactly
// what's wrong before committing anything.
export function parseImportPayload(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { days: [], bodyweight: undefined, errors: [`Invalid JSON: ${e.message}`] };
  }

  const daysRaw = raw?.days || raw?.program?.days;
  if (!Array.isArray(daysRaw) || !daysRaw.length) {
    return { days: [], bodyweight: undefined, errors: ['No "days" array found in the pasted JSON.'] };
  }

  const errors = [];
  const days = daysRaw.map((d, i) => {
    const name = (d?.name || '').trim();
    if (!name) { errors.push(`Day ${i + 1} is missing a "name".`); return null; }
    const exercisesRaw = Array.isArray(d?.exercises) ? d.exercises : [];
    const exercises = [];
    exercisesRaw.forEach((ex, j) => {
      const exName = (ex?.name || '').trim();
      const sets = numOr(ex?.sets, ex?.targetSets);
      const reps = numOr(ex?.reps, ex?.targetReps);
      if (!exName || sets === undefined || reps === undefined) {
        errors.push(`"${name}" exercise ${j + 1} is missing name/sets/reps.`);
        return;
      }
      exercises.push({
        name: exName, sets, reps,
        note: ex?.note || '',
        logType: ex?.logType === 'duration' ? 'duration' : 'weight',
        reverseProgress: !!(ex?.assisted ?? ex?.reverseProgress),
      });
    });
    if (!exercises.length) { errors.push(`"${name}" has no valid exercises.`); return null; }
    return { name, focus: d?.focus || '', exercises };
  }).filter(Boolean);

  const bodyweight = numOr(raw?.bodyweightLbs, raw?.bodyweight);
  return { days, bodyweight, errors };
}

// Applies a parsed import onto the current program. A day is matched by name
// (case-insensitive) — a match REPLACES that day's exercise list wholesale;
// no match ADDS a new day. Days not mentioned in the import are left alone,
// so a partial import ("just redo Lower A") doesn't touch anything else.
// An exercise keeps its existing id when its name matches an exercise
// already in that day (case-insensitive) — preserves today's in-progress
// weights and graph/history continuity for anything that's really the same
// movement; only a genuinely new name gets a fresh id.
export function applyProgramImport(program, parsed) {
  const newProg = {
    ...program,
    days: program.days.map(d => ({ ...d, exercises: d.exercises.map(e => ({ ...e })) })),
  };
  if (parsed.bodyweight !== undefined) newProg.bodyweight = parsed.bodyweight;

  parsed.days.forEach(importDay => {
    const existing = newProg.days.find(d => d.name.toLowerCase() === importDay.name.toLowerCase());
    const existingIdByName = new Map(
      (existing?.exercises || []).map(e => [e.name.toLowerCase(), e.id])
    );
    const exercises = importDay.exercises.map(ex => ({
      id: existingIdByName.get(ex.name.toLowerCase()) || uid(),
      name: ex.name, sets: ex.sets, reps: ex.reps, note: ex.note,
      logType: ex.logType, reverseProgress: ex.reverseProgress,
    }));

    if (existing) {
      existing.exercises = exercises;
      if (importDay.focus) existing.focus = importDay.focus;
    } else {
      newProg.days.push({
        id: duid(),
        name: importDay.name,
        focus: importDay.focus,
        color: DAY_COLORS[newProg.days.length % DAY_COLORS.length],
        exercises,
      });
    }
  });

  return newProg;
}
