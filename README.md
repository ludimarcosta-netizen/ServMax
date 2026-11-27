# SERVMAX

Sistema de gestão para pequenos e médios negócios de vários segmentos: loja de roupas, assistência técnica, prestação de serviços, construtora e comércio em geral. Um único sistema, com módulos que se ligam e desligam conforme o tipo de negócio.

## O que cobre

| Área | O que faz |
|---|---|
| **Vendas / PDV** | Carrinho com leitura de código de barras, desconto com limite por perfil, pagamento misto (dinheiro, PIX, cartão, crediário), comprovante, cancelamento com estorno de estoque, recebimento e comissão |
| **Condicional** | Saída para experimentar com **reserva** de estoque, acerto parcial (devolvido × comprado), venda gerada do que ficou, prazo, termo de saída e lembrete por WhatsApp |
| **Orçamentos** | Itens do catálogo ou avulsos, link público para o cliente aprovar/recusar, conversão em venda, ordem de serviço ou obra, sugestão de itens por IA (opcional) |
| **Ordens de serviço** | Quadro por situação, equipamento/série/acessórios, peças e mão de obra, baixa de estoque na conclusão, entrega com cobrança, garantia e comissão do técnico |
| **Obras e projetos** | Etapas com avanço, custos (material sai do estoque), medições faturáveis, orçado × realizado e margem |
| **Produtos e serviços** | Variações (tamanho/cor/…) com SKU e código de barras por variação, custo médio, serviços sem estoque |
| **Estoque** | Saldo físico, reservado e disponível; razão de movimentações; inventário e ajustes com motivo; alerta de mínimo |
| **Compras** | Entrada de mercadoria com custo médio ponderado e geração de contas a pagar |
| **Financeiro** | Contas a receber/pagar, baixa parcial, juros e multa de atraso, caixa (abertura, sangria, suprimento, fechamento com diferença) |
| **Funcionários** | Cadastro, ponto, comissões (pagamento gera conta a pagar) |
| **Relatórios** | Vendas (dia/vendedor/produto/cliente), fluxo de caixa realizado e previsto, DRE simples, inadimplência, estoque valorizado, exportação CSV |
| **Sistema** | Perfis de acesso (admin, gerente, financeiro, vendedor, técnico, estoquista), auditoria, tema claro/escuro, uso no celular |

## Rodar

Requer **Node 24** (usa `node:sqlite`, sem compilação nativa).

```bash
npm install
npm run dev          # http://localhost:3000 — na primeira vez abre a configuração inicial
```

Na primeira abertura você cria o administrador e escolhe o tipo de negócio. Na tela inicial há o botão **Carregar dados de demonstração** (só funciona em base vazia).

Outros comandos: `npm run lint` · `npm test` · `npm run build` · `npm start` · `npm run seed` (demo via terminal) · `npm run backup`.

## Produção com Docker

```bash
cp .env.example .env     # ajuste; use COOKIE_SECURE=true e TRUST_PROXY=true atrás de HTTPS
docker compose up -d --build
```

O banco fica em `./database/servmax.db` (volume). **Backup**: `npm run backup` (host) ou `docker compose exec servmax node dist/backup.cjs`. Gera cópia consistente (`VACUUM INTO`) em `database/backups`, mantendo as 30 mais recentes. **Restaurar**: pare o serviço, copie o `.db` do backup para `database/servmax.db`, suba de novo. Agende o backup (cron/Agendador de Tarefas) e copie a pasta para fora do servidor.

## Arquitetura

```
shared/    regras e definições usadas pelo servidor e pelo front (permissões, segmentos, entidades, formatação)
server/    API Express + SQLite (node:sqlite)
  migrations.ts   esquema versionado (SQL portável para PostgreSQL)
  services/       regras transacionais: estoque, vendas, condicional, orçamentos, OS, compras, financeiro
  routes-*.ts     endpoints por área; crud.ts gera o CRUD simples a partir de shared/entities.ts
src/       React 19 + Tailwind 4 (tokens do DESIGN.md linear.app, claro e escuro)
tests/     Vitest: serviços transacionais e API (autenticação, permissões, fluxos)
```

Decisões que importam:
- **Dinheiro em centavos inteiros**; quantidades com 3 casas. Nada de ponto flutuante em valores.
- **Estoque só muda pelo razão de movimentações**, dentro de transação; disponível = físico − reservado. O cliente nunca envia saldo, total ou custo: o servidor recalcula tudo a partir do cadastro.
- **Segurança**: senha com scrypt, sessão em cookie httpOnly, limite de tentativas de login, permissões por perfil no servidor (cada rota), campos graváveis por lista fixa, auditoria de escritas, IA só para usuário logado.
- **Fuso**: datas do negócio usam `APP_TZ` (padrão America/Sao_Paulo).
- **Um negócio por instalação**; o tipo de negócio só liga/desliga módulos e ajusta nomes.

## Limites conhecidos

- SQLite atende bem uma instância e baixa concorrência de escrita. Para várias instâncias, relatórios pesados ou crescimento, migre para PostgreSQL (o esquema foi escrito para isso).
- Não há emissão fiscal (NF-e/NFC-e), integração bancária/boleto nem maquininha; os pagamentos são registrados manualmente.
- Cancelar compra recebida não restaura o custo médio anterior.
- Limite de tentativas de login e de respostas públicas de orçamento ficam em memória (reiniciam com o servidor).
