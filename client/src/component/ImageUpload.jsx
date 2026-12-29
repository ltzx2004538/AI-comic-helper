import { useEffect, useId, useState } from 'react';
import { firstImage, IMAGE_TYPES } from '../service/aiImage.js';
import { useTranslation } from '../translation/index.jsx';
import IconButton from './IconButton.jsx';

// One picture: click, drop, or paste while the field is focused. hint shows on hover, so both fields stay aligned.
export default function ImageUpload({ label, hint, file, disabled, onChange }) {
  const { t } = useTranslation();
  const inputId = useId();
  const [previewUrl, setPreviewUrl] = useState('');
  const [dragging, setDragging] = useState(false);
  const [wrongType, setWrongType] = useState(false);

  useEffect(() => {
    if (!file) {
      setPreviewUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function takeFiles(files) {
    if (disabled || !files.length) return;
    const image = firstImage(files);
    setWrongType(!image);
    if (image) onChange(image);
  }

  function pickFile(e) {
    takeFiles(e.target.files);
    // Lets the same file be picked again after removing it.
    e.target.value = '';
  }

  function dropFile(e) {
    e.preventDefault();
    setDragging(false);
    takeFiles(e.dataTransfer.files);
  }

  function pasteFile(e) {
    takeFiles(e.clipboardData.files);
  }

  function dragOver(e) {
    e.preventDefault();
    setDragging(true);
  }

  function dragLeave() {
    setDragging(false);
  }

  function removeFile() {
    onChange(null);
  }

  function renderContent() {
    const url = previewUrl;
    if (url) return <img src={url} alt={label} />;
    return <span>{t('aiImage.upload.drop')}</span>;
  }

  function renderContentLabel() {
    // Nothing to choose: a costume brings this picture.
    return <label className={dropClass()} htmlFor={inputId}>{renderContent()}</label>;
  }

  function renderRemove() {
    if (!file || disabled) return null;
    return <IconButton icon="close" label={t('aiImage.upload.remove')} className="image-remove" onClick={removeFile} />;
  }

  function renderError() {
    if (!wrongType) return null;
    return <span className="danger-text">{t('aiImage.upload.wrongType')}</span>;
  }

  function dropClass() {
    if (dragging) return 'image-drop dragging';
    return 'image-drop';
  }

  return (
    <div className="image-upload" title={hint} onPaste={pasteFile} onDrop={dropFile} onDragOver={dragOver} onDragLeave={dragLeave}>
      <span className="image-upload-name">{label}</span>
      <input id={inputId} className="image-input" type="file" accept={IMAGE_TYPES.join(',')} aria-label={label} aria-description={hint} disabled={disabled} onChange={pickFile} />
      {renderContentLabel()}
      {renderRemove()}
      {renderError()}
    </div>
  );
}
