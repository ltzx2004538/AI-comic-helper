import { FEATURES } from '../service/aiImage.js';
import { useTranslation } from '../translation/index.jsx';

// First step: what to do. Afterwards only the choice stays visible, with a way back.
export default function FeatureSelect({ feature, disabled, onChange }) {
  const { t } = useTranslation();

  function goBack() {
    onChange('');
  }

  function renderFeature(id) {
    return (
      <button key={id} type="button" className="image-feature" disabled={disabled} onClick={() => onChange(id)}>
        <strong>{t(`aiImage.feature.${id}.name`)}</strong>
        <span className="count">{t(`aiImage.feature.${id}.hint`)}</span>
      </button>
    );
  }

  if (feature) {
    return (
      <div className="image-row">
        <strong>{t(`aiImage.feature.${feature}.name`)}</strong>
        <button type="button" className="image-push" disabled={disabled} onClick={goBack}>{t('aiImage.feature.back')}</button>
      </div>
    );
  }
  return (
    <section className="image-section">
      <span className="image-section-title">{t('aiImage.feature.title')}</span>
      {FEATURES.map(renderFeature)}
    </section>
  );
}
