'use client';

import { useState, useRef, useEffect } from 'react';
import './ChatInput.css';
import ContextMeter from './ContextMeter';
import EffortSelector from './EffortSelector';

const MAX_SOFT = 8000;
const MAX_HARD = 10000;

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileKind(file) {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type === 'application/pdf') return 'pdf';
  return 'text';
}

// Read a File into an attachment object the backend can analyze.
function readAttachment(file) {
  return new Promise((resolve) => {
    const kind = fileKind(file);
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    if (kind === 'image' || kind === 'pdf') {
      reader.onload = () => resolve({ name: file.name, size: file.size, kind, mime: file.type, dataUrl: reader.result });
      reader.readAsDataURL(file);
    } else {
      reader.onload = () => resolve({ name: file.name, size: file.size, kind: 'text', mime: file.type, text: String(reader.result || '') });
      reader.readAsText(file);
    }
  });
}

export default function ChatInput({ onSend, disabled, tokenBudget, effort, onEffortChange }) {
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const textareaRef = useRef(null);
  const fileRef = useRef(null);

  const resize = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
  };
  useEffect(() => { resize(); }, [value]);

  useEffect(() => {
    if (!disabled) textareaRef.current?.focus();
  }, [disabled]);

  const isOverLimit = value.length > MAX_SOFT;

  const submit = () => {
    if (disabled) return;
    const text = value.trim();
    if (!text && attachments.length === 0) return;
    onSend(text || '(see attached files)', attachments);
    setValue('');
    setAttachments([]);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  const onFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    const read = (await Promise.all(files.map(readAttachment))).filter(Boolean);
    setAttachments((prev) => [...prev, ...read]);
  };

  const removeAttachment = (i) => setAttachments((prev) => prev.filter((_, idx) => idx !== i));

  const hasText = value.trim().length > 0;
  const sendActive = hasText || attachments.length > 0;

  return (
    <div className="composer-outer">
      <div className="composer">
        <div className={`composer-box${focused ? ' composer-box--focused' : ''}${disabled ? ' composer-box--disabled' : ''}${isOverLimit ? ' composer-box--error' : ''}`}>
          {attachments.length > 0 && (
            <div className="composer-attachments">
              {attachments.map((a, i) => (
                <div key={`${a.name}-${i}`} className={`att-chip att-chip--${a.kind}`}>
                  <span className="att-chip-icon">
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                      <path d="M9 3.5L4.5 8a1.5 1.5 0 1 0 2.1 2.1l4.4-4.4a3 3 0 0 0-4.2-4.2L2.2 5.8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                    </svg>
                  </span>
                  <div className="att-chip-meta">
                    <span className="att-chip-name" title={a.name}>{a.name}</span>
                    {a.size > 0 && <span className="att-chip-size">{formatSize(a.size)}</span>}
                  </div>
                  <button className="att-chip-remove" onClick={() => removeAttachment(i)} title="Remove">
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                      <path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                    </svg>
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            className="composer-textarea"
            value={value}
            disabled={disabled}
            placeholder={disabled ? 'Generating…' : 'Ask anything about your workspace…'}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={onKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            maxLength={MAX_HARD}
            rows={1}
          />

          <div className="composer-footer">
            <div className="composer-meta">
              <button className="composer-attach" onClick={() => fileRef.current?.click()} disabled={disabled} title="Attach files">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path d="M10.5 4L5 9.5a1.8 1.8 0 0 0 2.5 2.5l5.2-5.2a3.5 3.5 0 0 0-5-5L2.4 7" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                </svg>
              </button>
              <input
                ref={fileRef}
                type="file"
                multiple
                hidden
                accept="text/*,image/*,application/pdf,application/json,application/xml,.md,.py,.js,.jsx,.ts,.tsx,.csv,.tsv,.yaml,.yml,.log,.toml,.ini,.sql,.sh,.html,.css"
                onChange={onFiles}
              />
              <ContextMeter tokenBudget={tokenBudget} />
              {onEffortChange && <EffortSelector effort={effort} onChange={onEffortChange} />}
              {value.length === 0 && !disabled && attachments.length === 0 && (
                <span className="composer-hint">
                  <kbd>Enter</kbd> send · <kbd>⇧Enter</kbd> newline
                </span>
              )}
              {value.length > 0 && (
                <span className={`composer-count${isOverLimit ? ' composer-count--over' : ''}`}>
                  {value.length.toLocaleString()} / 8,000
                </span>
              )}
            </div>

            <button
              className={`composer-send${sendActive ? ' composer-send--active' : ''}${disabled ? ' composer-send--loading' : ''}`}
              onClick={submit}
              disabled={disabled || !sendActive}
              title="Send"
            >
              {disabled ? (
                <span className="composer-spinner" />
              ) : (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
                  <path d="M7 1.5L12.5 7H9v5.5H5V7H1.5z" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
