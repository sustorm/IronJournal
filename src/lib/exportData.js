import { resolveExerciseTypes, sortSessionsByWeek } from './helpers.js';
import { sb } from './supabase.js';
import { isDebugMode } from './debug.js';

// A number-or-null weight: '' means bodyweight/no added load, not zero.
function cleanWeight(weight) {
  const n = parseFloat(weight);
  return isNaN(n) ? null : n;
}

// The app only keeps the most recent 60 sessions locally (see App.jsx), so an
// export needs its own unbounded read straight from Supabase. Paginated with
// .range() rather than a single unlimited select, since PostgREST caps a
// single response at 1000 rows by default.
async function fetchAllSessions() {
  const pageSize = 1000;
  const all = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await sb
      .from('sessions')
      .select('*')
      .order('created_at', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data?.length) break;
    all.push(...data);
    if (data.length < pageSize) break;
  }
  return all.map(r => ({
    id: r.id, day: r.day_name, dayId: r.day_id, color: r.color,
    date: r.date, time: r.time, weekKey: r.week_key,
    sets: r.sets, exercises: r.exercises,
  }));
}

// Builds a self-contained, LLM-friendly snapshot of the program and full
// session history — no internal ids/colors, and exercise log type/assisted
// status resolved and attached inline so a downstream reader doesn't need to
// cross-reference anything to make sense of the numbers.
export function buildExportPayload(program, sessions) {
  const { logTypes, reverseProgress } = resolveExerciseTypes(program, sessions);

  return {
    exportedAt: new Date().toISOString(),
    bodyweightLbs: program?.bodyweight ?? null,
    notes: 'Weight is in lbs unless logType is "duration", in which case weight holds seconds held. "assisted" exercises use a machine/band that helps the movement — less weight (more assistance reduction) means more strength, the opposite of a normal lift.',
    program: {
      days: (program?.days || []).map(d => ({
        name: d.name,
        focus: d.focus || '',
        exercises: (d.exercises || []).map(ex => ({
          name: ex.name,
          targetSets: ex.sets,
          targetReps: ex.reps,
          logType: ex.logType === 'duration' ? 'duration' : 'weight',
          assisted: !!ex.reverseProgress,
          note: ex.note || '',
        })),
      })),
    },
    sessions: sortSessionsByWeek(sessions || []).map(sess => ({
      date: sess.date,
      time: sess.time,
      day: sess.day,
      exercises: (sess.exercises || []).flatMap(exRef => {
        const rows = (sess.sets?.[exRef.id] || []).filter(r => r.weight !== '' || r.reps > 0);
        if (!rows.length) return [];
        return [{
          name: exRef.name,
          logType: logTypes[exRef.name] || 'weight',
          assisted: !!reverseProgress[exRef.name],
          sets: rows.map(r => ({ weight: cleanWeight(r.weight), reps: r.reps || 0 })),
        }];
      }),
    })),
  };
}

// Shares the export as a file via the native share sheet (lets you send it
// straight to the Claude/ChatGPT app, Files, AirDrop, etc. from an iOS/Android
// PWA) and falls back to a plain download where Web Share's file support
// isn't available (most desktop browsers). Fetches the FULL session history
// from Supabase rather than using the passed-in (60-capped) local sessions,
// falling back to those only if that fetch fails, e.g. offline.
export async function shareExportData(program, sessions) {
  let fullSessions = sessions;
  if (!isDebugMode) {
    try {
      fullSessions = await fetchAllSessions();
    } catch (e) {
      console.warn('Fetching full session history failed, exporting locally cached sessions instead:', e);
    }
  }
  const payload = buildExportPayload(program, fullSessions);
  const filename = `iron-journal-export-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([JSON.stringify(payload, null, 2)], filename, { type: 'application/json' });

  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Iron Journal export' });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return; // user cancelled the share sheet
      console.warn('navigator.share failed, falling back to download:', e);
    }
  }

  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
