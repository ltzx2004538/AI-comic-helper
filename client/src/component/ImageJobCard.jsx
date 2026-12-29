import { useEffect, useState } from 'react';
import { imageFileUrl } from '../service/api.js';
import { errorKey, formatElapsed, isBusy, jobViews, latestDone, latestVersion, listsRepairs, pictureFileName, promptOf, stageText, viewText } from '../service/aiImage.js';
import { useTranslation } from '../translation/index.jsx';
import IconButton from './IconButton.jsx';
import JobPrompt from './JobPrompt.jsx';

// One job: the newest finished picture, what was repaired, and what the job is doing now.
export default function ImageJobCard({ job, onExport, onRevise, onRetry, onCancel, onDelete, onShowExport }) {
  const { t } = useTranslation();
  const [view, setView] = useState('result');
  const [chosen, setChosen] = useState(null);
  const [picture, setPicture] = useState(1);
  const [exported, setExported] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [now, setNow] = useState(Date.now);

  const last = latestVersion(job);
  const busy = isBusy(last);
  const finished = job.versions.filter((v) => v.status === 'done');
  const shown = finished.find((v) => v.number === chosen) || latestDone(job);

  useEffect(() => {
    if (!busy) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  // A new result takes over from the version that was picked by hand.
  useEffect(() => {
    setChosen(null);
    setPicture(1);
    setExported('');
  }, [finished.length]);

  async function exportPicture() {
    const file = await onExport(job.id, { version: shown.number, picture });
    if (file) setExported(file);
  }

  function showExport() {
    onShowExport(exported);
  }

  function askDelete() {
    setDeleting(true);
  }

  function keepJob() {
    setDeleting(false);
  }

  function deleteJob() {
    setDeleting(false);
    onDelete(job.id);
  }

  function revisePicture() {
    onRevise(job, shown, picture);
  }

  function chooseVersion(number) {
    setChosen(number);
    setPicture(1);
  }

  function retryJob() {
    onRetry(job.id);
  }

  function cancelJob() {
    onCancel(job.id);
  }

  function pictureName() {
    if (view !== 'result') return view;
    if (shown) return pictureFileName(shown, 'preview', picture);
    // Nothing finished yet: show the picture that is being repaired.
    return jobViews(job)[1];
  }

  function renderPicture() {
    const name = pictureName();
    // Painted from words alone: nothing to show before the first result.
    if (!name) return null;
    let link = imageFileUrl(job.id, name, job.provider);
    if (view === 'result' && shown) link = imageFileUrl(job.id, pictureFileName(shown, 'result', picture), job.provider);
    let classes = 'image-frame';
    if (!shown) classes += ' waiting';
    return (
      <a className={classes} href={link} target="_blank" rel="noreferrer" title={t('aiImage.job.openFull')}>
        <img src={imageFileUrl(job.id, name, job.provider)} alt={t('aiImage.job.picture')} />
      </a>
    );
  }

  function renderProgress() {
    if (!busy) return null;
    const { key, params } = stageText(last);
    return (
      <div className="image-progress" role="status">
        <span className="image-spinner" aria-hidden="true" />
        <span>{t(key, params)}</span>
        <span className="count image-push">{formatElapsed(now - new Date(last.startedAt || last.createdAt))}</span>
        <button type="button" disabled={last.stage === 'stopping'} onClick={cancelJob}>{t('aiImage.job.cancel')}</button>
      </div>
    );
  }

  function renderCancelled() {
    if (last.status !== 'cancelled') return null;
    return (
      <div className="image-row">
        <span className="count">{t('aiImage.job.cancelled')}</span>
        <button type="button" onClick={retryJob}>{t('aiImage.job.retry')}</button>
      </div>
    );
  }

  function renderFailure() {
    if (last.status !== 'failed') return null;
    let detail = null;
    if (last.error) detail = <div className="llm-test-detail">{last.error}</div>;
    return (
      <div className="error">
        {t(errorKey(last.code))}
        {detail}
        <button type="button" onClick={retryJob}>{t('aiImage.job.retry')}</button>
      </div>
    );
  }

  function renderViewButton(name) {
    const { key, params } = viewText(name);
    return (
      <button key={name} type="button" aria-pressed={view === name} onClick={() => setView(name)}>
        {t(key, params)}
      </button>
    );
  }

  function renderVersionButton(version) {
    return (
      <button key={version.number} type="button" aria-pressed={version === shown} onClick={() => chooseVersion(version.number)}>
        v{version.number}
      </button>
    );
  }

  function renderVersions() {
    if (finished.length < 2) return null;
    return <div className="image-tabs">{finished.map(renderVersionButton)}</div>;
  }

  function renderPictureButton(number) {
    return (
      <button key={number} type="button" aria-pressed={number === picture} onClick={() => setPicture(number)}>
        {t('aiImage.job.pictureNumber', { number })}
      </button>
    );
  }

  // The picture is painted several times; the user picks one.
  function renderPictures() {
    if (view !== 'result' || !shown || !shown.result.pictures) return null;
    const numbers = Array.from({ length: shown.result.pictures }, (_, i) => i + 1);
    return <div className="image-tabs">{numbers.map(renderPictureButton)}</div>;
  }

  function renderActions() {
    let revise = null;
    let download = null;
    let remove = null;
    if (shown && !busy) revise = <IconButton icon="pencil" label={t('aiImage.job.revise')} onClick={revisePicture} />;
    if (shown) download = <IconButton icon="download" label={t('aiImage.job.export')} onClick={exportPicture} />;
    if (!busy) remove = <IconButton icon="bin" label={t('aiImage.job.delete')} onClick={askDelete} />;
    return (
      <div className="image-row image-push">
        {revise}
        {download}
        {remove}
      </div>
    );
  }

  function renderFix(fix, i) {
    let key = 'aiImage.fix.kept';
    let tone = 'warn';
    if (fix.changed) key = 'aiImage.fix.partly';
    if (fix.solved) {
      key = 'aiImage.fix.solved';
      tone = 'ok';
    }
    let comment = null;
    if (fix.comment && !fix.solved) comment = <span className="count"> {fix.comment}</span>;
    return (
      <li key={i}>
        <span className={`image-tag ${tone}`}>{t(key)}</span> {fix.part}: {fix.problem}{comment}
      </li>
    );
  }

  function renderReport() {
    if (!shown) return null;
    const { fixes, cannotFix, width, height, seconds } = shown.result;
    let note = null;
    let none = null;
    let noFace = null;
    if (shown.result.noFace) noFace = <p className="danger-text">{t('aiImage.job.noFace')}</p>;
    if (shown.note) note = <p className="count">{t('aiImage.job.note', { note: shown.note })}</p>;
    if (fixes.length === 0 && listsRepairs(job)) none = <p>{t('aiImage.job.noIssues')}</p>;
    return (
      <div className="image-report">
        {note}
        {noFace}
        {none}
        <ul>
          {fixes.map(renderFix)}
          {cannotFix.map((text) => (
            <li key={text}><span className="image-tag warn">{t('aiImage.fix.cannot')}</span> {text}</li>
          ))}
        </ul>
        <p className="count">{t('aiImage.job.meta', { width, height, time: formatElapsed(seconds * 1000) })}</p>
      </div>
    );
  }

  function renderPrompt() {
    const prompt = promptOf(job, shown || last);
    if (!prompt) return null;
    return <JobPrompt key={prompt} prompt={prompt} />;
  }

  function renderMessage() {
    if (!exported) return null;
    return (
      <p className="image-exported" role="status">
        <button type="button" title={t('aiImage.job.openFolder')} onClick={showExport}>{t('aiImage.job.exported', { file: exported })}</button>
      </p>
    );
  }

  function renderDelete() {
    if (!deleting || busy) return null;
    return (
      <div className="image-row" role="alert">
        <span>{t('aiImage.job.deleteAsk')}</span>
        <button type="button" className="danger" onClick={deleteJob}>{t('aiImage.job.deleteYes')}</button>
        <button type="button" onClick={keepJob}>{t('aiImage.job.deleteNo')}</button>
      </div>
    );
  }

  return (
    <li className="image-card">
      {renderPicture()}
      {renderProgress()}
      <div className="image-row">
        <div className="image-tabs">{jobViews(job).map(renderViewButton)}</div>
        {renderVersions()}
        {renderPictures()}
        {renderActions()}
      </div>
      {renderDelete()}
      {renderMessage()}
      {renderCancelled()}
      {renderFailure()}
      {renderReport()}
      {renderPrompt()}
    </li>
  );
}
