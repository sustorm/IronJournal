import { memo, useState } from 'react';
import SetRow from './SetRow.jsx';

function ExerciseCard({ exercise, dayColor, sets, aim, aimAccepted, onWeightChange, onRepsAdj, onAddSet, onDeleteSet, onOpenEdit, onAcceptAim, onUndoAim }) {
  const isDuration = exercise.logType === 'duration';
  const anyDone = sets.some(s => isDuration ? (parseFloat(s.weight) || 0) > 0 : s.reps > 0);
  // Bumped on every accept/undo so the weight cells replay their fill
  // animation (alternating between two identical keyframes restarts it).
  const [flash, setFlash] = useState(0);
  const accepted = !!(aim && aimAccepted);

  function accept() {
    setFlash(f => f + 1);
    onAcceptAim(exercise.id, aim);
  }
  function undo() {
    setFlash(f => f + 1);
    onUndoAim(exercise.id, aim);
  }

  return (
    <div className="ex-card">
      <div className="ex-top">
        <div style={{ flex: 1 }}>
          <div className="ex-name">{exercise.name}</div>
          <div className="ex-target">
            Target {exercise.sets}×{exercise.reps}{isDuration ? ' sec' : ''}
            {exercise.note ? ` · ${exercise.note}` : ''}
          </div>
        </div>
        <button className="ex-edit-btn" onClick={() => onOpenEdit(exercise.id)}>⚙️</button>
        <div
          className="ex-dot"
          style={
            anyDone
              ? { background: dayColor, borderColor: dayColor }
              : {}
          }
        />
      </div>
      {aim && (
        <div className={`aim-wrap${accepted ? ' accepted' : ''}${aim.kind === 'reset' ? ' reset' : ''}`}>
          <button
            type="button"
            className="aim-tile"
            onClick={accept}
            tabIndex={accepted ? -1 : 0}
            aria-hidden={accepted}
            aria-label={`${aim.headline}. ${aim.reason}. ${aim.cta}`}
          >
            <span className="aim-text">
              <span className="aim-head">{aim.headline}</span>
              <span className="aim-why">{aim.reason}</span>
            </span>
            <span className="aim-cta">{aim.cta}</span>
          </button>
          <div className="aim-done" aria-hidden={!accepted} aria-live="polite">
            <span className="aim-text">
              <span className="aim-head">{aim.done}</span>
              <span className="aim-why">Tap any set to change it</span>
            </span>
            <button type="button" className="aim-undo" onClick={undo} tabIndex={accepted ? 0 : -1}>Undo</button>
          </div>
        </div>
      )}
      <div className={`set-table${isDuration ? ' duration' : ''}`}>
        <div className="set-header">
          <div className="shc" />
          <div className="shc">{isDuration ? 'Duration' : 'Weight'}</div>
          <div className="shc c">{isDuration ? '' : 'Reps'}</div>
          <div className="shc" />
        </div>
        {sets.map((s, i) => (
          <SetRow
            key={i}
            exId={exercise.id}
            index={i}
            set={s}
            isDuration={isDuration}
            aimReps={accepted ? (aim.reps[i] ?? aim.reps.at(-1)) : undefined}
            aimWeight={aim && !accepted ? aim.weight : undefined}
            flash={flash}
            onWeightChange={onWeightChange}
            onRepsAdj={onRepsAdj}
            onDelete={onDeleteSet}
          />
        ))}
      </div>
      <button className="add-set-btn" onClick={() => onAddSet(exercise.id)}>
        ＋ &nbsp;Add Set
      </button>
    </div>
  );
}

export default memo(ExerciseCard);
