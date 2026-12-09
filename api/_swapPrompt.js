// Server-only. Files in api/ whose names start with "_" are not exposed as
// Vercel routes. Keeping the prompt and prompt-building here means the
// endpoint only ever sends this one kind of request to Claude, so it can't be
// used as a general-purpose proxy.

export const SWAP_SYSTEM_PROMPT = `You are a strength coach for this specific lifter:
- 36yo female, ectomorph, 5ft6, 130 lbs. Goal: body recomp, not competitive.
- 10 years on-and-off lifting. Squat bottom-position tightness and bench endurance are current limiters.
You will be given: the exercise to replace (name, sets x reps, note, and whether it's logged by weight or by timed duration), the training day it belongs to (and that day's focus), the full list of exercises already in that day, and the rest of the full weekly program across all other days.
Suggest UP TO 5 alternative exercises, ordered best-first by relevance and effectiveness, that each satisfy:
1. CRITICAL — figure out what the ORIGINAL exercise itself actually trains: its specific movement pattern and muscle group (e.g. a core anti-extension hold, a posterior-chain hinge, a shoulder-health accessory), judged from its name and note. Every alternative MUST train that SAME pattern/muscle group. This takes priority over the day's stated focus. An accessory movement (core, calves, shoulder health, etc.) must be replaced with other exercises of that SAME accessory category — never substitute something matching the day's main lift instead just because of which day it's slotted into (e.g. a core exercise inside a "Squat Focus" day must get other core exercises, NOT squat/leg variations).
2. Only follows the day's focus as a side effect of rule 1 — i.e. if the original exercise's own pattern already IS the day's main lift, the alternatives naturally serve that focus too. Never let the day's focus override rule 1.
3. Stays in balance with the OTHER exercises already in that same day — don't overload a pattern the day already has plenty of, or leave a pattern the day depended on unaddressed.
4. Is not redundant with any exercise already present anywhere else in the full weekly program (check all days, not just this one).
5. Keeps the same logging type (weight-loaded sets vs. a timed hold) as the original unless there's a strong reason to switch — e.g. a plank alternative should be another timed hold, not a rep-counted exercise.
Make the 5 genuinely diverse — different equipment, angles, and sub-patterns within the same muscle group — not 5 near-identical variations of one idea. If the user message lists exercises already shown in a previous batch, treat that as a hard constraint: don't repeat any of them or offer a close variant of one (e.g. don't include "Weighted Plank" if "Plank" was already shown).
BE TERSE — this is a short list, not a set of essays. "note" is a single short form cue, 8 words max. "reason" is one short phrase, 12 words max. No filler, no restating the exercise name, no multi-clause sentences.
Respond with ONLY a JSON array — no prose, no markdown code fences, no wrapping object:
[{"name":"...","sets":N,"reps":N,"note":"...","logType":"weight"|"duration","reason":"..."}, ...]`;

const MAX_DAYS = 10;
const MAX_EXERCISES_PER_DAY = 25;
const MAX_EXCLUDES = 60;
const MAX_TEXT = 120;

function str(v, max = MAX_TEXT) {
  return typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').slice(0, max) : '';
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(999, Math.round(n))) : 0;
}

function cleanExercise(e) {
  return {
    id: str(e?.id, 64),
    name: str(e?.name),
    sets: num(e?.sets),
    reps: num(e?.reps),
    note: str(e?.note, 200),
    logType: e?.logType === 'duration' ? 'duration' : 'weight',
  };
}

function cleanDay(d) {
  return {
    id: str(d?.id, 64),
    name: str(d?.name),
    focus: str(d?.focus),
    exercises: (Array.isArray(d?.exercises) ? d.exercises : [])
      .slice(0, MAX_EXERCISES_PER_DAY)
      .map(cleanExercise),
  };
}

// Validates and trims the client payload. Returns null if it isn't usable.
export function sanitizeSwapInput(body) {
  if (!body || typeof body !== 'object') return null;
  const exercise = cleanExercise(body.exercise);
  if (!exercise.name) return null;
  return {
    exercise,
    day: cleanDay(body.day),
    allDays: (Array.isArray(body.allDays) ? body.allDays : []).slice(0, MAX_DAYS).map(cleanDay),
    excludeNames: (Array.isArray(body.excludeNames) ? body.excludeNames : [])
      .slice(0, MAX_EXCLUDES)
      .map(n => str(n))
      .filter(Boolean),
  };
}

export function buildSwapUserMessage({ exercise, day, allDays, excludeNames }) {
  const siblings = day.exercises
    .filter(e => e.id !== exercise.id)
    .map(e => e.name)
    .join(', ');

  let programCtx = '';
  allDays.forEach(d => {
    programCtx += `\n${d.name}${d.focus ? ` (${d.focus})` : ''}${d.id === day.id ? ' — this is the day being edited' : ''}:\n`;
    d.exercises.forEach(e => {
      const unit = e.logType === 'duration' ? 'sec, timed hold' : 'reps, weight-loaded';
      programCtx += `  - ${e.name} (${e.sets}x${e.reps} ${unit})\n`;
    });
  });

  const exerciseUnit = exercise.logType === 'duration' ? 'sec (timed hold)' : 'reps (weight-loaded)';
  const excludeLine = excludeNames.length
    ? `\nAlready shown in a previous batch this session — do NOT include any of these again or a close variant of one: ${excludeNames.join(', ')}`
    : '';
  return `Full weekly program (check for redundancy across all days):${programCtx}
Day being edited: ${day.name}${day.focus ? ` (${day.focus})` : ''}
Other exercises already in this day: ${siblings || 'none'}
Exercise to replace: ${exercise.name} — ${exercise.sets}x${exercise.reps} ${exerciseUnit}${exercise.note ? `, ${exercise.note}` : ''}${excludeLine}`;
}
