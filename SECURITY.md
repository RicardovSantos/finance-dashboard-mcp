# Segurança

Este projeto lida com **dados financeiros pessoais** (saldos, lançamentos, dívidas). Trate a instância como trataria um app de banco.

## Reportar uma vulnerabilidade

Use o **Private vulnerability reporting** do GitHub (aba *Security* → *Report a vulnerability*). Não abra issue pública com detalhes de exploração e **nunca** cole dados financeiros reais, credenciais ou a URL do seu MCP em issues.

## O que está protegido

- **Login do painel:** senha comparada em tempo constante, limite de 8 erros por 10 minutos por IP, cookie de sessão assinado (HMAC), `HttpOnly`, `SameSite=Strict` e `Secure` atrás de HTTPS, validade de 30 dias.
- **API:** todas as rotas (exceto sessão, login e `/health`) exigem sessão; entradas validadas (datas, meses, números, tamanhos); SQL sempre parametrizado; corpo JSON limitado (32 kB na API, 256 kB no MCP).
- **MCP:** somente leitura (nenhuma ferramenta escreve, e todas declaram `readOnlyHint`). Sem segredo válido responde **404**, não revela que o endpoint existe. O segredo é comparado em tempo constante. Modo sem estado, um servidor novo por requisição.
- **Pluggy:** credenciais só em variáveis de ambiente; erros mostram apenas status HTTP e rota, nunca o corpo da resposta; `PLUGGY_BASE_URL` só aceita HTTPS (ou HTTP em localhost) e rejeita credenciais embutidas na URL, para as credenciais não irem a um destino errado.
- **Navegador:** cabeçalhos CSP restritiva, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`; o service worker nunca guarda `/api` nem `/mcp`.
- **Contêiner:** usuário não root, volume dedicado `/data`, `docker-compose` publica só em `127.0.0.1`.
- **Repositório:** gitleaks na CI, secret scanning e push protection ativados, dependências de produção sem vulnerabilidade conhecida no momento da publicação (`npm audit`).

## Limites e riscos (leia antes de usar com dados reais)

1. **Os dados saem do seu servidor quando o MCP é usado.** Cada resposta de ferramenta (por exemplo, a lista de transações) vai para o provedor da IA que você conectou. "Somente leitura" não significa "privado". Se isso não for aceitável, não habilite o MCP (deixe `MCP_SECRET` vazio).
2. **O segredo do MCP vai na URL** (`/mcp/<segredo>`). URLs podem aparecer em logs de proxy, histórico e ferramentas de monitoramento. Trate a URL completa como senha e troque o `MCP_SECRET` se ela vazar. O endpoint também aceita `Authorization: Bearer`, que evita o segredo na URL quando o cliente suporta.
3. **O banco SQLite não é criptografado.** Quem ler o volume lê tudo. Use disco criptografado, proteja o acesso ao servidor e faça backup do volume.
4. **Sem TLS embutido.** Exponha somente atrás de um proxy reverso com HTTPS; sem isso a senha e o cookie trafegam em claro. O cookie só recebe `Secure` quando a requisição chega por HTTPS.
5. **Limite de tentativas é por IP e em memória.** Reinicia com o processo e depende de o proxy repassar o IP corretamente (`trust proxy` está em 1 salto). Não substitui uma senha forte, nem MFA, que não existe aqui.
6. **Usuário único.** Não há contas, papéis nem trilha de auditoria. Quem tem a senha vê e edita tudo (dívidas e itens de orçamento).
7. **A sincronização guarda o que a Pluggy devolve** (descrições, estabelecimentos, categorias e o campo de número da conta, que a Pluggy normalmente já entrega mascarado). Não guarda CVV nem o corpo bruto das respostas. Pela LGPD, você é o controlador dos seus próprios dados: revise o que conecta.
8. **Números são estimativas.** Fatura por mês, parcelas restantes e "sobra do pagamento" são calculadas a partir dos lançamentos e não substituem a fatura oficial. Não tome decisões financeiras importantes sem conferir no banco.
9. **A sincronização com a Pluggy real não foi validada neste repositório** (os testes usam um servidor simulado). Valide com os seus dados.
10. **Dependências:** o projeto usa o SDK oficial do MCP, Express, Zod e Vite/React. Mantenha atualizado (o Dependabot está configurado).
