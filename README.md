<p align="center"><img src="docs/images/banner.svg" alt="finance-dashboard-mcp" width="100%"></p>

# finance-dashboard-mcp

Painel de finanças pessoais (instalável como PWA) com um servidor **MCP somente leitura**, para o Claude responder perguntas como "quanto gastei em mercado este mês?" ou "quanto sobra do meu pagamento?". Sincroniza com o [Pluggy](https://pluggy.ai) (Open Finance / MeuPluggy), guarda tudo em um SQLite no **seu** servidor e não escreve nada de volta no banco.

> Projeto de portfólio e de uso pessoal. Todos os dados de exemplo (estabelecimentos, valores, pessoas) são fictícios. Nada neste repositório vem de uma conta real.

![fluxo](docs/images/fluxo-dados.svg)

## Por que eu fiz este MCP

| Problema | Solução |
|---|---|
| O app do banco não mostrava o mês por categoria nem as parcelas, e a IA não conseguia responder "quanto sobra este mês". | Painel PWA que lê o banco via Pluggy, sem contar pagamento de fatura, transferência entre contas próprias e investimento em dobro, e um MCP só de leitura. |

## Experimente em 2 minutos, sem banco nem Pluggy

Precisa de Node 22+.

```bash
npm ci
read -rsp "Senha do painel (10+ caracteres): " APP_PASSWORD; export APP_PASSWORD
export DATA_DIR="$(mktemp -d)"     # banco descartável
npm run demo                        # cria dados 100% fictícios
npm run build && npm start          # abra http://localhost:3000
```

O `npm run demo` recusa rodar se o banco já tiver lançamentos, para nunca misturar dados reais com fictícios.

## O que tem

| Parte | O que faz |
|---|---|
| Painel (React, PWA) | Visão geral do mês, transações com filtros, cartões e parcelas, dívidas, **orçamento mensal** (sobra do pagamento, compras divididas, parcelas futuras projetadas) e ajustes |
| API (Express) | Login por senha, leitura e cadastro manual (dívidas e itens de orçamento), sincronização |
| Sincronização | Pluggy `/v2/transactions` com cursor, sem duplicar, remove pendentes que viraram lançamentos postados |
| MCP | 11 ferramentas **somente leitura** (tabela abaixo) |

Receitas e gastos ignoram pagamento de fatura, transferência entre contas próprias e investimentos, para não contar em dobro. A direção (entrada/saída) vem do campo `type` da Pluggy, não do sinal do valor. Fatura por mês e parcelas restantes são **estimativas** montadas a partir dos lançamentos, não o valor oficial do banco. As regras do orçamento estão em [`docs/orcamento-spec.md`](docs/orcamento-spec.md).

### Ferramentas MCP

| Ferramenta | Para que serve |
|---|---|
| `resumo_financeiro` | Receitas, gastos, saldo do mês e comparação com o mês anterior |
| `listar_transacoes` | Lançamentos com filtros (período, texto, categoria, valor, conta) |
| `gastos_por_categoria` | Total e percentual por categoria |
| `evolucao_mensal` | Receitas, gastos e saldo mês a mês |
| `cartoes` | Limite, usado, vencimento e estimativa das faturas |
| `parcelas_abertas` | Compras parceladas em aberto |
| `gastos_recorrentes` | Assinaturas e contas fixas detectadas |
| `contas_e_saldos` | Contas sincronizadas e saldos |
| `dividas` | Dívidas cadastradas à mão |
| `orcamento_mes` | Orçamento do mês: sobra do pagamento, gasto pessoal, total devido, projeção de 6 meses |
| `status_sincronizacao` | Quando os dados foram atualizados e se houve erro |

## Onde ficam as chaves e os segredos

Só em variáveis de ambiente do servidor. O [`.env.example`](.env.example) lista todas, com valores vazios.

| Variável | Segredo? | Função |
|---|---|---|
| `APP_PASSWORD` | **sim** | Senha do painel (mín. 10 caracteres). Sem ela o login fica bloqueado |
| `MCP_SECRET` | **sim** | Segredo do endereço `/mcp/<MCP_SECRET>` (mín. 24 caracteres). Sem ele o MCP fica desativado |
| `PLUGGY_CLIENT_ID` | **sim** | Credencial da sua aplicação na Pluggy |
| `PLUGGY_CLIENT_SECRET` | **sim** | Credencial da sua aplicação na Pluggy |
| `PLUGGY_ITEM_ID` | sim (trate como) | Conexão do MeuPluggy. Aceita vários, separados por vírgula |
| `SESSION_SECRET` | **sim** | Assina o cookie de sessão. Se ausente, é gerado e guardado em `DATA_DIR/.session_secret` |
| `SYNC_INTERVAL_HOURS` | não | Padrão 6. `0` desliga a sincronização automática |
| `DATA_DIR`, `PORT` | não | Pasta do banco (`/data` no contêiner) e porta |
| `MCP_HOST` | não | Domínio exclusivo do MCP: nele só `/mcp` e `/health` respondem |
| `PLUGGY_BASE_URL` | não | Só para testes. Precisa ser HTTPS (HTTP só em localhost) e sem usuário/senha na URL |

## Usando com dados reais

1. Crie uma aplicação no painel da Pluggy e conecte sua conta pelo MeuPluggy.
2. Preencha as variáveis acima **no servidor** (nunca no GitHub).
3. Suba com `docker compose up --build` (a porta fica presa em `127.0.0.1`; para expor, use um proxy reverso com HTTPS) ou em qualquer host que rode o `Dockerfile`, com **volume persistente em `/data`**.
4. Em Ajustes, toque em "Sincronizar agora". Confira em "Diagnóstico de lançamentos" a contagem `CREDIT/DEBIT/neg|pos`: compras de cartão devem vir como `DEBIT`.
5. Compare o total de gastos do mês com a fatura do app do seu banco antes de confiar nos números.

**Estado de validação, sem exagero:** a sincronização foi testada contra um servidor Pluggy simulado (os testes sobem um). A convenção de sinais de cartão da Pluggy e a conferência com a fatura real são **validações que o dono precisa fazer com os próprios dados**.

## Desenvolvimento

```bash
npm ci
npm run dev        # API em :3333 e painel em :5173
npm test           # 31 testes automatizados da API
npm run build
```

Os testes cobrem autenticação, sincronização com paginação, regras do orçamento, MCP (protocolo, autenticação, validação) e a validação de `PLUGGY_BASE_URL`. A CI roda build, testes, `npm audit` das dependências de produção e [gitleaks](https://github.com/gitleaks/gitleaks).

## Segurança

Leia o [SECURITY.md](SECURITY.md): modelo de ameaças, o que está protegido e, principalmente, os limites. Resumo: **dados financeiros são sensíveis**; o MCP é somente leitura, mas tudo que ele lê é enviado ao provedor da IA que você usar.

## Licença

MIT. Veja [LICENSE](LICENSE).
