import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from '../translation/index.jsx';
import LanguageSwitcher from './LanguageSwitcher.jsx';

export default function AppLayout() {
  const { t } = useTranslation();
  const { pathname } = useLocation();

  // Works, scenes, styles and the LLM test all belong to the dialogue side, so NavLink's own matching is not enough.
  function homeClass() {
    if (pathname.startsWith('/ai-image')) return 'header-button';
    return 'header-button active';
  }

  return (
    <div className="app">
      <header className="header">
        <h1>
          <Link to="/" className={homeClass()}>{t('app.title')}</Link>
        </h1>
        <NavLink to="/ai-image" className="header-button">{t('app.aiImage')}</NavLink>
        <nav className="header-actions">
          <NavLink to="/styles" className="header-link">{t('app.styles')}</NavLink>
          <NavLink to="/llms" className="header-link">{t('app.llmTest')}</NavLink>
          <LanguageSwitcher />
        </nav>
      </header>
      <Outlet />
    </div>
  );
}
