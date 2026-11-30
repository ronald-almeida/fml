import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export const AMOUNT = 97;
export const PRODUCT = 'Advento em Família';
export const WHATSAPP = '5575988393742';
export const REFUND_URL = 'https://reembolso-de-alunos.vercel.app/';
const BASE = 'https://api.nexumpaybot.com';
const PAID = new Set(['PAID', 'APPROVED', 'COMPLETED', 'SUCCESS', 'CONFIRMED', 'COMPLETO']);
const FAILED = new Set(['FAILED', 'FAIL', 'ERROR', 'REJECTED', 'REFUNDED']);
export class HttpError extends Error {
  constructor(status, message, field, retryAfter) { super(message); Object.assign(this, { status, field, retryAfter }); }
}
export function ready(env = process.env) {
  return Boolean(env.NEXUM_CHAT_ID?.trim() && env.NEXUM_API_CREDENTIAL?.trim() && env.CHECKOUT_SECRET?.length >= 32);
}
export function normalizeStatus(value) {
  const status = String(value || '').toUpperCase();
  if (PAID.has(status)) return 'PAID';
  if (FAILED.has(status)) return 'FAILED';
  if (['CANCELLED', 'CANCELED'].includes(status)) return 'CANCELLED';
  if (status === 'EXPIRED') return 'EXPIRED';
  return status === 'PROCESSING' ? 'PROCESSING' : 'PENDING';
}
export function validCpf(input) {
  const cpf = String(input || '').replace(/\D/g, '');
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  for (let length = 9; length < 11; length++) {
    const sum = [...cpf.slice(0, length)].reduce((total, n, i) => total + Number(n) * (length + 1 - i), 0);
    if ((sum * 10) % 11 % 10 !== Number(cpf[length])) return false;
  }
  return true;
}
export function validateCustomer(body) {
  const name = String(body.name || '').trim().replace(/\s+/g, ' ');
  const generatedName = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[-'’]/g, ' ').replace(/\s+/g, ' ').trim();
  if (name.length > 120 || !/^[A-Za-z]{2,}(?: [A-Za-z]+)+$/.test(generatedName)) throw new HttpError(400, 'Informe seu nome e sobrenome.', 'name');
  const email = String(body.email || '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(400, 'Informe um e-mail válido.', 'email');
  if (email !== String(body.emailConfirmation || '').trim().toLowerCase()) throw new HttpError(400, 'Os e-mails precisam ser iguais.', 'emailConfirmation');
  const cpf = String(body.cpf || '').replace(/\D/g, '');
  if (!validCpf(cpf)) throw new HttpError(400, 'Confira os números do seu CPF.', 'cpf');
  const phone = String(body.phone || '').replace(/\D/g, '');
  if (!/^[1-9]{2}9\d{8}$/.test(phone)) throw new HttpError(400, 'Informe seu celular com DDD.', 'phone');
  if (!/^\d{8}$/.test(String(body.postalCode || '').replace(/\D/g, ''))) throw new HttpError(400, 'Informe um CEP com 8 números.', 'postalCode');
  if (body.website) throw new HttpError(400, 'Não foi possível validar esta solicitação.');
  return { generatedName, email, cpf };
}
function signature(value, secret) { return createHmac('sha256', secret).update(value).digest('base64url'); }
export function signSession(data, secret, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ ...data, exp: now + 7 * 86400000 })).toString('base64url');
  return `${payload}.${signature(payload, secret)}`;
}
export function readSession(token, secret, kind, now = Date.now()) {
  if (!secret || secret.length < 32) throw new HttpError(503, 'O pagamento está temporariamente indisponível.');
  if (typeof token !== 'string' || token.length > 2000) throw new HttpError(401, 'Pedido não encontrado. Volte ao checkout.');
  const [payload, sig, extra] = token.split('.');
  const expected = signature(payload || '', secret);
  if (extra || !sig || !/^[A-Za-z0-9_-]{43}$/.test(sig) || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw new HttpError(401, 'Não foi possível validar este pedido.');
  let data;
  try { data = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { throw new HttpError(401, 'Pedido inválido.'); }
  if (data.kind !== kind || !Number.isFinite(data.exp) || data.exp < now || !/^[0-9a-f-]{36}$/.test(data.orderId || '')) throw new HttpError(401, 'Sua sessão expirou. Volte ao checkout ou fale com o suporte.');
  if (kind === 'payment' && !/^[a-zA-Z0-9_-]{3,150}$/.test(data.txId || '')) throw new HttpError(401, 'Pedido inválido.');
  return data;
}
export function checkoutConfig(env = process.env) {
  return { amount: AMOUNT, product: PRODUCT, available: ready(env), orderToken: ready(env) ? signSession({ kind: 'order', orderId: randomUUID() }, env.CHECKOUT_SECRET) : null };
}
export async function nexum(path, { env = process.env, fetchImpl = fetch, body, idempotencyKey } = {}) {
  let response;
  try {
    response = await fetchImpl(`${BASE}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Origin: env.NEXUM_ORIGIN || 'https://nexumpaybot.com', 'X-API-Chat-Id': env.NEXUM_CHAT_ID, 'X-API-Credential': env.NEXUM_API_CREDENTIAL, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(25000),
    });
  } catch { throw new HttpError(503, 'O serviço Pix não respondeu. Tente novamente para recuperar a mesma cobrança.'); }
  if (response.status === 429) {
    const seconds = Math.min(300, Math.max(30, Number(response.headers.get('retry-after')) || 30));
    throw new HttpError(429, 'Aguarde alguns instantes antes de consultar novamente.', null, seconds);
  }
  let data;
  try { data = await response.json(); } catch { throw new HttpError(502, 'O serviço Pix não respondeu corretamente. Tente novamente.'); }
  if (!response.ok || data.ok === false) throw new HttpError(502, 'Não foi possível consultar o Pix. Tente novamente para recuperar a mesma cobrança.');
  return data;
}
function verifiedAmount(data, txId) {
  if (!/^[a-zA-Z0-9_-]{3,150}$/.test(data.tx_id || '') || (txId && data.tx_id !== txId) || !Number.isFinite(Number(data.amount)) || Number(data.amount) !== AMOUNT) throw new HttpError(502, 'Não foi possível validar o valor ou a identificação do pagamento.');
}
function paymentResult(data, orderId, env) {
  const status = normalizeStatus(data.status);
  const code = typeof data.qr_code_text === 'string' && data.qr_code_text.length < 4096 ? data.qr_code_text : '';
  const duration = Number(data.expires_in_seconds);
  // An absent provider expiry must not be presented as an invented payment deadline.
  const expiresAt = Number.isFinite(duration) && duration > 0 ? Date.now() + duration * 1000 : null;
  return { txId: data.tx_id, amount: AMOUNT, status, code, expiresAt,
    token: signSession({ kind: 'payment', orderId, txId: data.tx_id, ...(status === 'PAID' ? { paidAt: Date.now() } : {}) }, env.CHECKOUT_SECRET) };
}
export async function createPayment(body, dependencies = {}) {
  const env = dependencies.env || process.env;
  if (!ready(env)) throw new HttpError(503, 'O pagamento Pix está temporariamente indisponível. Tente novamente mais tarde.');
  const order = readSession(body.orderToken, env.CHECKOUT_SECRET, 'order');
  const customer = validateCustomer(body);
  const reference = `fml_${order.orderId}`;
  const data = await nexum('/api/public/pix/create', { ...dependencies, env, idempotencyKey: reference, body: {
    amount: AMOUNT, generatedName: customer.generatedName, generatedEmail: customer.email, generatedDocument: customer.cpf, externalReference: reference,
  } });
  verifiedAmount(data);
  if (data.external_reference && data.external_reference !== reference) throw new HttpError(502, 'Não foi possível validar este pedido.');
  const result = paymentResult(data, order.orderId, env);
  if (!result.code && result.status === 'PENDING') throw new HttpError(502, 'O código Pix ainda não está disponível. Tente novamente para recuperar a mesma cobrança.');
  return result;
}
export async function paymentStatus(token, dependencies = {}) {
  const env = dependencies.env || process.env;
  if (!ready(env)) throw new HttpError(503, 'A consulta de pagamentos está temporariamente indisponível.');
  const session = readSession(token, env.CHECKOUT_SECRET, 'payment');
  const data = await nexum(`/api/public/pix/status/${encodeURIComponent(session.txId)}`, { ...dependencies, env });
  verifiedAmount(data, session.txId);
  if (data.external_reference && data.external_reference !== `fml_${session.orderId}`) throw new HttpError(502, 'Não foi possível validar este pedido.');
  return paymentResult(data, session.orderId, env);
}
export async function receipt(token, dependencies = {}) {
  const env = dependencies.env || process.env;
  if (!ready(env)) throw new HttpError(503, 'A confirmação está temporariamente indisponível.');
  const session = readSession(token, env.CHECKOUT_SECRET, 'payment');
  // Only the server can issue paidAt. Avoid a second provider call within 30 seconds.
  const result = session.paidAt && Date.now() - session.paidAt >= 0 && Date.now() - session.paidAt < 30000 ? { status: 'PAID', txId: session.txId } : await paymentStatus(token, dependencies);
  if (result.status !== 'PAID') return { status: result.status };
  const message = `Olá! Paguei R$ 97,00 pelo Advento em Família e gostaria de solicitar meu acesso. Pedido: ${result.txId}`;
  return { status: 'PAID', txId: result.txId, amount: AMOUNT, contactUrl: `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(message)}`, refundUrl: REFUND_URL };
}
