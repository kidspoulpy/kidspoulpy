# Loja Poulpy

Loja de um único livro com servidor Node.js 24, SQLite e interface em português. O servidor local não exige instalação de pacotes.

## Executar

Nesta pasta, copie `.env.example` para `.env` e execute `npm start`. Abra o endereço exibido no terminal. O exemplo usa a porta 4317. O banco fica em `data/shop.sqlite`. Em hospedagem Node, use disco persistente e HTTPS. Ative `COOKIE_SECURE=true` atrás do proxy HTTPS.

## Produto e frete

`BOOK_PRICE_CENTS=4990` define o valor do exemplar em centavos. A loja busca cidade e UF pelo CEP no ViaCEP e aplica uma tarifa própria estável de R$ 4,01 a R$ 9,99 por município. O servidor reconfere endereço, quantidade e total ao criar o pedido.

## Pagamento

### Pix

Configure `PIX_PROVIDER=gladepay`, `GLADEPAY_API_KEY`, `GLADEPAY_WEBHOOK_SECRET` e a origem HTTPS da loja em `PUBLIC_ORIGIN`. No painel do provedor, cadastre `https://SEU-DOMINIO/api/notifications/gladepay` e copie o segredo de assinatura correspondente. O provedor precisa acessar essa rota sem login da hospedagem.

A loja envia o total e a referência do pedido ao endpoint de depósito e apresenta o QR Code e o Pix copia e cola. O comprador pode reabrir o QR em Pedidos. O webhook valida o HMAC-SHA256 sobre o corpo original com tolerância de cinco minutos e confere tipo, referência, identificador e valor. A consulta autenticada usa o identificador público. Em caso de timeout ao criar o Pix, confira a referência no painel e aguarde a notificação antes de criar outro pedido.

### Cartão

Configure `MP_PUBLIC_KEY` e `MP_ACCESS_TOKEN` e habilite **3 parcelas sem acréscimo para o comprador** na conta recebedora do Mercado Pago. O formulário oferece exatamente três parcelas. O servidor consulta o plano de parcelamento e confere taxa zero e valor total antes de criar a cobrança. O SDK tokeniza o cartão no navegador.

Reinicie o servidor após editar o ambiente. Valide os métodos com credenciais da loja antes da abertura de vendas.

## Hospedagem Sites

`npm run build` prepara os arquivos públicos e o Worker usando o mesmo código da API. O banco hospedado usa o binding D1 `DB` e as migrações em `drizzle`. Configure os segredos no ambiente de execução do Site. O arquivo local `.env` fica fora da publicação.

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
- `PIX_PROVIDER`
- `GLADEPAY_API_KEY`
- `GLADEPAY_WEBHOOK_SECRET`
- `MP_PUBLIC_KEY`
- `MP_ACCESS_TOKEN`
- `PUBLIC_ORIGIN` — the deployed HTTPS origin, used by payment notifications.
- `PAYMENT_PROVIDER=ezfy` — use the hosted EzFy checkout for Pix and card.
- `EZFY_CHECKOUT_URL` — the complete public checkout URL for the Poulpy book product (copy it from the EzFy product panel).
- `EZFY_WEBHOOK_SECRET` — the private `whsec_...` secret. Keep it server-side and configure the EzFy webhook URL as `https://kidspoulpy.vercel.app/api/notifications/ezfy`, subscribed to `payment.created`, `payment.approved`, `payment.failed` and `payment.refunded`.

Never add `.env` to GitHub. After configuring Vercel variables, deploy the `main` branch. Apply database migrations separately with `node --env-file=.env supabase/apply.mjs` from a trusted local environment.
