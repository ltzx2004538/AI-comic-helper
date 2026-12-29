import { useTranslation } from '../translation/index.jsx';

// Takes the composer's place while lines are being picked for batch translation. count: how many are picked.
export default function BatchBar({ count, onTranslate, onCancel }) {
  const { t } = useTranslation();
  return (
    <div className="composer batch-bar">
      <span className="count">{t('batchTranslate.selected', { count })}</span>
      <button type="button" className="primary" disabled={!count} onClick={onTranslate}>
        {t('batchTranslate.open')}
      </button>
      <button type="button" onClick={onCancel}>{t('batchTranslate.cancel')}</button>
    </div>
  );
}
