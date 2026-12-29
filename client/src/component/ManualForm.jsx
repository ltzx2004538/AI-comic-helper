import { useId, useState } from 'react';
import { addImages, cleanImage, firstImage, IMAGES_MAX, IMAGE_TYPES, PROMPT_MAX, RATIOS, orderImages, removeImage, restoreImage, SIZES } from '../service/aiImage.js';
import { useTranslation } from '../translation/index.jsx';
import ImageStrip from './ImageStrip.jsx';

// Manual mode: the user's own prompt, up to ten pictures (click, drop or paste several), ratio and size.
// manual: { prompt, images: [{ id, file }], ratio, size }
export default function ManualForm({ manual, disabled, onChange }) {
  const { t } = useTranslation();
  const baseId = useId();
  const [dragging, setDragging] = useState(false);
  const { prompt, images, ratio, size, keepFace } = manual;

  function change(changes) {
    onChange({ ...manual, ...changes });
  }

  function takeFiles(files) {
    if (!disabled && files.length) change({ images: addImages(images, files) });
  }

  function pickFiles(e) {
    takeFiles(e.target.files);
    // Lets the same file be picked again after removing it.
    e.target.value = '';
  }

  function dropFiles(e) {
    e.preventDefault();
    setDragging(false);
    takeFiles(e.dataTransfer.files);
  }

  // Also while typing in the prompt: a copied picture goes to the pictures, copied text into the prompt as usual.
  function pasteFiles(e) {
    if (!firstImage(e.clipboardData.files)) return;
    e.preventDefault();
    takeFiles(e.clipboardData.files);
  }

  function dragOver(e) {
    e.preventDefault();
    setDragging(true);
  }

  function dragLeave() {
    setDragging(false);
  }

  function dropClass() {
    if (dragging) return 'image-drop image-add dragging';
    return 'image-drop image-add';
  }

  function removeOne(id) {
    change({ images: removeImage(images, id) });
  }

  // Cleaning takes a moment, in which the form may have changed.
  function clean(id, file) {
    onChange((now) => ({ ...now, images: cleanImage(now.images, id, file) }));
  }

  function restore(id) {
    change({ images: restoreImage(images, id) });
  }

  function reorder(ids) {
    change({ images: orderImages(images, ids) });
  }

  function renderAdd() {
    if (images.length >= IMAGES_MAX) return null;
    return (
      <div>
        <input id={`${baseId}-files`} className="image-input" type="file" multiple accept={IMAGE_TYPES.join(',')} disabled={disabled} onChange={pickFiles} />
        <label className={dropClass()} htmlFor={`${baseId}-files`}>{t('aiImage.manual.add')}</label>
      </div>
    );
  }

  function ratioLabel(value) {
    if (value === 'auto') return t('aiImage.manual.auto');
    return value;
  }

  return (
    <div className="image-manual" onPaste={pasteFiles} onDrop={dropFiles} onDragOver={dragOver} onDragLeave={dragLeave}>
      <section className="image-section">
        <label className="image-section-title" htmlFor={`${baseId}-prompt`}>{t('aiImage.manual.prompt')}</label>
        <textarea id={`${baseId}-prompt`} className="text-input image-prompt" aria-describedby={`${baseId}-hint`} maxLength={PROMPT_MAX} placeholder={t('aiImage.manual.placeholder')} value={prompt} disabled={disabled} onChange={(e) => change({ prompt: e.target.value })} />
        <span id={`${baseId}-hint`} className="count">{t('aiImage.manual.hint')}</span>
        <span className="count image-push">{prompt.length} / {PROMPT_MAX}</span>
      </section>
      <section className="image-section">
        <span className="image-section-title">{t('aiImage.manual.images', { count: images.length, max: IMAGES_MAX })}</span>
        <ImageStrip images={images} disabled={disabled} onReorder={reorder} onRemove={removeOne} onClean={clean} onRestore={restore} />
        {renderAdd()}
      </section>
      <section className="image-offline">
        <label>
          <input type="checkbox" role="switch" aria-describedby={`${baseId}-face-hint`} checked={keepFace} disabled={disabled} onChange={(e) => change({ keepFace: e.target.checked })} />
          {t('aiImage.manual.keepFace')}
        </label>
        <span id={`${baseId}-face-hint`} className="count">{t('aiImage.manual.keepFaceHint')}</span>
      </section>
      <div className="image-uploads">
        <section className="image-section">
          <label className="image-section-title" htmlFor={`${baseId}-ratio`}>{t('aiImage.manual.ratio')}</label>
          <select id={`${baseId}-ratio`} className="text-input" value={ratio} disabled={disabled} onChange={(e) => change({ ratio: e.target.value })}>
            {RATIOS.map((value) => <option key={value} value={value}>{ratioLabel(value)}</option>)}
          </select>
        </section>
        <section className="image-section">
          <label className="image-section-title" htmlFor={`${baseId}-size`}>{t('aiImage.manual.size')}</label>
          <select id={`${baseId}-size`} className="text-input" value={size} disabled={disabled} onChange={(e) => change({ size: e.target.value })}>
            {SIZES.map((value) => <option key={value} value={value}>{t(`aiImage.manual.sizes.${value}`)}</option>)}
          </select>
        </section>
      </div>
    </div>
  );
}
