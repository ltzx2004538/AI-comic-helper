import { useEffect, useState } from 'react';
import { translationTarget } from '../service/lines.js';
import { isRefinable, speakerNames } from '../service/speakers.js';
import { useTranslation } from '../translation/index.jsx';
import IconButton from './IconButton.jsx';
import RefineDialog from './RefineDialog.jsx';
import SpeakerSelect from './SpeakerSelect.jsx';
import ToggleButton from './ToggleButton.jsx';
import TranslateDialog from './TranslateDialog.jsx';

// How long the copy button shows a check mark after copying.
const COPIED_MS = 1500;

// refineProps: { styles, onRefine, onTranslate }: the first two go to RefineDialog, onTranslate to TranslateDialog.
// cnNames: { [character name]: Chinese name }, shown before the Chinese text.
// dragHandleProps: pointer and key handlers for the reorder handle (from LineList); dragClass: the row's drag state class.
// flashIds: lines just changed from the story chat, highlighted for a moment.
// batch: { ids, onToggle(id) } while picking lines for batch translation: a toggle comes first and the row's own buttons
// are disabled; null otherwise.
export default function LineItem({ line, speakerProps, cnNames, refineProps, flashIds, batch, dragHandleProps, dragClass, onUpdate, onDelete }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState('view'); // view | edit | confirm | refine | translate
  const [speaker, setSpeaker] = useState(line.speaker);
  const [cn, setCn] = useState(line.cn);
  const [en, setEn] = useState(line.en);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const picking = Boolean(batch);
  const names = speakerNames(line.speaker, cnNames);

  function startEdit() {
    setSpeaker(line.speaker);
    setCn(line.cn);
    setEn(line.en);
    setMode('edit');
  }

  function saveEdit(e) {
    e.preventDefault();
    if (!speaker.trim() || !(cn.trim() || en.trim())) return;
    onUpdate(line.id, { speaker: speaker.trim(), cn: cn.trim(), en: en.trim() });
    setMode('view');
  }

  function backToView() {
    setMode('view');
  }

  function onEditKeyDown(e) {
    if (e.key === 'Escape') backToView();
  }

  function startRefine() {
    setMode('refine');
  }

  function startTranslate() {
    setMode('translate');
  }

  // Both languages, each with its speaker name, the way the line is shown.
  async function copyLine() {
    const text = [line.cn && `${names.cn}：${line.cn}`, line.en && `${names.en}: ${line.en}`].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Clipboard blocked (e.g. not a secure context): nothing to confirm.
    }
  }

  function togglePicked() {
    batch.onToggle(line.id);
  }

  function askDelete() {
    setMode('confirm');
  }

  function confirmDelete() {
    onDelete(line.id);
  }

  // Refined or translated { cn, en }; the speaker stays.
  function saveRefined(result) {
    onUpdate(line.id, { speaker: line.speaker, ...result });
    backToView();
  }

  // One language of the line: speaker name, then the text.
  function renderText(name, text, className, separator) {
    if (!text) return null;
    return (
      <span className={className}>
        <span className="line-speaker">
          {name}
          {separator}
        </span>
        {text}
      </span>
    );
  }

  function renderRefineButton() {
    if (!isRefinable(line.speaker)) return null;
    return <IconButton icon="pencil" label={t('line.refine')} disabled={picking} onClick={startRefine} />;
  }

  // Shown on hover; the delete confirmation takes their place.
  function renderTranslateButton() {
    if (!translationTarget(line)) return null;
    return <IconButton icon="translate" label={t('line.translate')} disabled={picking} onClick={startTranslate} />;
  }

  function renderActions() {
    if (mode === 'confirm' && !picking) {
      return (
        <span className="confirm">
          {t('line.deleteConfirm')}
          <button className="danger" onClick={confirmDelete}>{t('line.delete')}</button>
          <button onClick={backToView}>{t('line.cancel')}</button>
        </span>
      );
    }
    let copyIcon = 'copy';
    let copyLabel = t('line.copy');
    if (copied) {
      copyIcon = 'check';
      copyLabel = t('line.copied');
    }
    return (
      <span className="line-actions">
        <IconButton icon="gear" label={t('line.edit')} disabled={picking} onClick={startEdit} />
        {renderRefineButton()}
        {renderTranslateButton()}
        <IconButton icon={copyIcon} label={copyLabel} disabled={picking} onClick={copyLine} />
        <IconButton icon="bin" label={t('line.delete')} danger disabled={picking} onClick={askDelete} />
      </span>
    );
  }

  // Only a one-language line has something to translate.
  function renderPickToggle() {
    if (!picking) return null;
    const pickable = Boolean(translationTarget(line));
    let label = t('batchTranslate.pick', { id: line.id });
    if (!pickable) label = t('batchTranslate.notPickable');
    return <ToggleButton checked={pickable && batch.ids.includes(line.id)} label={label} disabled={!pickable} onToggle={togglePicked} />;
  }

  function renderRefineDialog() {
    if (mode !== 'refine') return null;
    return (
      <RefineDialog
        line={line}
        initialStyles={refineProps.styles}
        onRefine={refineProps.onRefine}
        onSave={saveRefined}
        onClose={backToView}
      />
    );
  }

  function renderTranslateDialog() {
    if (mode !== 'translate') return null;
    return <TranslateDialog line={line} onTranslate={refineProps.onTranslate} onSave={saveRefined} onClose={backToView} />;
  }

  // An edit left open comes back, with its draft, once picking ends.
  if (mode === 'edit' && !picking) {
    return (
      <li className="line editing" data-line-id={line.id}>
        <span className="line-id">{line.id}</span>
        <form className="edit-form" onSubmit={saveEdit} onKeyDown={onEditKeyDown}>
          <SpeakerSelect {...speakerProps} value={speaker} onChange={setSpeaker} />
          <div className="edit-texts">
            <input className="text-input" autoFocus placeholder={t('line.cnPlaceholder')} value={cn} onChange={(e) => setCn(e.target.value)} />
            <input className="text-input" placeholder={t('line.enPlaceholder')} value={en} onChange={(e) => setEn(e.target.value)} />
          </div>
          <button type="submit" className="primary">{t('line.save')}</button>
          <button type="button" onClick={backToView}>{t('line.cancel')}</button>
        </form>
      </li>
    );
  }

  let lineClass = `line speaker-${line.speaker.toLowerCase()}`;
  if (picking) lineClass += ' picking';
  else if (mode === 'confirm') lineClass += ' confirming';
  if (dragClass) lineClass += ` ${dragClass}`;
  if (flashIds?.includes(line.id)) lineClass += ' flash';

  return (
    <li className={lineClass} data-line-id={line.id}>
      {renderPickToggle()}
      <span className="line-id">
        <IconButton icon="grip" label={t('line.reorder')} className="drag-handle" data-line-id={line.id} disabled={picking} {...dragHandleProps} />
        {line.id}
      </span>
      <span className="line-text">
        {renderText(names.cn, line.cn, 'line-cn', '：')}
        {renderText(names.en, line.en, 'line-en', ': ')}
      </span>
      {renderActions()}
      {renderRefineDialog()}
      {renderTranslateDialog()}
    </li>
  );
}
