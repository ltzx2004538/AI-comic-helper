import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { NOTE_MAX } from '../service/aiImage.js';
import { useTranslation } from '../translation/index.jsx';

// Asks what is still wrong with a finished picture. onConfirm throws when the server refuses.
export default function ReviseDialog({ previewUrl, onConfirm, onCancel }) {
  const { t } = useTranslation();
  const titleId = useId();
  const inputId = useId();
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  async function submit(e) {
    e.preventDefault();
    e.stopPropagation();
    setSending(true);
    setError('');
    try {
      await onConfirm(note.trim());
    } catch (err) {
      setError(err.message);
      setSending(false);
    }
  }

  function closeOnBackdrop(e) {
    if (e.target === e.currentTarget) onCancel();
  }

  function onKeyDown(e) {
    e.stopPropagation();
    if (e.key === 'Escape') onCancel();
  }

  function renderError() {
    if (!error) return null;
    return <div className="error">⚠ {error}</div>;
  }

  return createPortal(
    <div className="modal-backdrop" onMouseDown={closeOnBackdrop} onKeyDown={onKeyDown}>
      <form className="modal image-revise" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={submit}>
        <h2 id={titleId}>{t('aiImage.revise.title')}</h2>
        <img src={previewUrl} alt="" />
        <label className="modal-label" htmlFor={inputId}>{t('aiImage.revise.label')}</label>
        <textarea
          id={inputId}
          className="text-input image-note"
          autoFocus
          maxLength={NOTE_MAX}
          placeholder={t('aiImage.revise.placeholder')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        {renderError()}
        <div className="modal-actions">
          <button type="button" onClick={onCancel}>{t('aiImage.revise.cancel')}</button>
          <button type="submit" className="primary" disabled={!note.trim() || sending}>{t('aiImage.revise.submit')}</button>
        </div>
      </form>
    </div>,
    document.body
  );
}
