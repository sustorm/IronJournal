import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { DEFAULT_PROGRAM, DAY_COLORS } from './lib/constants.js';
import { dc, uid, duid, weekKey, getExSets, backfillSetDataFromHistory } from './lib/helpers.js';
import { storage } from './lib/storage.js';
import { computeAim } from './lib/progression.js';
import { sb } from './lib/supabase.js';
import { isDebugMode, DEBUG_SESSIONS } from './lib/debug.js';
import { useSyncStatus } from './hooks/useSyncStatus.js';
import TopBar from './components/TopBar.jsx';
import DayTabs from './components/DayTabs.jsx';
import LogScreen from './components/LogScreen.jsx';
import ProgressScreen from './components/ProgressScreen.jsx';
import EditScreen from './components/EditScreen.jsx';
import AddExModal from './components/AddExModal.jsx';
import EditExModal from './components/EditExModal.jsx';
import ImportProgramModal from './components/ImportProgramModal.jsx';
import BugReportModal from './components/BugReportModal.jsx';
import Toast from './components/Toast.jsx';
import LoadingOverlay from './components/LoadingOverlay.jsx';

export default function App() {
  const [loading, setLoading] = useState(true);
  const [program, setProgram] = useState(
    () => storage.getProgram() || dc(DEFAULT_PROGRAM)
  );
  const [setData, setSetData] = useState(() => storage.getSets());
  const [sessions, setSessions] = useState(() => storage.getSessions());
  const [aimAccepted, setAimAccepted] = useState(() => storage.getAims());
  const [currentDayId, setCurrentDayId] = useState(
    () => (storage.getProgram() || dc(DEFAULT_PROGRAM)).days[0]?.id || null
  );
  const [currentScreen, setCurrentScreen] = useState('log');
  const [addExModal, setAddExModal] = useState({ open: false, targetDayId: null });
  const [editExModal, setEditExModal] = useState({ open: false, exId: null, dayId: null });
  const [importOpen, setImportOpen] = useState(false);
  const [importVersion, setImportVersion] = useState(0);
  const [bugReportOpen, setBugReportOpen] = useState(false);
  const debounceRef = useRef(null);
  const toastRef = useRef(null);
  const addDayFormRef = useRef(null);
  const { sync, setSyncStatus } = useSyncStatus();

  const showToast = useCallback(msg => toastRef.current?.show(msg), []);

  // ── Load on mount ──
  useEffect(() => {
    if (isDebugMode) {
      // Seed debug sessions if this is the first debug visit
      if (!storage.getSessions().length) {
        storage.setSessions(DEBUG_SESSIONS);
        setSessions(DEBUG_SESSIONS);
      }
      setLoading(false);
      return;
    }

    async function load() {
      // Read straight from storage rather than the program/sessions state
      // variables — equivalent at mount time (that's exactly what their own
      // useState initializers read), but avoids this mount-only effect
      // "depending on" state it deliberately doesn't want to react to.
      let finalProgram = storage.getProgram() || dc(DEFAULT_PROGRAM);
      let finalSessions = storage.getSessions();
      try {
        const { data: progRow, error: pe } = await sb
          .from('program').select('data').eq('id', 'singleton').maybeSingle();
        if (!pe && progRow?.data) {
          finalProgram = progRow.data;
          setProgram(progRow.data);
          storage.setProgram(progRow.data);
          setCurrentDayId(progRow.data.days[0]?.id || null);
        }
        const { data: sessRows, error: se } = await sb
          .from('sessions').select('*').order('created_at', { ascending: false }).limit(60);
        if (!se && sessRows) {
          const mapped = sessRows.map(r => ({
            id: r.id, day: r.day_name, dayId: r.day_id, color: r.color,
            date: r.date, time: r.time, weekKey: r.week_key,
            sets: r.sets, exercises: r.exercises,
          }));
          finalSessions = mapped;
          setSessions(mapped);
          storage.setSessions(mapped);
        }
        // Self-heal the "last weight" pre-fill from durable session history
        // whenever local storage is missing it (cleared, a fresh device, or
        // iOS treating a re-added home-screen icon as a new storage bucket)
        // — this data was never itself synced to Supabase, only sessions are.
        const backfilled = backfillSetDataFromHistory(finalProgram, finalSessions, storage.getSets());
        setSetData(backfilled);
        storage.setSets(backfilled);
      } catch (e) {
        console.warn('Supabase load failed, using local cache:', e);
      }
      setLoading(false);
    }
    load();
  }, []);

  // ── Program persistence ──
  function saveProgram(newProgram) {
    setProgram(newProgram);
    storage.setProgram(newProgram);
    if (isDebugMode) return;
    setSyncStatus('syncing', 'saving…');
    sb.from('program')
      .upsert({ id: 'singleton', updated_at: new Date().toISOString(), data: newProgram }, { onConflict: 'id' })
      .then(({ error }) => {
        if (error) { console.warn('program sync failed:', error.message); setSyncStatus('err', 'sync failed'); }
        else setSyncStatus('ok', '✓ saved');
      });
  }

  function saveProgramDebounced(newProgram) {
    setProgram(newProgram);
    storage.setProgram(newProgram);
    if (isDebugMode) return;
    setSyncStatus('syncing', 'saving…');
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      sb.from('program')
        .upsert({ id: 'singleton', updated_at: new Date().toISOString(), data: newProgram }, { onConflict: 'id' })
        .then(({ error }) => {
          if (error) { console.warn('program sync failed:', error.message); setSyncStatus('err', 'sync failed'); }
          else setSyncStatus('ok', '✓ saved');
        });
    }, 600);
  }

  function updateBodyweight(bodyweight) {
    saveProgramDebounced({ ...program, bodyweight });
  }

  // ── setData mutations ──
  function updateWeight(exId, setIdx, value) {
    setSetData(prev => {
      const d = program.days.find(x => x.id === currentDayId);
      if (!d) return prev;
      const daySets = prev[d.id] || {};
      const ex = d.exercises.find(e => e.id === exId);
      const exSets = getExSets(prev, d.id, exId, ex);
      const next = [...exSets];
      next[setIdx] = { ...next[setIdx], weight: value };
      const newData = { ...prev, [d.id]: { ...daySets, [exId]: next } };
      storage.setSets(newData);
      return newData;
    });
  }

  function adjustReps(exId, setIdx, delta) {
    setSetData(prev => {
      const d = program.days.find(x => x.id === currentDayId);
      if (!d) return prev;
      const daySets = prev[d.id] || {};
      const ex = d.exercises.find(e => e.id === exId);
      const exSets = getExSets(prev, d.id, exId, ex);
      const next = [...exSets];
      next[setIdx] = { ...next[setIdx], reps: Math.max(0, (next[setIdx].reps || 0) + delta) };
      const newData = { ...prev, [d.id]: { ...daySets, [exId]: next } };
      storage.setSets(newData);
      return newData;
    });
  }

  function addSet(exId) {
    setSetData(prev => {
      const d = program.days.find(x => x.id === currentDayId);
      if (!d) return prev;
      const ex = d.exercises.find(e => e.id === exId);
      if (!ex) return prev;
      const daySets = prev[d.id] || {};
      const exSets = getExSets(prev, d.id, exId, ex);
      const lastWeight = exSets.length ? exSets[exSets.length - 1].weight : '';
      const next = [...exSets, { weight: lastWeight, reps: 0 }];
      const newData = { ...prev, [d.id]: { ...daySets, [exId]: next } };
      storage.setSets(newData);
      return newData;
    });
  }

  // Clears logged sets for one exercise so a swapped-in movement starts fresh
  // (getExSets lazily regenerates a zeroed array sized to the new exercise.sets).
  function resetExerciseSets(dayId, exId) {
    setSetData(prev => {
      const daySets = prev[dayId] || {};
      if (!(exId in daySets)) return prev;
      const { [exId]: _removed, ...rest } = daySets;
      const newData = { ...prev, [dayId]: rest };
      storage.setSets(newData);
      return newData;
    });
  }

  function deleteSet(exId, setIdx) {
    setSetData(prev => {
      const d = program.days.find(x => x.id === currentDayId);
      if (!d) return prev;
      const ex = d.exercises.find(e => e.id === exId);
      if (!ex) return prev;
      const exSets = getExSets(prev, d.id, exId, ex);
      if (exSets.length <= 1) return prev;
      const daySets = prev[d.id] || {};
      const newData = { ...prev, [d.id]: { ...daySets, [exId]: exSets.filter((_, i) => i !== setIdx) } };
      storage.setSets(newData);
      return newData;
    });
  }

  // ── Aim for next session ──
  // Accepting fills every set's weight with the aimed weight; undo puts back
  // last session's working weight (what the pre-fill would have shown).
  function setAllWeights(exId, weight) {
    setSetData(prev => {
      const d = program.days.find(x => x.id === currentDayId);
      if (!d) return prev;
      const ex = d.exercises.find(e => e.id === exId);
      if (!ex) return prev;
      const daySets = prev[d.id] || {};
      const next = getExSets(prev, d.id, exId, ex).map(r => ({ ...r, weight: String(weight) }));
      const newData = { ...prev, [d.id]: { ...daySets, [exId]: next } };
      storage.setSets(newData);
      return newData;
    });
  }

  function markAim(exId, on) {
    setAimAccepted(prev => {
      const day = { ...(prev[currentDayId] || {}) };
      if (on) day[exId] = true; else delete day[exId];
      const next = { ...prev, [currentDayId]: day };
      storage.setAims(next);
      return next;
    });
  }

  function acceptAim(exId, aim) {
    setAllWeights(exId, aim.weight);
    markAim(exId, true);
  }

  function undoAim(exId, aim) {
    setAllWeights(exId, aim.lastWeight);
    markAim(exId, false);
  }

  // ── Session save ──
  async function saveSession() {
    const d = program.days.find(x => x.id === currentDayId);
    if (!d) return;
    const entry = {
      id: 'dbg-' + Math.random().toString(36).slice(2, 8),
      day: d.name, dayId: d.id, color: d.color,
      date: new Date().toLocaleDateString(),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      weekKey: weekKey(new Date()),
      sets: dc(setData[d.id] || {}),
      // logType/reverseProgress are stamped as logged so history/graphing can
      // trust a session's own record instead of guessing once a later swap
      // (see handleEditExSwap) moves this id under a different name.
      exercises: d.exercises.map(e => ({
        id: e.id, name: e.name,
        logType: e.logType === 'duration' ? 'duration' : 'weight',
        reverseProgress: !!e.reverseProgress,
      })),
    };
    const newSessions = [entry, ...sessions].slice(0, 60);
    setSessions(newSessions);
    storage.setSessions(newSessions);

    // Reset reps to 0 but keep weights so the next session starts fresh.
    // Duration exercises use the same field to hold seconds and to derive
    // "done" (no reps to reset there) — carrying it forward would make a
    // brand new day look already completed, so clear it instead.
    const resetDay = {};
    Object.entries(entry.sets).forEach(([exId, rows]) => {
      const isDuration = d.exercises.find(e => e.id === exId)?.logType === 'duration';
      resetDay[exId] = rows.map(r => isDuration ? { weight: '', reps: 0 } : { ...r, reps: 0 });
    });
    const resetData = { ...setData, [d.id]: resetDay };
    setSetData(resetData);
    storage.setSets(resetData);
    const resetAims = { ...aimAccepted, [d.id]: {} };
    setAimAccepted(resetAims);
    storage.setAims(resetAims);

    showToast(`${d.name} saved!`);
    if (isDebugMode) return;
    const { data: inserted, error } = await sb.from('sessions').insert({
      day_name: entry.day, day_id: entry.dayId, color: entry.color,
      date: entry.date, time: entry.time, week_key: entry.weekKey,
      sets: entry.sets, exercises: entry.exercises,
    }).select('id').single();
    if (error) { console.warn('Session sync failed:', error.message); setSyncStatus('err', 'sync failed'); }
    else {
      setSyncStatus('ok', '✓ saved');
      if (inserted?.id) {
        setSessions(prev => {
          const updated = prev.map(s => s.id === entry.id ? { ...s, id: inserted.id } : s);
          storage.setSessions(updated);
          return updated;
        });
      }
    }
  }

  async function deleteSession(sessionId) {
    const updated = sessions.filter(s => s.id !== sessionId);
    setSessions(updated);
    storage.setSessions(updated);
    if (!isDebugMode) {
      const { error } = await sb.from('sessions').delete().eq('id', sessionId);
      if (error) console.warn('Session delete failed:', error.message);
    }
    showToast('Session deleted');
  }

  // ── Navigation ──
  function showScreen(name) {
    setCurrentScreen(name);
  }

  function switchDay(id) {
    setCurrentDayId(id);
    setCurrentScreen('log');
  }

  // ── Program mutations ──
  function editDayField(dayId, field, value) {
    const newProg = dc(program);
    const d = newProg.days.find(x => x.id === dayId);
    if (!d) return;
    d[field] = value;
    saveProgramDebounced(newProg);
  }

  function removeDay(dayId) {
    if (program.days.length <= 1) { showToast('Need at least one day'); return; }
    if (!confirm('Remove this day? Your session history is kept.')) return;
    const newProg = dc(program);
    newProg.days = newProg.days.filter(d => d.id !== dayId);
    if (currentDayId === dayId) setCurrentDayId(newProg.days[0]?.id || null);
    saveProgram(newProg);
    showToast('Day removed');
  }

  function addDay() {
    const container = addDayFormRef.current;
    if (!container) return;
    if (container.querySelector('#add-day-form')) {
      container.querySelector('#add-day-form').remove();
      return;
    }
    const form = document.createElement('div');
    form.id = 'add-day-form';
    form.style.cssText = 'padding:12px 16px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:10px;background:var(--surface2)';
    form.innerHTML = `
      <div style="font-size:var(--fs-xs);color:var(--muted);letter-spacing:1px;text-transform:uppercase">New Training Day</div>
      <input id="newDayName" class="edit-input" placeholder="Day name (e.g. Push Day)" style="width:100%"/>
      <input id="newDayFocus" class="edit-input" placeholder="Focus (e.g. Chest &amp; Shoulders)" style="width:100%"/>
      <div style="display:flex;gap:8px">
        <button id="addDayConfirmBtn" style="flex:1;min-height:44px;background:var(--accent);color:#080810;border:none;border-radius:8px;font-family:'DM Mono',monospace;font-size:var(--fs-sm);letter-spacing:1px;font-weight:600;cursor:pointer">Add Day</button>
        <button id="addDayCancelBtn" style="flex:1;min-height:44px;background:var(--faint);color:var(--muted);border:none;border-radius:8px;font-family:'DM Mono',monospace;font-size:var(--fs-sm);cursor:pointer">Cancel</button>
      </div>`;
    container.appendChild(form);

    form.querySelector('#addDayCancelBtn').addEventListener('click', () => form.remove());
    form.querySelector('#addDayConfirmBtn').addEventListener('click', () => {
      const name = form.querySelector('#newDayName').value.trim();
      if (!name) { showToast('Enter a day name'); return; }
      const focus = form.querySelector('#newDayFocus').value.trim();
      const newProg = dc(program);
      const color = DAY_COLORS[newProg.days.length % DAY_COLORS.length];
      newProg.days.push({ id: duid(), name, focus, color, exercises: [] });
      saveProgram(newProg);
      form.remove();
      showToast('Day added');
    });
    setTimeout(() => form.querySelector('#newDayName')?.focus(), 80);
  }

  function editExField(dayId, exId, field, value) {
    const newProg = dc(program);
    const d = newProg.days.find(x => x.id === dayId);
    const ex = d?.exercises.find(e => e.id === exId);
    if (!ex) return;
    ex[field] = value;
    saveProgramDebounced(newProg);
  }

  function removeExFromDay(dayId, exId) {
    const newProg = dc(program);
    const d = newProg.days.find(x => x.id === dayId);
    if (!d) return;
    d.exercises = d.exercises.filter(e => e.id !== exId);
    saveProgram(newProg);
    showToast('Exercise removed');
  }

  function reorderExercises(dayId, fromId, toId) {
    const newProg = dc(program);
    const d = newProg.days.find(x => x.id === dayId);
    if (!d) return;
    const fromIdx = d.exercises.findIndex(e => e.id === fromId);
    const toIdx = d.exercises.findIndex(e => e.id === toId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [item] = d.exercises.splice(fromIdx, 1);
    d.exercises.splice(toIdx, 0, item);
    saveProgram(newProg);
  }

  function handleAddExConfirm({ name, sets, reps, note, logType, reverseProgress }) {
    const newProg = dc(program);
    const d = newProg.days.find(x => x.id === addExModal.targetDayId);
    if (!d) return;
    d.exercises.push({ id: uid(), name, sets, reps, note, logType, reverseProgress });
    saveProgram(newProg);
    setAddExModal({ open: false, targetDayId: null });
    showToast('Exercise added');
  }

  function openEditEx(exId) {
    setEditExModal({ open: true, exId, dayId: currentDayId });
  }

  function handleEditExSave({ name, sets, reps, note, logType, reverseProgress }) {
    const newProg = dc(program);
    const d = newProg.days.find(x => x.id === editExModal.dayId);
    const ex = d?.exercises.find(e => e.id === editExModal.exId);
    if (!ex) return;
    Object.assign(ex, { name, sets, reps, note, logType, reverseProgress });
    saveProgram(newProg);
    setEditExModal({ open: false, exId: null, dayId: null });
    showToast('Exercise updated');
  }

  function handleEditExSwap(suggestion) {
    const newProg = dc(program);
    const d = newProg.days.find(x => x.id === editExModal.dayId);
    const ex = d?.exercises.find(e => e.id === editExModal.exId);
    if (!ex) return;
    Object.assign(ex, {
      name: suggestion.name,
      sets: suggestion.sets,
      reps: suggestion.reps,
      note: suggestion.note || '',
      logType: suggestion.logType === 'duration' ? 'duration' : suggestion.logType === 'weight' ? 'weight' : ex.logType,
    });
    saveProgram(newProg);
    resetExerciseSets(editExModal.dayId, editExModal.exId);
    setEditExModal({ open: false, exId: null, dayId: null });
    showToast('Exercise swapped');
  }

  function handleEditExDelete() {
    const newProg = dc(program);
    const d = newProg.days.find(x => x.id === editExModal.dayId);
    if (!d) return;
    d.exercises = d.exercises.filter(e => e.id !== editExModal.exId);
    saveProgram(newProg);
    setEditExModal({ open: false, exId: null, dayId: null });
    showToast('Exercise removed');
  }

  function handleImportApply(newProgram) {
    saveProgram(newProgram);
    setImportVersion(v => v + 1);
    showToast('Program updated');
  }

  const currentDay = program.days.find(d => d.id === currentDayId);
  const aims = useMemo(() => {
    const out = {};
    (currentDay?.exercises || []).forEach(ex => {
      const a = computeAim(ex, sessions);
      if (a) out[ex.id] = a;
    });
    return out;
  }, [currentDay, sessions]);
  const editDay = editExModal.dayId ? program.days.find(d => d.id === editExModal.dayId) : null;
  const editExercise = editExModal.exId
    ? editDay?.exercises.find(e => e.id === editExModal.exId)
    : null;

  if (loading) return <LoadingOverlay />;

  return (
    <>
      <TopBar
        sync={sync}
        currentScreen={currentScreen}
        debugMode={isDebugMode}
        onShowEdit={() => showScreen('edit')}
        onShowProgress={() => showScreen('progress')}
        onBack={() => showScreen('log')}
        onReportBug={() => setBugReportOpen(true)}
      />

      <DayTabs
        days={program.days}
        currentDayId={currentDayId}
        visible={currentScreen === 'log'}
        onSwitch={switchDay}
      />

      {currentScreen === 'log' && (
        <div className="screen active">
          <LogScreen
            day={currentDay}
            setData={setData}
            aims={aims}
            aimAccepted={aimAccepted}
            onAcceptAim={acceptAim}
            onUndoAim={undoAim}
            onWeightChange={updateWeight}
            onRepsAdj={adjustReps}
            onAddSet={addSet}
            onDeleteSet={deleteSet}
            onOpenAddEx={targetDayId => setAddExModal({ open: true, targetDayId })}
            onOpenEditEx={openEditEx}
            onSaveSession={saveSession}
          />
        </div>
      )}

      {currentScreen === 'progress' && (
        <div className="screen active">
          <ProgressScreen
            sessions={sessions}
            program={program}
            onDeleteSession={deleteSession}
            onBodyweightUpdate={updateBodyweight}
          />
        </div>
      )}

      {currentScreen === 'edit' && (
        <div className="screen active">
          <EditScreen
            program={program}
            onEditDayField={editDayField}
            onRemoveDay={removeDay}
            onAddDay={addDay}
            onEditExField={editExField}
            onRemoveEx={removeExFromDay}
            onAddEx={targetDayId => setAddExModal({ open: true, targetDayId })}
            onReorderEx={reorderExercises}
            addDayFormRef={addDayFormRef}
            onOpenImport={() => setImportOpen(true)}
            importVersion={importVersion}
          />
        </div>
      )}

      <AddExModal
        open={addExModal.open}
        onClose={() => setAddExModal({ open: false, targetDayId: null })}
        onConfirm={handleAddExConfirm}
      />

      <EditExModal
        open={editExModal.open}
        exercise={editExercise}
        day={editDay}
        allDays={program.days}
        onClose={() => setEditExModal({ open: false, exId: null, dayId: null })}
        onSave={handleEditExSave}
        onDelete={handleEditExDelete}
        onSwap={handleEditExSwap}
      />

      <ImportProgramModal
        open={importOpen}
        program={program}
        onClose={() => setImportOpen(false)}
        onApply={handleImportApply}
      />

      <BugReportModal
        open={bugReportOpen}
        onClose={() => setBugReportOpen(false)}
        showToast={showToast}
      />

      <Toast ref={toastRef} />
    </>
  );
}
