import { StrictMode, useCallback, useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { api, setUnauthorizedHandler } from './api';
import './style.css';
import { Budget } from './views/Budget';
import { Cards } from './views/Cards';
import { Debts } from './views/Debts';
import { Overview } from './views/Overview';
import { Settings } from './views/Settings';
import { Transactions } from './views/Transactions';

type Tab = 'overview' | 'budget' | 'transactions' | 'cards' | 'debts' | 'settings';
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'overview', label: 'Início', icon: '◈' },
  { id: 'budget', label: 'Orçamento', icon: '◐' },
  { id: 'transactions', label: 'Transações', icon: '☰' },
  { id: 'cards', label: 'Cartões', icon: '▭' },
  { id: 'debts', label: 'Dívidas', icon: '◎' },
  { id: 'settings', label: 'Ajustes', icon: '⚙' },
];

function Login({ onDone, enabled }: { onDone: () => void; enabled: boolean }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(enabled ? null : 'Login desativado: defina APP_PASSWORD (mínimo 10 caracteres) no servidor.');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/login', { method: 'POST', body: { password } });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally { setBusy(false); }
  };
  return (
    <main className="login">
      <form onSubmit={submit}>
        <h1>◈ Fin<span>Control</span></h1>
        <p className="muted">Uso pessoal · acesso restrito</p>
        <label>Senha
          <input type="password" autoComplete="current-password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <div className="notice danger">{error}</div>}
        <button className="btn primary block" disabled={busy || !enabled}>{busy ? 'Entrando…' : 'Entrar'}</button>
      </form>
    </main>
  );
}

function App() {
  const [auth, setAuth] = useState<'loading' | 'in' | 'out'>('loading');
  const [loginEnabled, setLoginEnabled] = useState(true);
  const [tab, setTab] = useState<Tab>(() => (location.hash.slice(1) as Tab) || 'overview');

  const logout = useCallback(() => setAuth('out'), []);
  useEffect(() => {
    setUnauthorizedHandler(logout);
    api<{ authenticated: boolean; loginEnabled: boolean }>('/session')
      .then((s) => { setLoginEnabled(s.loginEnabled); setAuth(s.authenticated ? 'in' : 'out'); })
      .catch(() => setAuth('out'));
  }, [logout]);
  useEffect(() => { if (TABS.some((t) => t.id === tab)) location.hash = tab; }, [tab]);

  if (auth === 'loading') return <div className="muted pad">Carregando…</div>;
  if (auth === 'out') return <Login enabled={loginEnabled} onDone={() => setAuth('in')} />;

  return (
    <div className="layout">
      <aside>
        <h2 className="brand">◈ Fin<span>Control</span></h2>
        <nav aria-label="Principal">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'on' : ''} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
              <i aria-hidden>{t.icon}</i><span>{t.label}</span>
            </button>
          ))}
        </nav>
        <small className="muted foot">Uso pessoal · privado</small>
      </aside>
      <main>
        {tab === 'overview' && <Overview goSettings={() => setTab('settings')} />}
        {tab === 'budget' && <Budget />}
        {tab === 'transactions' && <Transactions />}
        {tab === 'cards' && <Cards />}
        {tab === 'debts' && <Debts />}
        {tab === 'settings' && <Settings onLogout={logout} />}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// PWA: registra o service worker só em produção (no dev atrapalha o hot reload)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}
