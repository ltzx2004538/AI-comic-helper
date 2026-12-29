import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { speakerNames } from '../service/speakers.js';
import { useTranslation } from '../translation/index.jsx';

// Batch translation in two steps: the picked lines plus an optional style -> the translations, editable, saved together.
// lines: the picked one-language lines. cnNames: { [character name]: Chinese name }.
// onTranslate({ ids, instruction }) -> Promise<[{ id, speaker, cn, en, to }]>; onSave(results) -> Promise, closes on success.
export default function BatchTranslateDialog({ lines, cnNames, onTranslate, onSave, onClose }) {
  const { t } = useTranslation();
  const [instruction, setInstruction] = useState('');
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(''); // '' | translate | save
  const [error, setError] = useState('');
  const titleId = useId();
  const styleId = useId();
  const idPrefix = useId();
  const saveReady = !busy && results?.every((r) => r[r.to].trim());

  async function translate(e) {
    e.preventDefault();
    if (busy || !lines.length) return;
    setBusy('translate');
    setError('');
    try {
      setResults(await onTranslate({ ids: lines.map((l) => l.id), instruction: instruction.trim() }));
    } catch (err) {
      setError(t('batchTranslate.error', { message: err.message }));
    } finally {
      setBusy('');
    }
  }

  async function save() {
    setBusy('save');
    setError('');
    try {
      await onSave(results);
    } catch (err) {
      setError(t('batchTranslate.saveError', { message: err.message }));
      setBusy('');
    }
  }

  function backToStyle() {
    setResults(null);
    setError('');
  }

  function editResult(id, text) {
    setResults((prev) => prev.map((r) => (r.id === id ? { ...r, [r.to]: text } : r)));
  }

  // Saving goes line by line, so it is left to finish once started.
  function close() {
    if (busy !== 'save') onClose();
  }

  function closeOnBackdrop(e) {
    if (e.target === e.currentTarget) close();
  }

  function onKeyDown(e) {
    e.stopPropagation();
    if (e.key === 'Escape') close();
  }

  function renderSource(line) {
    const names = speakerNames(line.speaker, cnNames);
    let text = `${names.en}: ${line.en}`;
    if (line.cn && line.to !== 'cn') text = `${names.cn}：${line.cn}`;
    return <span className="refine-text">{text}</span>;
  }

  function renderPicked(line) {
    return (
      <li key={line.id} className="trash-item">
        <span className="line-id">{line.id}</span>
        {renderSource(line)}
      </li>
    );
  }

  function renderResult(result) {
    const inputId = `${idPrefix}-${result.id}`;
    let label = t('batchTranslate.enLabel');
    if (result.to === 'cn') label = t('batchTranslate.cnLabel');
    return (
      <li key={result.id} className="trash-item">
        <span className="line-id">{result.id}</span>
        <div className="trash-item-body">
          {renderSource(result)}
          <label className="modal-label" htmlFor={inputId}>{label}</label>
          <textarea
            id={inputId}
            className="text-input"
            rows={2}
            disabled={busy === 'save'}
            value={result[result.to]}
            onChange={(e) => editResult(result.id, e.target.value)}
          />
        </div>
      </li>
    );
  }

  function renderError() {
    if (!error) return null;
    return <div className="error">⚠ {error}</div>;
  }

  function renderStyleStep() {
    let submitText = t('batchTranslate.submit');
    if (busy) submitText = t('batchTranslate.loading');
    return (
      <form className="refine-draft" onSubmit={translate}>
        <ul className="trash-list">{lines.map(renderPicked)}</ul>
        <label className="modal-label" htmlFor={styleId}>{t('batchTranslate.styleLabel')}</label>
        <input
          id={styleId}
          className="text-input"
          autoFocus
          disabled={Boolean(busy)}
          placeholder={t('batchTranslate.stylePlaceholder')}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
        />
        {renderError()}
        <div className="modal-actions">
          <button type="button" onClick={close}>{t('batchTranslate.cancel')}</button>
          <button type="submit" className="primary" disabled={Boolean(busy) || !lines.length}>{submitText}</button>
        </div>
      </form>
    );
  }

  function renderResultStep() {
    let saveText = t('batchTranslate.save', { count: results.length });
    if (busy) saveText = t('batchTranslate.saving');
    return (
      <div className="refine-draft">
        <ul className="trash-list">{results.map(renderResult)}</ul>
        {renderError()}
        <div className="modal-actions">
          <button type="button" disabled={Boolean(busy)} onClick={backToStyle}>{t('batchTranslate.back')}</button>
          <button type="button" disabled={Boolean(busy)} onClick={close}>{t('batchTranslate.cancel')}</button>
          <button type="button" className="primary" disabled={!saveReady} onClick={save}>{saveText}</button>
        </div>
      </div>
    );
  }

  function renderStep() {
    if (results) return renderResultStep();
    return renderStyleStep();
  }

  return createPortal(
    <div className="modal-backdrop" onMouseDown={closeOnBackdrop} onKeyDown={onKeyDown}>
      <div className="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>{t('batchTranslate.title', { count: lines.length })}</h2>
        {renderStep()}
      </div>
    </div>,
    document.body
  );
}
