import { memo } from 'react';

function SetRow({ exId, index, set, isDuration, aimReps, aimWeight, flash, onWeightChange, onRepsAdj, onDelete }) {
  // A duration set is "done" once a time is entered — there's no separate
  // rep count to track, so the stepper is hidden entirely for these rows.
  const done = isDuration ? (parseFloat(set.weight) || 0) > 0 : set.reps > 0;
  // After an aim is accepted, an unlogged set shows the aimed reps as a
  // faint ghost, and the first + jumps straight to that number.
  const ghost = !isDuration && set.reps === 0 && aimReps > 0;
  const flashClass = flash ? ` aim-flash-${flash % 2}` : '';
  return (
    <div className={`set-row${done ? ' done' : ''}${flashClass}`} style={{ '--d': `${80 + index * 90}ms` }}>
      <div className="set-num">{index + 1}</div>
      <input
        className="set-weight"
        type="number"
        inputMode="decimal"
        placeholder={isDuration ? 'sec' : aimWeight !== undefined ? String(aimWeight) : 'lbs'}
        value={set.weight}
        onChange={e => onWeightChange(exId, index, e.target.value)}
        onFocus={e => e.target.select()}
      />
      {!isDuration && (
        <div className="stepper">
          <button className="sbtn" onClick={() => onRepsAdj(exId, index, -1)}>−</button>
          <div className={`sval${set.reps === 0 && !ghost ? ' z' : ''}${ghost ? ' ghost' : ''}`}>{ghost ? aimReps : set.reps}</div>
          <button className="sbtn" onClick={() => onRepsAdj(exId, index, ghost ? aimReps : +1)}>＋</button>
        </div>
      )}
      <button className="set-del" onClick={() => onDelete(exId, index)}>×</button>
    </div>
  );
}

export default memo(SetRow);
