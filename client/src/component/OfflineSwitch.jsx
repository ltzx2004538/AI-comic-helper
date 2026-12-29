import { useId } from 'react';
import { useTranslation } from '../translation/index.jsx';

// Chosen by hand only: the page never switches modes itself.
export default function OfflineSwitch({ offline, disabled, onChange }) {
  const { t } = useTranslation();
  const inputId = useId();
  const hintId = useId();

  function renderHint() {
    if (offline) return t('aiImage.offline.hint');
    return t('aiImage.offline.hintClaude');
  }

  return (
    <div className="image-offline">
      <label htmlFor={inputId}>
        <input id={inputId} type="checkbox" role="switch" aria-describedby={hintId} checked={offline} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        {t('aiImage.offline.label')}
      </label>
      <span id={hintId} className="count">{renderHint()}</span>
    </div>
  );
}
