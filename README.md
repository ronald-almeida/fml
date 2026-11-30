# Advento em Família — checkout Pix

Checkout baseado na referência fornecida, com preço fixo de **R$ 97,00**, sem cupom e somente Pix. Capa original do produto, rodapé “Pagamento Seguro”, página de obrigado com acesso por WhatsApp e página de encaminhamento para a central de reembolso.

## Desenvolvimento

Requer Node.js 24. Não há dependências de produção ou instalação necessária.

```sh
node scripts/check.mjs
node --test --test-isolation=none test/*.test.mjs
node --env-file-if-exists=.env.local scripts/dev.mjs
```

## Configuração da Vercel

Repositório: `ronald-almeida/fml`. Build: `node scripts/check.mjs`. Output: `public`. Install: `node --version`. As rotas `api/` são funções Node.js.

Configure como secrets de Production:

- `NEXUM_CHAT_ID`: identificador da conta recebedora.
- `NEXUM_API_CREDENTIAL`: credencial da API Nexum.
- `CHECKOUT_SECRET`: segredo aleatório exclusivo com pelo menos 32 caracteres.

`NEXUM_ORIGIN` é opcional e usa `https://nexumpaybot.com` por padrão. Nunca exponha secrets no HTML, no GitHub ou em logs. Sem configuração, o checkout informa indisponibilidade e desabilita a geração de Pix. Após configurar variáveis, faça um novo deployment.

## Fluxo e integridade do pagamento

- `/api/config` emite um identificador assinado por pedido e informa disponibilidade da configuração.
- `/api/pix/create` valida os dados e fixa o valor em R$ 97 no servidor. Envia `Idempotency-Key` e `externalReference` à Nexum. Repetições do mesmo pedido mantêm a chave.
- `/api/pix/status` consulta o provedor. O cliente aguarda pelo menos 30 segundos entre consultas e respeita `Retry-After`.
- `/api/receipt` só libera o link de acesso após confirmação do provedor e validação de valor e transação. Uma prova assinada recente evita nova consulta dentro dos mesmos 30 segundos.
- `/obrigado` orienta a solicitar acesso no WhatsApp **+55 75 98839-3742**, recuperado do checkout recente `cap`.
- `/reembolso` encaminha para `https://reembolso-de-alunos.vercel.app/`, sem executar devoluções automaticamente.

O Pix é desenhado localmente a partir do código retornado pela Nexum. Não há serviços externos de QR Code, coleta de cartão ou envio automático de mensagens no WhatsApp. A Nexum mantém os registros dos pagamentos. Não há webhook nem banco de dados local; a confirmação é consultada diretamente no provedor.

## Fonte da integração e limite de validação

A implementação segue a documentação da Nexum capturada em 20/11/2026 em outro checkout do mesmo workspace: base `https://api.nexumpaybot.com`, criação `POST /api/public/pix/create` e consulta `GET /api/public/pix/status/{tx_id}`. Em 30/11/2026, os domínios da documentação e da API não estavam resolvendo no DNS. Os testes usam respostas simuladas e não movimentam dinheiro. Uma transação real ainda depende do restabelecimento do serviço, da confirmação do endereço atual e da configuração das credenciais.

O gerador de QR Code em `public/vendor` inclui seu aviso de licença MIT. A capa foi obtida da referência fornecida pelo usuário. Nenhuma credencial ou rastreador da página de referência foi copiado.
