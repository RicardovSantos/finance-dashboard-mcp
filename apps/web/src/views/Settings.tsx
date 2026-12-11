import { useState } from 'react';
import { api, useApi, type Settings as SettingsData, type SyncInfo } from '../api';
import { fullDate, timeAgo } from '../format';
import { Panel } from '../ui';

export function Settings({ onLogout }: { onLogout: () => void }) {
  const sync = useApi<SyncInfo>('/sync');
  const settings = useApi<SettingsData>('/settings');
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try { await api('/sync', { method: 'POST' }); } finally { setBusy(false); sync.reload(); }
  };

  const last = sync.data?.last;
  return (
    <>
      <header className="page-head"><div><h1>Ajustes</h1><p className="muted">Sincronização, MCP e sessão</p></div></header>

      <Panel title="Sincronização com a Pluggy" sub={settings.data ? `Automática a cada ${settings.data.syncIntervalHours} h` : ''}
        action={<button className="btn primary" disabled={busy || sync.data?.configured === false} onClick={run}>{busy ? 'Sincronizando…' : 'Sincronizar agora'}</button>}>
        {sync.data && !sync.data.configured && (
          <div className="notice">Defina <code>PLUGGY_CLIENT_ID</code>, <code>PLUGGY_CLIENT_SECRET</code> e <code>PLUGGY_ITEM_ID</code> nas variáveis de ambiente do servidor e reinicie.</div>
        )}
        {last ? (
          <ul className="plain">
            <li><span>Última execução</span><b>{timeAgo(last.at)}</b></li>
            <li><span>Resultado</span><b className={last.ok ? 'pos' : 'neg'}>{last.ok ? 'Sucesso' : 'Falhou'}</b></li>
            {last.error && <li><span>Erro</span><b className="neg wrap">{last.error}</b></li>}
            <li><span>Contas / cartões</span><b>{last.accounts}</b></li>
            <li><span>Transações lidas</span><b>{last.transactions}</b></li>
            <li><span>Novas / atualizadas</span><b>{last.inserted} / {last.updated}</b></li>
            {last.items.map((i) => (
              <li key={i.id}><span>Conexão {i.id}… ({i.status ?? '—'})</span><b>banco atualizou {timeAgo(i.lastUpdatedAt)}</b></li>
            ))}
            {last.items.map((i) => i.consentExpiresAt && (
              <li key={`c${i.id}`}><span>Consentimento expira em</span><b>{fullDate(i.consentExpiresAt)}</b></li>
            ))}
          </ul>
        ) : <p className="muted">Nenhuma sincronização executada ainda.</p>}
        {last && Object.keys(last.diagnostics).length > 0 && (
          <details>
            <summary>Diagnóstico de lançamentos</summary>
            <p className="muted small">Contagem por tipo de conta / tipo do lançamento / sinal do valor, sem valores. Serve para conferir como a Pluggy classificou compras e pagamentos.</p>
            <ul className="plain mono">{Object.entries(last.diagnostics).sort().map(([k, v]) => <li key={k}><span>{k}</span><b>{v}</b></li>)}</ul>
          </details>
        )}
      </Panel>

      <Panel title="MCP (para o Claude)" sub="Somente leitura">
        <p>Status: <b className={settings.data?.mcpEnabled ? 'pos' : 'neg'}>{settings.data?.mcpEnabled ? 'ativo' : 'desativado (defina MCP_SECRET com 24+ caracteres)'}</b></p>
        <p className="muted small">
          Endereço do conector: <code>{location.origin}/mcp/&lt;MCP_SECRET&gt;</code>. O segredo fica só nas variáveis de ambiente do servidor; trate a URL completa como senha.
        </p>
      </Panel>

      <Panel title="Sessão">
        <button className="btn" onClick={async () => { await api('/logout', { method: 'POST' }); onLogout(); }}>Sair</button>
      </Panel>
    </>
  );
}
