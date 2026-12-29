import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { withoutMannequin } from '../service/mannequin.js';
import { gridInsertionIndex, isMove, moveId } from '../service/reorder.js';
import { useTranslation } from '../translation/index.jsx';
import IconButton from './IconButton.jsx';

const KEY_STEPS = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 2, ArrowDown: 2 };
// A hand is never quite still while clicking.
const DRAG_START_PX = 6;

// The chosen pictures in their order. Click: large view; drag, or arrow keys: another place; the red cross takes one out.
// From picture 2 on, the white mannequin of a design sheet can be taken out and put back.
// images: [{ id, file, original }]
export default function ImageStrip({ images, disabled, onReorder, onRemove, onClean, onRestore }) {
  const { t } = useTranslation();
  const [urls, setUrls] = useState({});
  const [large, setLarge] = useState(null);
  // { from, to, x, y, moved }: to is the insertion index.
  const [drag, setDrag] = useState(null);
  const [cleaning, setCleaning] = useState(null);
  const [failed, setFailed] = useState(false);
  const listRef = useRef(null);
  const dragged = useRef(false);
  const refocusId = useRef(null);
  const closeRef = useRef(null);

  useEffect(() => {
    const created = Object.fromEntries(images.map(({ id, file }) => [id, URL.createObjectURL(file)]));
    setUrls(created);
    return () => Object.values(created).forEach((url) => URL.revokeObjectURL(url));
  }, [images]);

  // Moving a picture can take the focus off it; the arrow keys must keep working.
  useEffect(() => {
    if (!refocusId.current) return;
    listRef.current?.querySelector(`button[data-image-id="${refocusId.current}"]`)?.focus();
    refocusId.current = null;
  }, [images]);

  useEffect(() => {
    if (large) closeRef.current?.focus();
  }, [large]);

  const indexOf = (e) => images.findIndex((image) => String(image.id) === e.currentTarget.dataset.imageId);
  const imageName = (id) => t('aiImage.view.image', { number: images.findIndex((image) => image.id === id) + 1 });

  function move(from, to) {
    if (isMove(from, to)) onReorder(moveId(images.map((image) => image.id), from, to));
  }

  function startDrag(e) {
    dragged.current = false;
    if (e.button !== 0 || disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const from = indexOf(e);
    setDrag({ from, to: from, x: e.clientX, y: e.clientY, moved: false });
  }

  function moveDrag(e) {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_START_PX) return;
    dragged.current = true;
    const rects = [...listRef.current.children].map((item) => item.getBoundingClientRect());
    setDrag({ ...drag, moved: true, to: gridInsertionIndex(rects, e.clientX, e.clientY) });
  }

  function endDrag() {
    if (drag?.moved) move(drag.from, drag.to);
    setDrag(null);
  }

  function cancelDrag() {
    setDrag(null);
  }

  function moveByKey(e) {
    const step = KEY_STEPS[e.key];
    if (!step || disabled) return;
    e.preventDefault();
    const from = indexOf(e);
    const to = from + step;
    if (to < 0 || to > images.length) return;
    refocusId.current = images[from].id;
    move(from, to);
  }

  // The browser also sends a click after a drag.
  function openLarge(id) {
    if (!dragged.current) setLarge(id);
    dragged.current = false;
  }

  function closeLarge() {
    setLarge(null);
  }

  function closeByKey(e) {
    e.stopPropagation();
    if (e.key === 'Escape') closeLarge();
  }

  async function clean(image) {
    setCleaning(image.id);
    setFailed(false);
    try {
      onClean(image.id, await withoutMannequin(image.file));
    } catch {
      setFailed(true);
    }
    setCleaning(null);
  }

  function renderClean(image, index) {
    if (index === 0 && !image.original) return null;
    if (image.original) return <button type="button" className="image-ref-clean" disabled={disabled} onClick={() => onRestore(image.id)}>{t('aiImage.manual.restore')}</button>;
    return <button type="button" className="image-ref-clean" disabled={disabled || cleaning !== null} title={t('aiImage.manual.cleanHint')} onClick={() => clean(image)}>{t('aiImage.manual.clean')}</button>;
  }

  function renderFailed() {
    if (!failed) return null;
    return <span className="danger-text">{t('aiImage.manual.cleanFailed')}</span>;
  }

  function itemClass(index) {
    if (!drag?.moved) return 'image-ref';
    if (index === drag.from) return 'image-ref dragging';
    if (!isMove(drag.from, drag.to)) return 'image-ref';
    if (index === drag.to) return 'image-ref drop-before';
    if (index === images.length - 1 && drag.to === images.length) return 'image-ref drop-after';
    return 'image-ref';
  }

  function renderRemove(image) {
    if (disabled) return null;
    return <IconButton icon="close" label={t('aiImage.upload.remove')} className="image-ref-remove" onClick={() => onRemove(image.id)} />;
  }

  function renderImage(image, index) {
    return (
      <li key={image.id} className={itemClass(index)}>
        <button type="button" className="image-thumb" data-image-id={image.id} aria-label={t('aiImage.manual.open', { name: imageName(image.id) })} title={t('aiImage.manual.move')} onClick={() => openLarge(image.id)} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={cancelDrag} onKeyDown={moveByKey}>
          <img src={urls[image.id]} alt="" draggable={false} />
        </button>
        <span className="image-ref-name">{imageName(image.id)}</span>
        {renderClean(image, index)}
        {renderRemove(image)}
      </li>
    );
  }

  function renderLarge() {
    if (!large) return null;
    return createPortal(
      <div className="modal-backdrop image-large" role="dialog" aria-modal="true" aria-label={imageName(large)} onClick={closeLarge} onKeyDown={closeByKey}>
        <img src={urls[large]} alt={imageName(large)} />
        <button ref={closeRef} type="button" onClick={closeLarge}>{t('aiImage.manual.close')}</button>
      </div>,
      document.body
    );
  }

  return (
    <>
      <ul ref={listRef} className="image-thumbs">{images.map(renderImage)}</ul>
      {renderFailed()}
      {renderLarge()}
    </>
  );
}
