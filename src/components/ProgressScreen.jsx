import { memo, useMemo, useRef, useState } from 'react';
import ExerciseProgressChart from './ExerciseProgressChart.jsx';
import SessionDetailModal from './SessionDetailModal.jsx';
import { resolveExerciseTypes } from '../lib/helpers.js';
import { shareExportData } from '../lib/exportData.js';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.js';

function ProgressScreen({ sessions, program, onDeleteSession, onBodyweightUpdate }) {
  const [confirmDelete, setConfirmDelete] = useState(null); // session object to delete
  const [detailSession, setDetailSession] = useState(null); // session object to view
  useBodyScrollLock(!!confirmDelete); // SessionDetailModal locks its own separately
  const longPressTimer = useRef(null);
  const longPressFiredRef = useRef(false);
  const touchMovedRef = useRef(false);
  const [exportStatus, setExportStatus] = useState('idle'); // idle | sharing

  const { logTypes: exerciseLogTypes, reverseProgress: exerciseReverseProgress } = useMemo(
    () => resolveExerciseTypes(program, sessions),
    [program, sessions]
  );

  async function handleShare() {
    setExportStatus('sharing');
    try {
      await shareExportData(program, sessions);
    } catch (e) {
      console.warn('Export failed:', e);
    } finally {
      setExportStatus('idle');
    }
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
      <div className="progress-section">
        <div className="progress-section-title">Export</div>
        <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ color: 'var(--muted)', fontSize: 'var(--fs-sm)' }}>
            Export your full program and session history as JSON — hand it to Claude or ChatGPT for a deeper look.
          </div>
          <div style={{ display: 'flex' }}>
            <button className="modal-btn primary" onClick={handleShare} disabled={!sessions.length || exportStatus === 'sharing'}>
              {exportStatus === 'sharing' ? 'Preparing…' : '📤 Share Workout Data'}
            </button>
          </div>
        </div>
      </div>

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
          <div className="hist-list">
            {sessions.map((s, i) => (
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
            ))}
          </div>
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
    </div>
  );
}

export default memo(ProgressScreen);
