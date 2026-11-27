# Loja Poulpy

Loja de um único livro com servidor Node.js 24, SQLite e interface em português. O servidor local não exige instalação de pacotes.

## Executar

Nesta pasta, copie `.env.example` para `.env` e execute `npm start`. Abra o endereço exibido no terminal. O exemplo usa a porta 4317. O banco fica em `data/shop.sqlite`. Em hospedagem Node, use disco persistente e HTTPS. Ative `COOKIE_SECURE=true` atrás do proxy HTTPS.

## Produto e frete

`BOOK_PRICE_CENTS=8990` define o valor do exemplar em centavos. A loja busca cidade e UF pelo CEP no ViaCEP e aplica uma tarifa própria estável de R$ 4,01 a R$ 9,99 por município. O servidor reconfere endereço, quantidade e total ao criar o pedido.

## Pagamento

O adaptador incluído é o Mercado Pago. Configure `PAYMENT_PROVIDER=mercadopago`, `MP_PUBLIC_KEY` e `MP_ACCESS_TOKEN` da mesma conta e ambiente. Reinicie o servidor após editar o arquivo. Use as credenciais de teste e valide o checkout com a conta do vendedor antes de ativar cobranças reais. Para Pix, a conta precisa estar habilitada e ter chave Pix.

O Payment Brick exibe Pix e cartão de crédito à vista. O provedor tokeniza o cartão no navegador. A chave secreta fica no servidor. Sem credenciais, o pedido pode ser salvo e retomado. O checkout só confirma a cobrança com resposta autenticada do provedor.

Configure `PUBLIC_ORIGIN` com a origem HTTPS pública para receber notificações em `/api/notifications/mercadopago`. Ao receber uma notificação, o servidor consulta o pagamento diretamente no provedor e confere pedido, moeda e valor. A consulta em Meus pedidos também atualiza o estado.

### Outro provedor

Um novo gateway precisa de um adaptador para as APIs específicas dele. Registre no mapa `providers` em `payments.js` os métodos `config`, `charge` e `read`, normalizando a resposta de cobrança para o formato usado por `recordPayment`. Implemente `mount` em `public/gateways/<nome>.js` para renderizar o checkout tokenizado do provedor. O módulo recebe o total, a chave pública e a função de envio. Após integrar e testar o adaptador, selecione-o por `PAYMENT_PROVIDER`. ZucroPay depende de integração própria.

## Hospedagem Sites

`npm run build` prepara os arquivos públicos e o Worker usando o mesmo código da API. O banco hospedado usa o binding D1 `DB` e as migrações em `drizzle`. Configure os segredos no ambiente de execução do Site. O arquivo local `.env` fica fora da publicação.

## Imagens

Mascote e vídeo fornecidos pela Poulpy. As imagens de páginas são quadros da demonstração. A foto da capa é do [Livro Inteligente de Aprendizagem Infantil](https://minikidsshop.com/products/livro-inteligente-de-aprendizagem-infantil).
