# Aba "Orçamento" — especificação

Objetivo: substituir a planilha mensal (salário, líquido, lista de contas, total, saldo) por uma aba
integrada ao cartão de crédito que mostre, para cada mês, **quanto ainda sobra do pagamento**, o **gasto pessoal real**
(descontando o que outra pessoa vai devolver de compras divididas) e o **montante total devido**.

## Conceito de mês
Mês do orçamento = mês em que o dinheiro sai (mês de vencimento). A **fatura do cartão do mês M** é a fatura que vence em M.
Exemplo com fechamento no dia 1: compras de outubro entram na fatura que vence em novembro.

`billMonthOf(tx)`:
1. `tx.bill_month` se não for nulo;
2. senão, `closeDay` = dia de `accounts.close_date` do cartão (padrão **1**). Se `day(tx.date) >= closeDay` → mês(date)+1, senão mês(date).

Itens do cartão que entram na fatura: `account.type='CREDIT'`, `kind IN ('normal','investment')` (igual a `cards()` em queries.ts).
`direction='out'` soma, `direction='in'` (estorno) subtrai. `card_payment` nunca entra.

## Parcelas do cartão projetadas
Agrupar compras parceladas (`total_installments>1`) com a mesma chave usada em `installments()`:
`groupKey = account_id | descrição sem "n/N", minúscula, espaços normalizados | total_installments | purchase_date`.
Compra à vista: `groupKey = 'tx:' + id`.
Para cada grupo parcelado: pegue a parcela conhecida de maior número `k` (com seu bill month `B` e valor médio do grupo).
Para `i = k+1..N` crie parcela **projetada** (não gravada no banco) no bill month `B + (i-k)`, com `projected: true`,
`installment_number: i`, mesma descrição. Nunca duplicar uma parcela que já existe como lançamento real.
Assim "Loja Exemplo 4/6 de 400" (fatura de nov) gera 5/6 em dez e 6/6 em jan, e some sozinho depois da 6/6.

## Itens manuais (tabela `budget_items`)
```
id INTEGER PK, kind TEXT ('income'|'fixed'|'debt'), name TEXT, amount REAL (>0),
start_month TEXT 'AAAA-MM' (mês da 1ª ocorrência / 1ª parcela),
installments INTEGER NULL (NULL = recorrente todo mês; N = termina após N meses),
due_day INTEGER NULL (1..31), match_text TEXT NULL, notes TEXT NULL,
archived INTEGER DEFAULT 0, created_at TEXT
```
- `income`: salário, aluguel recebido etc. (recorrente ou única com installments=1).
- `fixed`: contas fixas fora do cartão (aluguel, internet, energia, mensalidades…).
- `debt`: dívidas de fora (empréstimo, acordo). Parcela do mês M = `monthsBetween(start_month, M)+1`; aparece só se 1..N.
  Depois da última parcela a dívida **sai da lista sozinha**.
- Item aparece no mês M se `M >= start_month` e (installments nulo ou parcela ≤ installments).

## Status pago / recebido (tabela `budget_status`)
```
month TEXT, ref TEXT, status TEXT ('paid'|'unpaid'), updated_at TEXT, PRIMARY KEY(month, ref)
```
`ref`: `item:<id>`, `card`, `reimb:<pessoa em minúsculas>`.
Status manual sempre vence. Sem status manual vale a **detecção automática**, refeita a cada leitura (a sincronização roda
de hora em hora, então "atualiza todo dia" sozinho):
- `fixed`/`debt` com `match_text`: pago se existir lançamento `direction='out'` (qualquer kind exceto card_payment) com data no
  mês M cuja descrição ou merchant contenha algum dos termos de `match_text` separados por `|` (sem diferenciar maiúsculas/acentos).
  Guardar o lançamento casado (`matched: {date, description, value}`).
- `income` com `match_text`: recebido se existir lançamento `direction='in'` no mês M que case.
- `card` (fatura do mês M): paga se a soma dos lançamentos `kind='card_payment'`, `direction='out'`, de conta BANK, com data no
  mês M for ≥ total da fatura − 1,00. Também paga se M < mês atual e houver qualquer card_payment no mês.
- `reimb:<pessoa>`: recebido se a soma dos lançamentos `direction='in'` (qualquer kind) do mês M ou M+1 cuja descrição
  contenha o nome da pessoa for ≥ valor devido − 0,01.
Cada linha devolve `paid: boolean`, `paidSource: 'manual'|'auto'|null`.

## Compras divididas (tabela `card_splits`)
```
group_key TEXT PRIMARY KEY, person TEXT, share_percent REAL NULL, share_amount REAL NULL, created_at TEXT
```
Exatamente um de `share_percent` (0<p≤100, padrão 50) ou `share_amount` (valor fixo por parcela) é preenchido.
Vale para **todas as parcelas** do grupo (reais e projetadas). `owed` = valor × p/100 ou min(share_amount, valor).
Ex.: Loja Exemplo 400/mês dividido 50% com a Pessoa A → em cada fatura, `owed` 200, pessoal 200.

## GET /api/budget?month=AAAA-MM  (padrão: mês atual)
```ts
{
  month, today,
  income:   { items: Line[], total },
  fixed:    { items: Line[], total },
  debts:    { items: (Line & { installment: number|null, totalInstallments: number|null, remainingAfter: number })[], total },
  card: {
    billMonth, total, othersOwe, personal, paid, paidSource, dueDate: string|null,
    items: { id: string|null, groupKey, date, description, value, installmentNumber, totalInstallments,
             projected: boolean, split: { person, sharePercent, shareAmount } | null, owed }[]
  },
  reimbursements: { person, amount, paid, paidSource, items: string[] }[],
  totals: {
    income,          // soma income
    reimbursements,  // soma owed da fatura do mês
    outflow,         // card.total + fixed.total + debts.total
    net,             // income + reimbursements - outflow   => "sobra do pagamento"
    personalSpend,   // card.personal + fixed.total + debts.total
    paidOut,         // soma das saídas já pagas (card/fixed/debts com paid=true)
    pendingOut,      // outflow - paidOut  => "ainda falta pagar"
    receivedIn,      // income+reimb já recebidos
    pendingIn
  },
  owed: {            // montante devendo a partir do mês M (inclusive o que não foi pago em M)
    card,            // fatura M (se não paga) + todas as faturas futuras já conhecidas/projetadas
    debts,           // parcelas restantes das dívidas (inclui a de M se não paga)
    total
  },
  projection: {      // M .. M+5
    month, income, card, cardRecurringEstimate, fixed, debts, reimbursements, net
  }[],
  bankBalance        // saldo atual em conta (accountsOverview.bankBalance)
}
Line = { id, name, amount, dueDay, matchText, notes, paid, paidSource, matched: {date,description,value}|null }
```
`cardRecurringEstimate`: só para meses de fatura **posteriores à fatura aberta atual** (a fatura que ainda está recebendo
compras = billMonthOf(hoje)), soma de `recurring(db).monthlyTotal` como estimativa de assinaturas que ainda não caíram.
Entra no `net` da projeção. Na fatura atual e anteriores = 0.

Todos os valores arredondados a 2 casas. Datas no fuso de Brasília (`today()` de queries.ts).

## Rotas de escrita (exigem sessão, como /debts)
- `GET /api/budget/items` → `{ items: BudgetItem[] }` (não arquivados)
- `POST /api/budget/items` body `{ kind, name, amount, start_month?, installments?, due_day?, match_text?, notes? }` → 201 `{ id }`
  (start_month padrão = mês atual). Validação: kind válido, name 1..80, amount > 0, installments null ou inteiro 1..600,
  due_day null ou 1..31, start_month AAAA-MM, match_text ≤ 120, notes ≤ 500. Erro 400 `{ error }` em português.
- `PUT /api/budget/items/:id` mesmo body → `{ id }`
- `DELETE /api/budget/items/:id` → arquiva → `{ ok: true }` (404 se não existir)
- `PUT /api/budget/status` body `{ month, ref, status: 'paid'|'unpaid'|null }` (null apaga o manual e volta ao automático) → `{ ok: true }`
- `PUT /api/budget/splits` body `{ group_key, person, share_percent?, share_amount? }` → `{ ok: true }`
- `DELETE /api/budget/splits` body `{ group_key }` → `{ ok: true }`

## Arquivos
- Backend: `apps/api/src/db.ts` (tabelas), `apps/api/src/budget.ts` (novo: toda a lógica, função `budget(db, month)` e CRUD),
  `apps/api/src/app.ts` (rotas), `apps/api/test/budget.test.ts` (novo).
- Frontend: `apps/web/src/views/Budget.tsx` (novo), `apps/web/src/api.ts` (tipos), `apps/web/src/main.tsx` (aba), `apps/web/src/style.css`.
- MCP/docs: `apps/api/src/mcp.ts` (ferramenta somente leitura `orcamento_mes`), `README.md`.
