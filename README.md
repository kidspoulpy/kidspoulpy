# Loja Poulpy

Loja de um único livro com Node.js 24, PostgreSQL no Supabase e interface responsiva em português.

## Executar

Nesta pasta, copie `.env.example` para `.env`, preencha `DATABASE_URL` e as credenciais REST da Cakto e execute `npm start`. O servidor local usa a porta 4317 e o mesmo banco Supabase do ambiente online. Em produção, cookies recebem a flag `Secure` automaticamente via HTTPS.

## Produto e frete

`BOOK_PRICE_CENTS=4990` define o valor do exemplar em centavos. A loja busca cidade e UF pelo CEP no ViaCEP e aplica uma tarifa própria estável de R$ 4,01 a R$ 9,99 por município. O servidor reconfere endereço, quantidade e total ao criar o pedido.

## Checkout Cakto

A loja gera o Pix pela API pública Cakto, mostra QR Code e copia-e-cola na própria página, e confere o valor devolvido pela Cakto contra o total salvo no pedido. Como o endpoint de cobrança aceita uma oferta e não recebe valor de frete separado, o servidor cria/reutiliza uma oferta do produto para o total exato (livros + frete) antes de criar o Pix. `CAKTO_CLIENT_ID`, `CAKTO_CLIENT_SECRET`, `CAKTO_PRODUCT_ID` e `CAKTO_WEBHOOK_SECRET` são exclusivos do servidor.

Configure na Cakto um webhook para `https://SEU-DOMINIO/api/notifications/cakto` com eventos de aprovação, estorno e chargeback, e grave o signing secret como `CAKTO_WEBHOOK_SECRET`. A assinatura HMAC e o timestamp são validados sobre o corpo original; depois o servidor consulta o pedido pela API Cakto antes de mudar o status local. O checkout próprio oferece Pix.

A Cakto adiciona cada oferta dinâmica ao catálogo do produto e pode incluí-la no checkout padrão. A API atual não documenta um campo de frete ou valor arbitrário no endpoint de cobrança, então este método cria uma oferta por total distinto usado pela loja.

## Imagens

Mascote e vídeo fornecidos pela Poulpy. As imagens de páginas são quadros da demonstração. A foto da capa é do [Livro Inteligente de Aprendizagem Infantil](https://minikidsshop.com/products/livro-inteligente-de-aprendizagem-infantil).

## Supabase

O servidor Node local usa PostgreSQL do Supabase. Configure `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` e `DATABASE_URL` em `.env`. O arquivo `.env` é ignorado pelo Git. Use a senha do banco no `DATABASE_URL` e a conexão Session Pooler da região do projeto.

Aplique o esquema com `node --env-file=.env supabase/apply.mjs`. As migrações criam usuários e hashes de senha, sessões, pedidos, tentativas de login e pagamentos, com chaves estrangeiras, índices, restrições e RLS. O servidor usa a conexão PostgreSQL para todas as operações de conta, checkout, pedidos, pagamentos e rastreamento.

As chaves secretas são exclusivas do servidor. Nunca use `SUPABASE_SECRET_KEY` no navegador.
## Vercel deployment

Import this GitHub repository into Vercel with the Root Directory set to `loja` if the repository contains the parent folder, or to `.` if `loja` itself is the repository root. Vercel serves the storefront from `public/` and routes `/api/*` to the Node serverless function.

Add these variables in Vercel Project Settings → Environment Variables, for Production and Preview as needed:

- `DATABASE_URL` — Supabase Session Pooler connection string, using the database password.
- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY` — server-side only.
- `BOOK_PRICE_CENTS`
- `PAYMENT_PROVIDER=cakto`
- `CAKTO_CLIENT_ID` e `CAKTO_CLIENT_SECRET` — credenciais de API REST, servidor apenas, com escopos `write offers` e `write payments`.
- `CAKTO_PRODUCT_ID` — ID do produto Cakto existente.
- `CAKTO_WEBHOOK_SECRET` — segredo de assinatura do webhook.
- `PUBLIC_ORIGIN` — the deployed HTTPS origin, used by payment notifications.

Never add `.env` to GitHub. After configuring Vercel variables, deploy the `main` branch. Apply database migrations separately with `node --env-file=.env supabase/apply.mjs` from a trusted local environment.
