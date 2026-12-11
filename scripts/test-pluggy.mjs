// Teste local somente leitura. Node.js 20+. Nunca registra credenciais ou dados financeiros.
const { PLUGGY_CLIENT_ID: clientId, PLUGGY_CLIENT_SECRET: clientSecret, PLUGGY_ITEM_ID: itemId } = process.env;
if (!clientId || !clientSecret || !itemId) {
  console.error('Configure PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET e PLUGGY_ITEM_ID no ambiente seguro.');
  process.exit(1);
}
const base='https://api.pluggy.ai';
async function request(path, options={}) {
  const response = await fetch(base+path, { ...options, signal:AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Pluggy respondeu HTTP '+response.status+' em '+path.split('?')[0]);
  return response.json();
}
try {
  const auth=await request('/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId,clientSecret})});
  if (!auth.apiKey) throw new Error('Autenticação sem apiKey');
  console.log('Autenticação: OK');
  const headers={'X-API-KEY':auth.apiKey};
  const acc=await request('/accounts?itemId='+encodeURIComponent(itemId),{headers});
  const accounts=Array.isArray(acc.results)?acc.results:Array.isArray(acc)?acc:[];
  console.log('Contas recuperadas:',accounts.length);
  if (!accounts.length) { console.log('Sem contas nessa conexão. Confirme o itemId do MeuPluggy.');process.exit(0); }
  const tx=await request('/v2/transactions?accountId='+encodeURIComponent(accounts[0].id),{headers});
  const transactions=Array.isArray(tx.results)?tx.results:Array.isArray(tx)?tx:[];
  console.log('Transações na primeira página consultada (primeira conta):',transactions.length);
  console.log('Teste de leitura concluído. Nenhuma transação foi armazenada.');
} catch(err) {
  console.error('Teste falhou:',err instanceof Error?err.message:'Erro desconhecido');
  process.exitCode=1;
}
