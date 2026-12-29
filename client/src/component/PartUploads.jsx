import { useId } from 'react';
import { PARTS_MAX, PART_NAME_MAX } from '../service/aiImage.js';
import { useTranslation } from '../translation/index.jsx';
import ImageUpload from './ImageUpload.jsx';

// Close-ups of single details, each with the words the local model uses to find that place in the draft.
export default function PartUploads({ parts, disabled, onAdd, onChange, onRemove }) {
  const { t } = useTranslation();
  const baseId = useId();

  function renderPart(part, index) {
    const nameId = `${baseId}-${part.id}`;
    return (
      <li key={part.id} className="image-part">
        <ImageUpload label={t('aiImage.parts.picture', { number: index + 1 })} hint={t('aiImage.parts.pictureHint')} file={part.file} disabled={disabled} onChange={(file) => onChange(part.id, { file })} />
        <div className="image-part-text">
          <label htmlFor={nameId}>{t('aiImage.parts.name')}</label>
          <input id={nameId} className="text-input" maxLength={PART_NAME_MAX} placeholder={t('aiImage.parts.namePlaceholder')} value={part.name} disabled={disabled} onChange={(e) => onChange(part.id, { name: e.target.value })} />
          <button type="button" disabled={disabled} onClick={() => onRemove(part.id)}>{t('aiImage.parts.remove')}</button>
        </div>
      </li>
    );
  }

  return (
    <section className="image-section">
      <span className="image-section-title">{t('aiImage.parts.title')}</span>
      <span className="count">{t('aiImage.parts.hint')}</span>
      <ul className="image-parts">{parts.map(renderPart)}</ul>
      <button type="button" disabled={disabled || parts.length >= PARTS_MAX} onClick={onAdd}>{t('aiImage.parts.add')}</button>
    </section>
  );
}
