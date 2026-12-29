import { useEffect, useId, useState } from 'react';
import CostumeForm from '../component/CostumeForm.jsx';
import DeveloperSwitch from '../component/DeveloperSwitch.jsx';
import FeatureSelect from '../component/FeatureSelect.jsx';
import ImageJobCard from '../component/ImageJobCard.jsx';
import ImageUpload from '../component/ImageUpload.jsx';
import ManualForm from '../component/ManualForm.jsx';
import OfflinePrompt from '../component/OfflinePrompt.jsx';
import OfflineSwitch from '../component/OfflineSwitch.jsx';
import PartUploads from '../component/PartUploads.jsx';
import ReviseDialog from '../component/ReviseDialog.jsx';
import { DEVELOPER_STORAGE_KEY, OFFLINE_STORAGE_KEY, PICTURES_STORAGE_KEY, PICTURE_COUNTS, canSubmit, changePart, claudeBlocked, filledParts, hasBusyJob, imageSpace, jobsOfSpace, newManual, newPart, pictureCount, pictureFileName, replaceJob } from '../service/aiImage.js';
import {
  cancelImageJob,
  costumeReferenceUrl,
  createImageJob,
  deleteImageJob,
  exportImageJob,
  fetchCostumes,
  fetchImageJobs,
  fetchImageStatus,
  fetchOfflinePrompt,
  fetchOfflineStatus,
  imageFileUrl,
  retryImageJob,
  reviseImageJob,
  showExportedImage,
  uploadImage,
} from '../service/api.js';
import { readBooleanStorage, readStorage, writeStorage } from '../service/storage.js';
import { useTranslation } from '../translation/index.jsx';

const POLL_MS = 2000;

// The function, its form and submit on the left; results on the right. Both modes show the same; only who looks at the
// pictures (Claude or the local model) and where they are kept differs.
export default function AiImagePage() {
  const { t } = useTranslation();
  const countId = useId();
  const [pictures, setPictures] = useState(() => pictureCount(readStorage(PICTURES_STORAGE_KEY)));
  // Remembered, so a page opened in offline mode does not first ask for Claude.
  const [offline, setOffline] = useState(() => readBooleanStorage(OFFLINE_STORAGE_KEY, false));
  const [developer, setDeveloper] = useState(() => readBooleanStorage(DEVELOPER_STORAGE_KEY, false));
  const [costumes, setCostumes] = useState([]);
  const [costume, setCostume] = useState('');
  const [costumeRepair, setCostumeRepair] = useState('whole');
  const [objects, setObjects] = useState({});
  const [feature, setFeature] = useState('');
  const [paintPrompt, setPaintPrompt] = useState('');
  const [defaultPrompt, setDefaultPrompt] = useState('');
  const [offlineProblem, setOfflineProblem] = useState('');
  const space = imageSpace(offline, developer);
  const [draft, setDraft] = useState(null);
  const [reference, setReference] = useState(null);
  const [parts, setParts] = useState([]);
  const [manual, setManual] = useState(newManual);
  const [allJobs, setJobs] = useState([]);
  const [revising, setRevising] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [claude, setClaude] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    // Switching again before the answer arrives makes it out of date.
    let current = true;
    loadSpace(() => current).catch((err) => setError(err.message));
    return () => {
      current = false;
    };
  }, [space]);

  async function loadSpace(isCurrent) {
    if (offline) {
      const { problem } = await fetchOfflineStatus(space);
      if (!isCurrent()) return;
      setOfflineProblem(problem);
      if (problem) return;
    }
    // Apart from the form: when that cannot be loaded, the results must still show.
    const loadedJobs = await fetchImageJobs(space);
    if (!isCurrent()) return;
    setJobs(loadedJobs);
    const [loaded, loadedCostumes] = await Promise.all([fetchOfflinePrompt(space), fetchCostumes(space)]);
    if (!isCurrent()) return;
    setCostumes(loadedCostumes);
    setCostume(loadedCostumes[0]?.id || '');
    setPaintPrompt(loaded.prompt);
    setDefaultPrompt(loaded.defaultPrompt);
  }

  function handleOffline(value) {
    writeStorage(OFFLINE_STORAGE_KEY, String(value));
    setOffline(value);
    clearPage();
  }

  function handleDeveloper(value) {
    writeStorage(DEVELOPER_STORAGE_KEY, String(value));
    setDeveloper(value);
    clearPage();
  }

  function handlePictures(e) {
    const count = Number(e.target.value);
    writeStorage(PICTURES_STORAGE_KEY, String(count));
    setPictures(count);
  }

  function handleCostume(costumeId) {
    setCostume(costumeId);
    setObjects({});
  }

  function handleCostumeRepair(value) {
    setCostumeRepair(value);
    setObjects({});
  }

  // The draft stays: the same picture may need another function. What the next form does not show must not be sent.
  function handleFeature(value) {
    setFeature(value);
    setReference(null);
    setParts([]);
  }

  const objectUrl = (objectId, viewId) => costumeReferenceUrl(space, costume, objectId, viewId);

  // Nothing chosen or written for one place may end up in another, above all nothing private where Claude can see it.
  function clearPage() {
    setPaintPrompt('');
    setCostume('');
    setObjects({});
    setFeature('');
    setJobs([]);
    setDraft(null);
    setReference(null);
    setParts([]);
    setManual(newManual());
    setRevising(null);
    setError('');
  }

  function handleAddPart() {
    setParts((prev) => [...prev, newPart()]);
  }

  function handleChangePart(id, changes) {
    setParts((prev) => changePart(prev, id, changes));
  }

  function handleRemovePart(id) {
    setParts((prev) => prev.filter((part) => part.id !== id));
  }

  // The close-ups stay on the page afterwards: they usually fit the next draft too.
  const uploadParts = () => Promise.all(filledParts(parts).map(async (part) => ({ name: part.name.trim(), picture: await uploadImage(part.file, space) })));

  async function checkClaude() {
    setChecking(true);
    try {
      setClaude((await fetchImageStatus()).claude);
    } catch {
      setClaude('');
    }
    setChecking(false);
  }

  // Signing in happens in another window, so look again when the user comes back.
  useEffect(() => {
    if (offline) return undefined;
    checkClaude();
    window.addEventListener('focus', checkClaude);
    return () => window.removeEventListener('focus', checkClaude);
  }, [offline]);

  const jobs = jobsOfSpace(allJobs, space);
  const blocked = offline ? Boolean(offlineProblem) : claudeBlocked(claude);
  const busy = hasBusyJob(jobs);
  useEffect(() => {
    if (!busy) return undefined;
    // One missed poll (server restarting) is not worth an error; the next one catches up.
    const timer = setInterval(() => fetchImageJobs(space).then(setJobs).catch(() => {}), POLL_MS);
    return () => clearInterval(timer);
  }, [busy, space]);

  // Resolves to the action's result, or null after showing its error.
  async function run(action) {
    try {
      setError('');
      return await action();
    } catch (err) {
      setError(err.message);
      return null;
    }
  }

  // Prompt and pictures stay on the page: the next try usually changes only a few words.
  const submitManual = () =>
    run(async () => {
      const images = await Promise.all(manual.images.map(({ file }) => uploadImage(file, space)));
      const { prompt: text, ratio, size, keepFace } = manual;
      const job = await createImageJob({ provider: space, feature, prompt: text, images, ratio, size, keepFace, pictures }, space);
      setJobs((prev) => replaceJob(prev, job));
    });

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    if (feature === 'manual') await submitManual();
    else await submitRepair();
    setSubmitting(false);
    if (!offline) checkClaude();
  }

  const submitRepair = () =>
    run(async () => {
      const [draftId, referenceId] = await Promise.all([
        uploadImage(draft, space),
        reference ? uploadImage(reference, space) : null,
      ]);
      let options = { draft: draftId, provider: space, mode: 'costume', feature, pictures };
      if (feature === 'costume') options = { ...options, costume, objects, spot: costumeRepair === 'spot' };
      else options = { ...options, prompt: paintPrompt, reference: referenceId, parts: await uploadParts() };
      const job = await createImageJob(options, space);
      setJobs((prev) => replaceJob(prev, job));
      setDraft(null);
    });

  const handleExport = (id, choice) => run(async () => (await exportImageJob(id, choice, space)).file);

  const handleShowExport = (file) => run(() => showExportedImage(file, space));

  const handleDelete = (id) =>
    run(async () => {
      await deleteImageJob(id, space);
      setJobs((prev) => prev.filter((job) => job.id !== id));
    });

  const handleRetry = (id) =>
    run(async () => {
      const job = await retryImageJob(id, space);
      setJobs((prev) => replaceJob(prev, job));
    });

  const handleCancel = (id) =>
    run(async () => {
      const job = await cancelImageJob(id, space);
      setJobs((prev) => replaceJob(prev, job));
    });

  function openRevise(job, version, picture) {
    setRevising({ job, version, picture });
  }

  function closeRevise() {
    setRevising(null);
  }

  // Errors stay in the dialog, so the note is not lost.
  async function handleRevise(note) {
    const job = await reviseImageJob(revising.job.id, { note, version: revising.version.number, picture: revising.picture }, space);
    setJobs((prev) => replaceJob(prev, job));
    setRevising(null);
  }

  function submitLabel() {
    if (submitting) return t('aiImage.submitting');
    return t('aiImage.submit');
  }

  function renderClaude() {
    if (offline || !blocked) return null;
    return (
      <div className="error image-claude" role="alert">
        <strong>{t('aiImage.claude.title')}</strong>
        <span>{t(`aiImage.claude.${claude}`)}</span>
        <button type="button" disabled={checking} onClick={checkClaude}>{t('aiImage.claude.check')}</button>
      </div>
    );
  }

  function renderOfflineProblem() {
    if (!offline || !offlineProblem) return null;
    return (
      <div className="error image-claude" role="alert">
        <strong>{t('aiImage.offline.unavailable')}</strong>
        <span>{offlineProblem}</span>
      </div>
    );
  }

  function renderFeature() {
    return <FeatureSelect feature={feature} disabled={submitting || blocked} onChange={handleFeature} />;
  }

  function renderPrompt() {
    if (feature === 'costume') return <CostumeForm costumes={costumes} costume={costume} repair={costumeRepair} objects={objects} disabled={submitting || blocked} pictureUrl={objectUrl} onCostume={handleCostume} onRepair={handleCostumeRepair} onObjects={setObjects} />;
    return <OfflinePrompt prompt={paintPrompt} defaultPrompt={defaultPrompt} disabled={submitting || blocked} onChange={setPaintPrompt} />;
  }

  function renderCircleHint() {
    if (feature !== 'focus') return null;
    return <span className="count">{t('aiImage.offline.circleHint')}</span>;
  }

  function renderSecondUpload() {
    if (feature === 'costume') return null;
    return <ImageUpload label={t('aiImage.upload.reference')} hint={t('aiImage.upload.referenceHint')} file={reference} disabled={submitting} onChange={setReference} />;
  }

  function renderParts() {
    if (feature !== 'material') return null;
    return <PartUploads parts={parts} disabled={submitting || blocked} onAdd={handleAddPart} onChange={handleChangePart} onRemove={handleRemovePart} />;
  }

  function renderCount() {
    return (
      <section className="image-section">
        <label className="image-section-title" htmlFor={countId}>{t('aiImage.offline.count')}</label>
        <select id={countId} className="text-input" value={pictures} disabled={submitting} onChange={handlePictures}>
          {PICTURE_COUNTS.map((count) => <option key={count} value={count}>{t('aiImage.offline.countOption', { count })}</option>)}
        </select>
      </section>
    );
  }

  function renderDeveloper() {
    if (!offline) return null;
    return <DeveloperSwitch developer={developer} disabled={submitting} onChange={handleDeveloper} />;
  }

  function renderKeep() {
    if (developer) return t('aiImage.developer.keep');
    if (offline) return t('aiImage.offline.keep');
    return t('aiImage.keep');
  }

  function renderSubmit() {
    return <button type="submit" className="primary image-submit" disabled={!canSubmit({ draft, feature, objects, prompt: paintPrompt, parts, manual }) || submitting || blocked}>{submitLabel()}</button>;
  }

  // The form only appears once a function is chosen.
  function renderForm() {
    if (!feature) return null;
    if (feature === 'manual') {
      return (
        <>
          <ManualForm manual={manual} disabled={submitting || blocked} onChange={setManual} />
          {renderCount()}
          {renderClaude()}
          {renderSubmit()}
        </>
      );
    }
    return (
      <>
        {renderPrompt()}
        <section className="image-section">
          <span className="image-section-title">{t('aiImage.upload.title')}</span>
          <div className="image-uploads">
            <ImageUpload label={t('aiImage.upload.draftNumbered')} hint={t('aiImage.upload.draftHint')} file={draft} disabled={submitting} onChange={setDraft} />
            {renderSecondUpload()}
          </div>
          {renderCircleHint()}
        </section>
        {renderParts()}
        {renderCount()}
        {renderClaude()}
        {renderSubmit()}
      </>
    );
  }

  function renderError() {
    if (!error) return null;
    return <div className="error">⚠ {error}</div>;
  }

  function renderJobs() {
    if (jobs.length === 0) return <p className="empty">{t('aiImage.empty')}</p>;
    return (
      <ul className="image-jobs">
        {jobs.map((job) => (
          <ImageJobCard key={job.id} job={job} onExport={handleExport} onRevise={openRevise} onRetry={handleRetry} onCancel={handleCancel} onDelete={handleDelete} onShowExport={handleShowExport} />
        ))}
      </ul>
    );
  }

  function renderRevise() {
    if (!revising) return null;
    const { job, version, picture } = revising;
    return <ReviseDialog previewUrl={imageFileUrl(job.id, pictureFileName(version, 'preview', picture), space)} onConfirm={handleRevise} onCancel={closeRevise} />;
  }

  return (
    <div className="image-page">
      <form className="image-panel" onSubmit={handleSubmit}>
        <h2>{t('aiImage.title')}</h2>
        <OfflineSwitch offline={offline} disabled={submitting} onChange={handleOffline} />
        {renderFeature()}
        {renderOfflineProblem()}
        {renderForm()}
      </form>
      <section className="image-results" aria-label={t('aiImage.results')}>
        <div className="image-row image-top">
          <p className="count image-keep">{renderKeep()}</p>
          {renderDeveloper()}
        </div>
        {renderError()}
        {renderJobs()}
      </section>
      {renderRevise()}
    </div>
  );
}
