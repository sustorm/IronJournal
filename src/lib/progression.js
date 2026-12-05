// "Aim for next session" suggestions, computed from logged history.
//
// Double progression with the program's rep target as the TOP of a 3-rep
// range (target 7 → aim for 5–7, target 10 → 8–10; 5 or fewer is fixed):
//   1. Every working set hit the target last time → add one weight step and
//      drop back to the bottom of the range.
//   2. Otherwise keep the weight and add one rep to the first set that fell
//      short (7,6,6 → 7,7,6).
//   3. Same weight for 3 sessions with no rep gained in either of the last two
//      → stalled: drop ~10% and build back up from the top of the range.
// Assisted (reverseProgress) exercises run the same rules with the weight
// direction flipped: progress = less assistance.

const LOWER_BARBELL = /squat|deadlift|leg press|hip thrust|lunge|rdl|romanian/i;
const DUMBBELL = /\bdb\b|dumbbell/i;

const fmt = n => String(Math.round(n * 10) / 10);

function workingRows(rows) {
  const logged = (rows || [])
    .map(r => ({ w: parseFloat(r.weight), reps: r.reps || 0 }))
    .filter(r => !isNaN(r.w) && r.reps > 0);
  if (!logged.length) return null;
  return logged;
}

// The most recent sessions (newest first) where this exercise has at least
// one set with reps logged, reduced to { topW, reps[] } at the working
// weight. "Top" means heaviest load, or LEAST assistance for assisted work.
function historyFor(sessions, name, assisted) {
  const out = [];
  const sorted = [...sessions].sort((a, b) =>
    (b.weekKey || '').localeCompare(a.weekKey || '') || (new Date(b.date) - new Date(a.date))
  );
  for (const s of sorted) {
    const exRef = (s.exercises || []).find(e => e.name === name);
    if (!exRef) continue;
    const rows = workingRows(s.sets?.[exRef.id]);
    if (!rows) continue;
    const topW = assisted ? Math.min(...rows.map(r => r.w)) : Math.max(...rows.map(r => r.w));
    out.push({ topW, reps: rows.filter(r => r.w === topW).map(r => r.reps), allWeights: rows.map(r => r.w) });
    if (out.length >= 3) break;
  }
  return out;
}

function stepFor(exercise, topW, history) {
  if (exercise.reverseProgress) {
    // Assistance machines move in fixed stack steps; learn the step from the
    // weights actually logged, else assume 5.
    const ws = [...new Set(history.flatMap(h => h.allWeights))].sort((a, b) => a - b);
    let min = Infinity;
    for (let i = 1; i < ws.length; i++) if (ws[i] - ws[i - 1] >= 1) min = Math.min(min, ws[i] - ws[i - 1]);
    return isFinite(min) ? min : 5;
  }
  if (DUMBBELL.test(exercise.name)) return topW < 25 ? 2.5 : 5;
  if (LOWER_BARBELL.test(exercise.name)) return 5;
  return 2.5;
}

const sum = a => a.reduce((s, x) => s + x, 0);

export function computeAim(exercise, sessions) {
  if (!exercise || exercise.logType === 'duration') return null;
  const hi = Number(exercise.reps) || 0;
  const nSets = Number(exercise.sets) || 0;
  if (hi < 1 || nSets < 1) return null;
  // Low-rep targets (5 or fewer) are fixed: 3×5 means 5s, not 3–5.
  const lo = hi <= 5 ? hi : hi - 2;
  const assisted = !!exercise.reverseProgress;
  const history = historyFor(sessions || [], exercise.name, assisted);
  if (!history.length) return null;

  const last = history[0];
  // A set that wasn't logged last time is aimed at the bottom of the range.
  const lastReps = Array.from({ length: nSets }, (_, i) => last.reps[i] ?? lo);
  const step = stepFor(exercise, last.topW, history);
  const unit = assisted ? ' lb assist' : ' lb';
  const range = lo === hi ? `${hi}` : `${lo}–${hi}`;
  const lastStr = lastReps.join(', ');
  const base = { lastWeight: last.topW, sets: nSets };

  // 3. Stalled: three sessions at the same weight, no rep gained in either of
  // the last two sessions.
  if (history.length === 3 && history.every(h => h.topW === last.topW)) {
    const [t0, t1, t2] = history.map(h => sum(h.reps));
    const allHit = lastReps.every(r => r >= hi);
    if (!allHit && t0 <= t1 && t1 <= t2) {
      // Round away from the stalled weight so the reset is always at least
      // one full step.
      const w = assisted
        ? Math.max(last.topW + step, Math.ceil((last.topW * 1.1) / step) * step)
        : Math.max(0, Math.min(last.topW - step, Math.floor((last.topW * 0.9) / step) * step));
      if (w !== last.topW) {
        return {
          ...base, kind: 'reset', weight: w, reps: Array(nSets).fill(hi),
          headline: `↺ Reset to ${fmt(w)}${unit} × ${hi}`,
          reason: `Stuck at ${fmt(last.topW)} for 3 sessions · ${assisted ? 'add ~10% assist' : 'drop ~10%'}, rebuild`,
          cta: 'Tap to reset',
          done: `✓ ${fmt(w)}${unit} loaded · build back up`,
        };
      }
    }
  }

  // 1. Every set hit the top of the range → add weight.
  if (lastReps.every(r => r >= hi)) {
    const w = assisted ? Math.max(0, last.topW - step) : last.topW + step;
    return {
      ...base, kind: 'weight', weight: w, reps: Array(nSets).fill(lo),
      headline: `${assisted ? '↓' : '↑'} Aim ${fmt(w)}${unit} × ${range}`,
      reason: `${assisted ? '−' : '+'}${fmt(step)} lb${assisted ? ' assist' : ''} · you hit ${lastStr} last time`,
      cta: 'Tap to fill',
      done: `✓ ${fmt(w)}${unit} loaded · beat it rep by rep`,
    };
  }

  // 2. Same weight, one more rep on the first set that fell short.
  const idx = lastReps.findIndex(r => r < hi);
  const aimReps = lastReps.map((r, i) => (i === idx ? r + 1 : r));
  return {
    ...base, kind: 'reps', weight: last.topW, reps: aimReps,
    headline: `↑ Aim ${fmt(last.topW)}${unit} × ${aimReps.join(', ')}`,
    reason: `Same weight · one more rep on set ${idx + 1}`,
    cta: 'Tap to fill',
    done: `✓ ${fmt(last.topW)}${unit} loaded · go for ${aimReps[idx]} on set ${idx + 1}`,
  };
}
