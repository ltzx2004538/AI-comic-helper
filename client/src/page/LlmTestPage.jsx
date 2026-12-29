import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchLlms, testLlm } from '../service/api.js';
import { connectionStatus } from '../service/llmTest.js';
import { useTranslation } from '../translation/index.jsx';

export default function LlmTestPage() {
  const { t } = useTranslation();
  const [llms, setLlms] = useState(null);
  const [results, setResults] = useState({});
  const [error, setError] = useState('');

  useEffect(() => {
    fetchLlms()
      .then(setLlms)
      .catch((err) => setError(err.message));
  }, []);

  function setResult(id, result) {
    setResults((prev) => ({ ...prev, [id]: result }));
  }

  async function runTest(id) {
    setResult(id, { testing: true });
    try {
      setResult(id, await testLlm(id));
    } catch (err) {
      setResult(id, { ok: false, kind: 'error', error: err.message });
    }
  }

  // Models use separate quotas, so testing them all at once costs nothing extra and saves waiting.
  function testAll() {
    llms.forEach((llm) => runTest(llm.id));
  }

  const testing = Object.values(results).some((r) => r.testing);
  const canTestAll = Boolean(llms?.length) && !testing;

  function renderError() {
    if (!error) return null;
    return <div className="error">⚠ {error}</div>;
  }

  function renderDetail(result) {
    if (!result?.error) return null;
    return <div className="llm-test-detail">{result.error}</div>;
  }

  function renderRow(llm) {
    const result = results[llm.id];
    const status = connectionStatus(result);
    return (
      <li key={llm.id} className="llm-test-row">
        <div className="llm-test-main">
          <div className="llm-test-name">
            <strong>{llm.model}</strong>
            <span className="count">{llm.provider}</span>
          </div>
          <div className={`llm-test-status ${status.tone}`}>{t(status.key, status.params)}</div>
          {renderDetail(result)}
        </div>
        <button type="button" disabled={Boolean(result?.testing)} onClick={() => runTest(llm.id)}>
          {t('llmTest.test')}
        </button>
      </li>
    );
  }

  function renderList() {
    if (!llms) return null;
    if (llms.length === 0) return <p className="empty">{t('llmTest.none')}</p>;
    return <ul className="llm-test-list">{llms.map(renderRow)}</ul>;
  }

  return (
    <div className="scene-page">
      <Link to="/" className="back-link">{t('scene.back')}</Link>
      <div className="scene-header">
        <h2>{t('llmTest.title')}</h2>
        <button type="button" className="primary" disabled={!canTestAll} onClick={testAll}>{t('llmTest.testAll')}</button>
      </div>
      <p className="refine-hint">{t('llmTest.hint')}</p>
      {renderError()}
      {renderList()}
    </div>
  );
}
