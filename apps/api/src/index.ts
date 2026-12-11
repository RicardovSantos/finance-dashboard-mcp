import { createApp, defaultWebDist } from './app.js';
import { config, loginEnabled, mcpEnabled, MIN_MCP_SECRET, MIN_PASSWORD, pluggyConfigured } from './config.js';
import { openDb } from './db.js';
import { reclassifyAll, startScheduler } from './sync.js';

const db = openDb();
reclassifyAll(db);
const app = createApp(db, defaultWebDist());

app.listen(config.port, () => {
  console.log(`FinControl ouvindo na porta ${config.port}`);
  if (!loginEnabled()) console.warn(`AVISO: APP_PASSWORD ausente ou com menos de ${MIN_PASSWORD} caracteres. Login bloqueado.`);
  if (!mcpEnabled()) console.warn(`AVISO: MCP_SECRET ausente ou com menos de ${MIN_MCP_SECRET} caracteres. Endpoint /mcp desativado.`);
  if (!pluggyConfigured()) console.warn('AVISO: Pluggy não configurada (PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET, PLUGGY_ITEM_ID). Sem sincronização.');
});

startScheduler(db);
