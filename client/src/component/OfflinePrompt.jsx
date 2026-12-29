import { useId } from 'react';
import { PROMPT_MAX } from '../service/aiImage.js';
import { useTranslation } from '../translation/index.jsx';

// What the local model is told to paint. Sent with the picture, unlike the prompt for the external tool.
export default function OfflinePrompt({ prompt, defaultPrompt, disabled, onChange }) {
  const { t } = useTranslation();
  const inputId = useId();
  const hintId = useId();

  function reset() {
    onChange(defaultPrompt);
  }

  return (
    <section className="image-section">
      <label className="image-section-title" htmlFor={inputId}>{t('aiImage.offline.prompt')}</label>
      <textarea
        id={inputId}
        className="text-input image-prompt"
        aria-describedby={hintId}
        maxLength={PROMPT_MAX}
        placeholder={t('aiImage.offline.promptPlaceholder')}
        value={prompt}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      <span id={hintId} className="count">{t('aiImage.offline.promptHint')}</span>
      <div className="image-row">
        <span className="count image-push">{prompt.length} / {PROMPT_MAX}</span>
        <button type="button" disabled={disabled || prompt === defaultPrompt} onClick={reset}>{t('aiImage.offline.reset')}</button>
      </div>
    </section>
  );
}
