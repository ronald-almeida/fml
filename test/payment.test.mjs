import test from 'node:test';
import assert from 'node:assert/strict';
import { checkoutConfig, createPayment, paymentStatus, receipt, signSession, readSession, validCpf } from '../lib/payment.js';
const env = { NEXUM_CHAT_ID: 'test-account', NEXUM_API_CREDENTIAL: 'test-credential', CHECKOUT_SECRET: 'test-only-secret-with-more-than-32-characters' };
const body = () => ({ orderToken: checkoutConfig(env).orderToken, name: 'João da Silva', email: 'teste@example.com', emailConfirmation: 'teste@example.com', cpf: '529.982.247-25', phone: '(75) 99999-9999', postalCode: '44000-000' });
const respond = (data, status = 200, headers = {}) => async () => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const pending = { ok: true, tx_id: 'test_pix_123', amount: 97, qr_code_text: '000201-test-fixture', status: 'PENDING', expires_in_seconds: 1800 };

test('cobrança sempre usa R$ 97, normaliza o nome e mantém os segredos no servidor', async () => {
  let request;
  const payment = await createPayment({ ...body(), amount: 1, status: 'PAID' }, { env, fetchImpl: async (url, options) => { request = { url, ...options }; return new Response(JSON.stringify(pending)); } });
  assert.equal(JSON.parse(request.body).amount, 97);
  assert.equal(JSON.parse(request.body).generatedName, 'Joao da Silva');
  assert.equal(request.headers['X-API-Credential'], env.NEXUM_API_CREDENTIAL);
  assert.equal(request.url, 'https://api.nexumpaybot.com/api/public/pix/create');
  assert.equal(payment.status, 'PENDING');
  assert.equal(JSON.stringify(payment).includes('test-credential'), false);
  assert.equal(JSON.stringify(payment).includes('52998224725'), false);
});
test('retry mantém a mesma chave idempotente e o mesmo corpo no provedor', async () => {
  const input = body(), requests = [];
  const fetchImpl = async (_url, options) => { requests.push(options); return new Response(JSON.stringify(pending)); };
  await createPayment(input, { env, fetchImpl }); await createPayment(input, { env, fetchImpl });
  assert.equal(requests[0].headers['Idempotency-Key'], requests[1].headers['Idempotency-Key']);
  assert.equal(requests[0].body, requests[1].body);
});
test('não chama o provedor com CPF inválido ou confirmação de email diferente', async () => {
  let calls = 0;
  for (const invalid of [{ cpf: '11111111111' }, { emailConfirmation: 'diferente@example.com' }]) {
    await assert.rejects(() => createPayment({ ...body(), ...invalid }, { env, fetchImpl: async () => { calls++; } }), { status: 400 });
  }
  assert.equal(calls, 0); assert.equal(validCpf('52998224725'), true);
});
test('recusa assinatura alterada, token vencido e token do tipo errado', () => {
  const token = checkoutConfig(env).orderToken;
  assert.throws(() => readSession(token.slice(0, -4) + 'xxxx', env.CHECKOUT_SECRET, 'order'), { status: 401 });
  assert.throws(() => readSession(token, env.CHECKOUT_SECRET, 'payment'), { status: 401 });
  const expired = signSession({ kind: 'order', orderId: '00000000-0000-4000-8000-000000000000' }, env.CHECKOUT_SECRET, Date.now() - 8 * 86400000);
  assert.throws(() => readSession(expired, env.CHECKOUT_SECRET, 'order'), { status: 401 });
});
test('valor incorreto e transação diferente nunca liberam a página de obrigado', async () => {
  const payment = await createPayment(body(), { env, fetchImpl: respond(pending) });
  for (const invalid of [{ amount: 0.97 }, { amount: 9700 }, { tx_id: 'another_transaction' }]) {
    await assert.rejects(() => receipt(payment.token, { env, fetchImpl: respond({ ...pending, status: 'PAID', ...invalid }) }), { status: 502 });
  }
});
test('pagamento pendente ou reembolsado não retorna link de acesso', async () => {
  const payment = await createPayment(body(), { env, fetchImpl: respond(pending) });
  for (const status of ['PENDING', 'UNKNOWN', 'REFUNDED', 'EXPIRED', 'CANCELLED']) {
    const data = await receipt(payment.token, { env, fetchImpl: respond({ ...pending, status }) });
    assert.notEqual(data.status, 'PAID'); assert.equal(data.contactUrl, undefined);
  }
});
test('confirmado pela API libera o WhatsApp correto e evita uma segunda consulta em 30 segundos', async () => {
  const payment = await createPayment(body(), { env, fetchImpl: respond(pending) });
  const verified = await paymentStatus(payment.token, { env, fetchImpl: respond({ ...pending, status: 'PAID' }) });
  const confirmed = await receipt(verified.token, { env, fetchImpl: () => { throw new Error('Não consultar novamente ainda'); } });
  assert.equal(confirmed.status, 'PAID'); assert.equal(new URL(confirmed.contactUrl).pathname, '/5575988393742');
  assert.match(decodeURIComponent(confirmed.contactUrl), /97,00.*Advento em Família/);
  assert.equal(confirmed.refundUrl, 'https://reembolso-de-alunos.vercel.app/');
});
test('PROCESSING sem QR mantém a transação para consulta, sem inventar expiração', async () => {
  const payment = await createPayment(body(), { env, fetchImpl: respond({ ...pending, qr_code_text: '', status: 'PROCESSING', expires_in_seconds: undefined }, 202) });
  assert.equal(payment.status, 'PROCESSING'); assert.equal(payment.code, ''); assert.equal(payment.expiresAt, null);
  assert.ok(payment.token);
});
test('respeita Retry-After e preserva falhas de rede como erro recuperável', async () => {
  await assert.rejects(() => createPayment(body(), { env, fetchImpl: respond({}, 429, { 'Retry-After': '90' }) }), { status: 429, retryAfter: 90 });
  await assert.rejects(() => createPayment(body(), { env, fetchImpl: async () => { throw new Error('DNS'); } }), { status: 503 });
});
test('sem configuração não gera cobrança nem devolve sessão utilizável', async () => {
  assert.equal(checkoutConfig({}).available, false); assert.equal(checkoutConfig({}).orderToken, null);
  await assert.rejects(() => createPayment(body(), { env: {}, fetchImpl: () => { throw new Error('Não chamar'); } }), { status: 503 });
});
