import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const env = process.env;

/**
 * As credenciais da Pluggy são enviadas a este endereço. Só aceitamos HTTPS
 * (ou HTTP em loopback, para testes), sem usuário/senha embutidos na URL.
 */
export function pluggyBaseUrl(raw: string | undefined): string {
  const value = (raw || 'https://api.pluggy.ai').trim().replace(/\/$/, '');
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new Error('PLUGGY_BASE_URL inválida');
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.username || u.password || !(u.protocol === 'https:' || (u.protocol === 'http:' && loopback))) {
    throw new Error('PLUGGY_BASE_URL deve ser HTTPS (HTTP só em localhost) e sem credenciais na URL');
  }
  return value;
}

export const config = {
  port: Number(env.PORT || env.API_PORT || 3000),
  dataDir: env.DATA_DIR || path.resolve('data'),
  appPassword: env.APP_PASSWORD || '',
  mcpSecret: env.MCP_SECRET || '',
  // domínio exclusivo do MCP: nele só /mcp e /health respondem (o painel não é servido)
  mcpHost: (env.MCP_HOST || '').trim().toLowerCase(),
  syncIntervalHours: Number(env.SYNC_INTERVAL_HOURS || 6),
  timezone: 'America/Sao_Paulo',
  pluggy: {
    clientId: env.PLUGGY_CLIENT_ID || '',
    clientSecret: env.PLUGGY_CLIENT_SECRET || '',
    // aceita vários itemIds separados por vírgula
    itemIds: (env.PLUGGY_ITEM_ID || '').split(',').map((s) => s.trim()).filter(Boolean),
    baseUrl: pluggyBaseUrl(env.PLUGGY_BASE_URL),
  },
};

export const MIN_PASSWORD = 10;
export const MIN_MCP_SECRET = 24;

export const loginEnabled = () => config.appPassword.length >= MIN_PASSWORD;
export const mcpEnabled = () => config.mcpSecret.length >= MIN_MCP_SECRET;
export const pluggyConfigured = () =>
  Boolean(config.pluggy.clientId && config.pluggy.clientSecret && config.pluggy.itemIds.length);

/** Segredo de assinatura da sessão: variável de ambiente ou arquivo persistido no volume. */
export function sessionSecret(): string {
  if (env.SESSION_SECRET && env.SESSION_SECRET.length >= 16) return env.SESSION_SECRET;
  const file = path.join(config.dataDir, '.session_secret');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    fs.mkdirSync(config.dataDir, { recursive: true });
    const secret = randomBytes(32).toString('hex');
    fs.writeFileSync(file, secret, { mode: 0o600 });
    return secret;
  }
}
