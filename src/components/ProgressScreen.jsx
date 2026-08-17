import { memo, useMemo, useRef, useState } from 'react';
import ExerciseProgressChart from './ExerciseProgressChart.jsx';
import SessionDetailModal from './SessionDetailModal.jsx';
import QuarterlyReflectionModal from './QuarterlyReflectionModal.jsx';
import { getQuarterlyReflection } from '../lib/coach.js';
import { sortSessionsByWeek, assistAnchor, assistedEffectiveValue } from '../lib/helpers.js';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.js';

const REFLECTION_INTERVAL_DAYS = 90;
const REFLECTION_SNOOZE_DAYS = 7;
const REFLECTION_MIN_HISTORY_DAYS = 30; // don't prompt a brand-new user with barely any data

function daysSince(iso) {
  if (!iso) return Infinity;
  return (Date.now() - new Date(iso).getTime()) / 86400000;
}

// Total volume per exercise, first vs. last logged value within the period —
// used as an approximate PR/trend indicator for the reflection. Assisted
// exercises use effective load (see assistedEffectiveValue) instead of raw
// volume, so increasing is always "stronger" — same as every other exercise,
// no special-casing for the AI.
function buildReflectionSummary(sessions, exerciseLogTypes, exerciseReverseProgress, periodStart, bodyweight) {
  const inPeriod = sessions.filter(s => new Date(s.date) >= periodStart);
  const weekKeys = new Set(inPeriod.map(s => s.weekKey));
  const anchors = new Map(); // exercise name -> assist anchor, computed once per exercise
  const perExercise = {};
  inPeriod.forEach(sess => {
    (sess.exercises || []).forEach(exRef => {
      const isDuration = exerciseLogTypes[exRef.name] === 'duration';
      const isAssisted = !isDuration && exerciseReverseProgress[exRef.name];
      const rows = sess.sets?.[exRef.id] || [];
      let value;
      if (isDuration) {
        value = rows.reduce((s, r) => s + (parseFloat(r.weight) || 0), 0);
      } else if (isAssisted) {
        if (!anchors.has(exRef.name)) anchors.set(exRef.name, assistAnchor(sessions, exRef.name, bodyweight));
        value = assistedEffectiveValue(rows, anchors.get(exRef.name));
      } else {
        value = rows.reduce((s, r) => s + (parseFloat(r.weight) || 0) * r.reps, 0);
      }
      if (!value) return;
      if (!perExercise[exRef.name]) perExercise[exRef.name] = [];
      perExercise[exRef.name].push({ date: sess.date, weekKey: sess.weekKey, value });
    });
  });
  Object.keys(perExercise).forEach(name => {
    perExercise[name] = sortSessionsByWeek(perExercise[name]);
  });

  const avgPerWeek = weekKeys.size ? (inPeriod.length / weekKeys.size).toFixed(1) : '0';
  let summary = `Period: ${periodStart.toLocaleDateString()} to ${new Date().toLocaleDateString()}\n`;
  summary += `Sessions logged: ${inPeriod.length} across ${weekKeys.size} distinct week${weekKeys.size === 1 ? '' : 's'} (~${avgPerWeek} sessions/week average)\n\n`;
  summary += 'Per-exercise trend (first logged volume this period -> last logged volume this period):\n';
  Object.entries(perExercise).forEach(([name, arr]) => {
    const tag = exerciseReverseProgress[name] ? ' [ASSISTED]' : '';
    const unit = exerciseLogTypes[name] === 'duration' ? 'sec' : exerciseReverseProgress[name] ? 'lbs (effective load)' : 'lbs (vol)';
    summary += `${name}${tag}: ${Math.round(arr[0].value)} -> ${Math.round(arr[arr.length - 1].value)} ${unit} (${arr.length} sessions)\n`;
  });
  return summary;
}

function ProgressScreen({ sessions, program, onDeleteSession, memory, reflection, onReflectionUpdate, onBodyweightUpdate }) {
  const [confirmDelete, setConfirmDelete] = useState(null); // session object to delete
  const [detailSession, setDetailSession] = useState(null); // session object to view
  useBodyScrollLock(!!confirmDelete); // SessionDetailModal locks its own separately
  const longPressTimer = useRef(null);
  const longPressFiredRef = useRef(false);
  const touchMovedRef = useRef(false);
  const [reflectionModalOpen, setReflectionModalOpen] = useState(false);
  const [reflectionStatus, setReflectionStatus] = useState('idle'); // idle | loading | error

  // Exercise name -> logType/reverseProgress, from the current program.
  // Exercises no longer in the program (renamed away via a swap — same
  // underlying id, new name; see handleEditExSwap) have no entry here.
  const { exerciseLogTypes, exerciseReverseProgress } = useMemo(() => {
    const logTypes = {};
    const reverse = {};
    (program?.days || []).forEach(d => {
      (d.exercises || []).forEach(ex => {
        logTypes[ex.name] = ex.logType === 'duration' ? 'duration' : 'weight';
        reverse[ex.name] = !!ex.reverseProgress;
      });
    });

    // Fall back for names the current program no longer has. Can't borrow
    // the *current* exercise sharing that id, since a swap can legitimately
    // flip weight<->duration (e.g. Plank -> Pallof Press Hold both stayed
    // duration, but Dead Bug -> Hollow Body Hold went weight -> duration).
    // Prefer whatever the session itself recorded (saveSession stamps this
    // going forward — see App.jsx), which is exact. For older sessions saved
    // before that existed, infer from how it was actually logged: a duration
    // set's reps is never incremented (see SetRow), so a name whose logged
    // rows are mostly reps === 0 was a duration hold. Majority rather than
    // "every row" because a handful of this lifter's earliest sessions have
    // a stray reps:1 predating the duration UI, not real rep tracking.
    const unresolvedRows = {}; // name -> logged rows across all its sessions
    sessions.forEach(sess => {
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

    return { exerciseLogTypes: logTypes, exerciseReverseProgress: reverse };
  }, [program, sessions]);

  const sortedByWeek = useMemo(() => sortSessionsByWeek(sessions), [sessions]);

  const reflectionDue = useMemo(() => {
    if (!sessions.length) return false;
    if (reflection?.lastSnoozedAt && daysSince(reflection.lastSnoozedAt) < REFLECTION_SNOOZE_DAYS) return false;
    if (reflection?.lastGeneratedAt) return daysSince(reflection.lastGeneratedAt) >= REFLECTION_INTERVAL_DAYS;
    const earliest = sortedByWeek[0];
    return !!earliest && daysSince(earliest.date) >= REFLECTION_MIN_HISTORY_DAYS;
  }, [sessions, reflection, sortedByWeek]);

  const isFirstReflection = !reflection?.lastGeneratedAt;

  function getReflectionPeriodStart() {
    if (reflection?.lastGeneratedAt) return new Date(reflection.lastGeneratedAt);
    const earliest = sortedByWeek[0];
    return earliest ? new Date(earliest.date) : new Date(Date.now() - REFLECTION_INTERVAL_DAYS * 86400000);
  }

  async function handleGenerateReflection() {
    setReflectionStatus('loading');
    try {
      const periodStart = getReflectionPeriodStart();
      const summary = buildReflectionSummary(sessions, exerciseLogTypes, exerciseReverseProgress, periodStart, program?.bodyweight);
      const text = await getQuarterlyReflection(summary, memory);
      onReflectionUpdate({
        lastGeneratedAt: new Date().toISOString(),
        lastSnoozedAt: null,
        text,
        periodStart: periodStart.toISOString(),
        periodEnd: new Date().toISOString(),
      });
      setReflectionStatus('idle');
    } catch (e) {
      console.warn('getQuarterlyReflection failed:', e);
      setReflectionStatus('error');
    }
  }

  function handleSnoozeReflection(e) {
    e.stopPropagation();
    onReflectionUpdate({ ...(reflection || {}), lastSnoozedAt: new Date().toISOString() });
  }

  function startLongPress(session) {
    longPressFiredRef.current = false;
    touchMovedRef.current = false;
    longPressTimer.current = setTimeout(() => {
      longPressFiredRef.current = true;
      setConfirmDelete(session);
    }, 500);
  }

  function cancelLongPressForMove() {
    touchMovedRef.current = true;
    clearTimeout(longPressTimer.current);
  }

  // A tap that's neither a long-press (delete) nor a scroll opens the detail view.
  function endLongPress(session) {
    clearTimeout(longPressTimer.current);
    if (!longPressFiredRef.current && !touchMovedRef.current) {
      setDetailSession(session);
    }
  }

  return (
    <div className="progress-wrap">
      {reflectionDue && (
        <div
          className="progress-section"
          style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', cursor: 'pointer' }}
          onClick={() => setReflectionModalOpen(true)}
        >
          <div>
            <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text)' }}>
              🗓️ Ready for {isFirstReflection ? 'your first check-in' : 'a quarterly check-in'}?
            </div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)', marginTop: '2px' }}>Tap for a deeper look at your progress</div>
          </div>
          <button
            onClick={handleSnoozeReflection}
            aria-label="Not now"
            style={{ background: 'transparent', border: 'none', color: 'var(--muted)', fontSize: '18px', cursor: 'pointer', padding: '4px', lineHeight: 1 }}
          >
            ✕
          </button>
        </div>
      )}
      {!reflectionDue && reflection?.text && (
        <div
          className="progress-section"
          style={{ padding: '14px 16px', cursor: 'pointer', fontSize: 'var(--fs-sm)', color: 'var(--muted)' }}
          onClick={() => setReflectionModalOpen(true)}
        >
          📄 Quarterly reflection available — tap to view
        </div>
      )}
      <ExerciseProgressChart
        sessions={sessions}
        exerciseLogTypes={exerciseLogTypes}
        exerciseReverseProgress={exerciseReverseProgress}
        bodyweight={program?.bodyweight}
        onBodyweightUpdate={onBodyweightUpdate}
      />

      <div className="progress-section">
        <div className="progress-section-title">Session History</div>
        {sessions.length === 0 ? (
          <div className="hist-empty">No sessions saved yet.</div>
        ) : (
          sessions.map((s, i) => (
            <div
              key={s.id || i}
              className="hist-row"
              onTouchStart={e => { e.preventDefault(); startLongPress(s); }}
              onTouchEnd={() => endLongPress(s)}
              onTouchMove={cancelLongPressForMove}
              onClick={() => setDetailSession(s)}
              onContextMenu={e => { e.preventDefault(); setConfirmDelete(s); }}
              style={{ cursor: 'pointer' }}
            >
              <span style={{ color: s.color }}>{s.day}</span>
              <span style={{ color: 'var(--muted)' }}>{s.date} · {s.time}</span>
            </div>
          ))
        )}
      </div>
      {confirmDelete && (
        <div className="modal-overlay open" style={{ alignItems: 'center' }} onClick={() => setConfirmDelete(null)}>
          <div className="modal-box" onClick={e => e.stopPropagation()}>
            <div className="modal-title">Delete session?</div>
            <div className="modal-sub" style={{ color: confirmDelete.color }}>{confirmDelete.day}</div>
            <div className="modal-sub">{confirmDelete.date} · {confirmDelete.time}</div>
            <div className="modal-actions">
              <button className="modal-btn modal-btn-cancel" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="modal-btn modal-btn-delete" onClick={() => { onDeleteSession(confirmDelete.id); setConfirmDelete(null); }}>Delete</button>
            </div>
          </div>
        </div>
      )}
      <SessionDetailModal
        session={detailSession}
        exerciseLogTypes={exerciseLogTypes}
        onClose={() => setDetailSession(null)}
      />
      <QuarterlyReflectionModal
        open={reflectionModalOpen}
        status={reflectionStatus}
        text={reflection?.text}
        periodStart={reflection?.periodStart}
        periodEnd={reflection?.periodEnd}
        onGenerate={handleGenerateReflection}
        onClose={() => setReflectionModalOpen(false)}
      />
    </div>
  );
}

export default memo(ProgressScreen);
