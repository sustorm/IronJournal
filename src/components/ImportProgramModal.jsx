import { useRef, useState } from 'react';
import { parseImportPayload, applyProgramImport } from '../lib/importProgram.js';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.js';

export default function ImportProgramModal({ open, program, onClose, onApply }) {
  useBodyScrollLock(open);
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState(null); // { days, bodyweight, errors }
  const fileInputRef = useRef(null);

  function handleClose() {
    setText('');
    setParsed(null);
    onClose();
  }

  function handleOverlayClick(e) {
    if (e.target === e.currentTarget) handleClose();
  }

  function handlePreview() {
    setParsed(parseImportPayload(text));
  }

  // Jumps straight to the preview once a file is picked — the file's already
  // a finished artifact by that point (from a Claude/ChatGPT conversation),
  // so there's nothing to edit first the way there might be with a paste.
  async function handleFileChange(e) {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-picking the same file later
    if (!file) return;
    try {
      const content = await file.text();
      setText(content);
      setParsed(parseImportPayload(content));
    } catch (err) {
      setParsed({ days: [], bodyweight: undefined, errors: [`Couldn't read that file: ${err.message}`] });
    }
  }

  function handleApply() {
    if (!parsed || !parsed.days.length) return;
    onApply(applyProgramImport(program, parsed));
    handleClose();
  }

  const existingDayNames = new Set(program.days.map(d => d.name.toLowerCase()));

  return (
    <div className={`modal-overlay${open ? ' open' : ''}`} onClick={handleOverlayClick}>
      <div className="modal">
        <div className="modal-title">Import Program</div>
        <div style={{ color: 'var(--muted)', fontSize: 'var(--fs-xs)', marginTop: '-8px' }}>
          Pick a JSON file or paste JSON describing one or more training days —
          from a Claude/ChatGPT conversation about your exported data, or
          hand-written. Days are matched by name: a match replaces that day's
          exercises, anything new gets added. Days you don't mention are left
          untouched.
        </div>

        {!parsed && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json,text/plain"
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />
            <div style={{ display: 'flex' }}>
              <button
                type="button"
                className="modal-btn secondary"
                onClick={() => fileInputRef.current?.click()}
              >
                📁 Choose JSON File…
              </button>
            </div>
            <div style={{ color: 'var(--muted)', fontSize: 'var(--fs-xs)', textAlign: 'center', margin: '-8px 0' }}>
              — or paste below —
            </div>
            <textarea
              className="modal-input"
              value={text}
              onChange={e => setText(e.target.value)}
              placeholder='{"days": [{"name": "Lower A", "exercises": [{"name": "Back Squat", "sets": 3, "reps": 5}]}]}'
              rows={10}
              // Font size intentionally left at .modal-input's default (16px,
              // i.e. --fs-base) rather than smaller — iOS Safari auto-zooms
              // the page on focusing any text input under 16px, and that zoom
              // can get stuck at the page level once this textarea unmounts
              // (switching to the preview) while still zoomed in.
              style={{ resize: 'vertical', fontFamily: "'DM Mono', monospace" }}
            />
            <div className="modal-btns">
              <button className="modal-btn secondary" onClick={handleClose}>Cancel</button>
              <button className="modal-btn primary" onClick={handlePreview} disabled={!text.trim()}>Preview</button>
            </div>
          </>
        )}

        {parsed && (
          <>
            {parsed.errors.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div style={{ color: '#ff5566', fontSize: 'var(--fs-sm)' }}>Couldn't apply this:</div>
                {parsed.errors.map((e, i) => (
                  <div key={i} style={{ color: 'var(--muted)', fontSize: 'var(--fs-xs)' }}>• {e}</div>
                ))}
              </div>
            )}
            {parsed.days.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div style={{ color: 'var(--text)', fontSize: 'var(--fs-sm)' }}>
                  {parsed.errors.length ? 'Valid days found:' : 'This will:'}
                </div>
                {parsed.days.map((d, i) => (
                  <div key={i} style={{ color: 'var(--muted)', fontSize: 'var(--fs-xs)' }}>
                    {existingDayNames.has(d.name.toLowerCase()) ? '↻ Replace' : '+ Add'} "{d.name}" — {d.exercises.length} exercise{d.exercises.length === 1 ? '' : 's'}
                  </div>
                ))}
                {parsed.bodyweight !== undefined && (
                  <div style={{ color: 'var(--muted)', fontSize: 'var(--fs-xs)' }}>↻ Set bodyweight to {parsed.bodyweight} lbs</div>
                )}
              </div>
            )}
            <div className="modal-btns">
              <button className="modal-btn secondary" onClick={() => setParsed(null)}>Back</button>
              <button className="modal-btn primary" onClick={handleApply} disabled={!parsed.days.length}>
                Apply
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
