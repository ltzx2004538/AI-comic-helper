import { useTranslation } from '../translation/index.jsx';

// Lit: the offline mode keeps prompts and results where Claude can see them. Off: in the private folder.
export default function DeveloperSwitch({ developer, disabled, onChange }) {
  const { t } = useTranslation();

  function toggle() {
    onChange(!developer);
  }

  function hint() {
    if (developer) return t('aiImage.developer.on');
    return t('aiImage.developer.off');
  }

  return (
    <button type="button" className="image-developer" aria-pressed={developer} title={hint()} disabled={disabled} onClick={toggle}>
      {t('aiImage.developer.label')}
    </button>
  );
}
