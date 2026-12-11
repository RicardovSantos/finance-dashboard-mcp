import { openDb, one } from './db.js';
import { seedDemo } from './demo.js';

const db = openDb();
const existing = one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM transactions')?.n ?? 0;
if (existing > 0) {
  console.error('O banco já tem lançamentos. Para não misturar dados reais com fictícios, o demo só roda em banco vazio (use outro DATA_DIR).');
  process.exit(1);
}
const r = seedDemo(db);
console.log(`Dados fictícios criados: ${r.transactions} lançamentos, 2 contas, itens de orçamento e 1 dívida.`);
