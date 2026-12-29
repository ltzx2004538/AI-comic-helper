import { useEffect, useState } from 'react';
import { useTranslation } from '../translation/index.jsx';

const COPIED_MS = 1500;

// The words a picture was painted with: folded, to open and copy.
export default function JobPrompt({ prompt }) {
  const { t } = useTranslation();
  // '', 'copied' or 'failed'
  const [state, setState] = useState('');

  useEffect(() => {
    if (!state) return undefined;
    const timer = setTimeout(() => setState(''), COPIED_MS);
    return () => clearTimeout(timer);
  }, [state]);

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setState('copied');
    } catch {
      setState('failed');
    }
  }

  function copyLabel() {
    if (state === 'copied') return t('aiImage.job.promptCopied');
    if (state === 'failed') return t('aiImage.job.promptCopyFailed');
    return t('aiImage.job.promptCopy');
  }

  return (
    <details className="image-job-prompt">
      <summary>{t('aiImage.job.prompt')}</summary>
      <p>{prompt}</p>
      <button type="button" onClick={copyPrompt}>{copyLabel()}</button>
    </details>
  );
}
