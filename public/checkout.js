const $ = id => document.getElementById(id);
const form = $('checkout-form');
const fields = ['email', 'emailConfirmation', 'name', 'cpf', 'phone', 'postalCode'];
const KEY = 'fml.checkout.v1';
let state = {}, config, busy = false, checking = false, timer, nextCheck = 0, cooldown;
try { state = JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch { /* Storage can be unavailable in private browsing. */ }
if (!state || typeof state !== 'object' || (state.savedAt && Date.now() - state.savedAt > 7 * 86400000)) state = {};
function save() { state.savedAt = Date.now(); try { sessionStorage.setItem(KEY, JSON.stringify(state)); } catch { /* The current tab still works in memory. */ } }
function message(text, error = false, id = 'form-message') { const node = $(id); node.textContent = text; node.classList.toggle('error', error); }
function setBusy(value) { busy = value; $('generate').disabled = value || !config?.available; $('generate').querySelector('span').textContent = value ? 'Gerando Pix…' : state.draft ? 'Tentar novamente' : 'Gerar código QR'; }
function lockFields(value) { fields.forEach(id => { $(id).readOnly = value; }); }
function invalid(id, text) { $(id).setAttribute('aria-invalid', 'true'); $(id).setAttribute('aria-describedby', `${id}-error`); $(`${id}-error`).textContent = text; }
function clearErrors() { fields.forEach(id => { $(id).removeAttribute('aria-invalid'); $(id).removeAttribute('aria-describedby'); $(`${id}-error`).textContent = ''; }); }
function validCpf(value) {
  const cpf = value.replace(/\D/g, '');
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  for (let size = 9; size < 11; size++) {
    const sum = [...cpf.slice(0, size)].reduce((total, n, i) => total + Number(n) * (size + 1 - i), 0);
    if ((sum * 10) % 11 % 10 !== Number(cpf[size])) return false;
  }
  return true;
}
function validate(data) {
  clearErrors();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email.trim())) invalid('email', 'Informe um e-mail válido.');
  if (data.email.trim().toLowerCase() !== data.emailConfirmation.trim().toLowerCase()) invalid('emailConfirmation', 'Os e-mails precisam ser iguais.');
  const name = data.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[-'’]/g, ' ').trim().replace(/\s+/g, ' ');
  if (!/^[A-Za-z]{2,}(?: [A-Za-z]+)+$/.test(name)) invalid('name', 'Informe seu nome e sobrenome.');
  if (!validCpf(data.cpf)) invalid('cpf', 'Confira os números do seu CPF.');
  if (!/^[1-9]{2}9\d{8}$/.test(data.phone.replace(/\D/g, ''))) invalid('phone', 'Informe seu celular com DDD.');
  if (data.postalCode.replace(/\D/g, '').length !== 8) invalid('postalCode', 'Informe um CEP com 8 números.');
  const first = fields.find(id => $(id).getAttribute('aria-invalid') === 'true');
  if (first) { $(first).focus(); message('Confira os campos indicados antes de continuar.', true); }
  return !first;
}
async function api(path, body) {
  let response;
  try { response = await fetch(path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, ...(body ? { body: JSON.stringify(body) } : {}), cache: 'no-store', signal: AbortSignal.timeout(45000) }); }
  catch { throw new Error('Não foi possível conectar. Tente novamente; vamos recuperar a mesma cobrança.'); }
  let data;
  try { data = await response.json(); } catch { throw new Error('O serviço não respondeu corretamente. Tente novamente.'); }
  if (!response.ok) throw Object.assign(new Error(data.error || 'Não foi possível concluir. Tente novamente.'), { status: response.status, field: data.field, retryAfter: data.retryAfter });
  return data;
}
function goToReceipt() {
  clearTimeout(timer); clearInterval(cooldown);
  location.assign('/obrigado');
}
function updatePayment(payment) {
  // A later status response can omit the QR payload or expiry; preserve the original.
  state.payment = { ...state.payment, ...payment, code: payment.code || state.payment?.code || '', expiresAt: payment.expiresAt || state.payment?.expiresAt || null };
  delete state.draft;
  save();
  form.reset();
  if (payment.status === 'PAID') { goToReceipt(); return; }
  showPayment();
}
function schedule(seconds = 30) {
  clearTimeout(timer); clearInterval(cooldown);
  nextCheck = Date.now() + Math.max(30, seconds) * 1000;
  state.nextCheck = nextCheck; save();
  $('check-payment').disabled = true;
  cooldown = setInterval(() => {
    const remaining = Math.max(0, Math.ceil((nextCheck - Date.now()) / 1000));
    $('check-payment').textContent = remaining ? `Verificar pagamento em ${remaining}s` : 'Já paguei, verificar pagamento';
    if (!remaining) { $('check-payment').disabled = false; clearInterval(cooldown); }
  }, 1000);
  timer = setTimeout(() => { if (document.visibilityState === 'visible') checkPayment(); }, Math.max(30, seconds) * 1000);
}
function showPayment() {
  const payment = state.payment;
  form.hidden = true; $('payment-panel').hidden = false;
  const terminal = ['FAILED', 'CANCELLED', 'EXPIRED'].includes(payment.status);
  $('code-container').hidden = !payment.code || terminal;
  $('qr-container').hidden = !payment.code || terminal;
  $('check-payment').hidden = terminal; $('new-payment').hidden = !terminal;
  if (payment.code && !terminal) {
    $('pix-code').value = payment.code;
    try { const qr = window.qrcode(0, 'M'); qr.addData(payment.code); qr.make(); $('qr-image').src = qr.createDataURL(6, 12); }
    catch { $('qr-container').hidden = true; message('Use o código Pix copia e cola para pagar.', false, 'payment-message'); }
  }
  const statuses = { PROCESSING: 'Preparando seu Pix…', PENDING: 'Aguardando pagamento', EXPIRED: 'Este Pix expirou', CANCELLED: 'Este Pix foi cancelado', FAILED: 'Não foi possível concluir este pagamento' };
  $('payment-status').textContent = statuses[payment.status] || 'Aguardando pagamento';
  $('payment-expiry').textContent = payment.expiresAt && !terminal ? `Válido até ${new Date(payment.expiresAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.` : '';
  if (terminal) { clearTimeout(timer); clearInterval(cooldown); message('Você pode gerar uma nova cobrança para tentar novamente.', false, 'payment-message'); }
}
async function checkPayment() {
  if (checking || !state.payment || Date.now() < nextCheck || ['FAILED', 'CANCELLED', 'EXPIRED'].includes(state.payment.status)) return;
  checking = true; $('check-payment').disabled = true;
  message('Consultando pagamento…', false, 'payment-message');
  let delay = 30;
  try {
    const payment = await api('/api/pix/status', { token: state.payment.token });
    updatePayment(payment);
    if (payment.status !== 'PAID') message(['FAILED', 'CANCELLED', 'EXPIRED'].includes(payment.status) ? 'Você pode gerar uma nova cobrança para tentar novamente.' : 'Assim que o pagamento for confirmado, você será redirecionado.', false, 'payment-message');
  } catch (error) {
    delay = error.retryAfter || 30;
    message(error.message, true, 'payment-message');
    if (error.status === 401) { clearTimeout(timer); clearInterval(cooldown); $('check-payment').hidden = true; return; }
  } finally { checking = false; }
  if (!['PAID', 'FAILED', 'CANCELLED', 'EXPIRED'].includes(state.payment.status)) schedule(delay);
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || !config?.available) return;
  const data = state.draft || Object.fromEntries(new FormData(form));
  if (!validate(data)) return;
  data.orderToken = state.orderToken;
  // Retain the exact request while a response is uncertain. Retries reuse provider idempotency.
  state.draft = data; save(); lockFields(true); setBusy(true); message('Preparando sua cobrança Pix…');
  try { const payment = await api('/api/pix/create', data); updatePayment(payment); $('pix-title').focus(); if (!['PAID', 'FAILED', 'CANCELLED', 'EXPIRED'].includes(payment.status)) schedule(); }
  catch (error) {
    if ([400, 401, 403, 415].includes(error.status)) { delete state.draft; save(); lockFields(false); }
    if (error.field && fields.includes(error.field)) { invalid(error.field, error.message); $(error.field).focus(); }
    if (error.status === 401) { delete state.orderToken; try { const fresh = await api('/api/config'); state.orderToken = fresh.orderToken; config = fresh; save(); } catch { config = { available: false }; } }
    message(error.message, true);
  } finally { setBusy(false); }
});
$('copy-code').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(state.payment.code); $('copy-code').textContent = 'Código Pix copiado!'; setTimeout(() => { $('copy-code').textContent = 'Copiar código Pix'; }, 2500); }
  catch { $('pix-code').focus(); $('pix-code').select(); message('Selecione e copie o código acima para pagar no aplicativo do banco.', false, 'payment-message'); }
});
$('check-payment').addEventListener('click', checkPayment);
$('new-payment').addEventListener('click', async () => {
  $('new-payment').disabled = true;
  try { config = await api('/api/config'); state = { orderToken: config.orderToken }; save(); form.reset(); lockFields(false); $('payment-panel').hidden = true; form.hidden = false; message(config.available ? '' : 'O pagamento Pix está temporariamente indisponível.', !config.available); setBusy(false); $('email').focus(); }
  catch (error) { message(error.message, true, 'payment-message'); }
  finally { $('new-payment').disabled = false; }
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.payment && Date.now() >= nextCheck) checkPayment(); });
for (const id of fields) $(id).addEventListener('input', () => { $(id).removeAttribute('aria-invalid'); $(`${id}-error`).textContent = ''; });
$('cpf').addEventListener('input', event => { const digits = event.target.value.replace(/\D/g, '').slice(0, 11); event.target.value = digits.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/(\d{3})\.(\d{3})\.(\d{3})(\d)/, '$1.$2.$3-$4'); });
$('phone').addEventListener('input', event => { const digits = event.target.value.replace(/\D/g, '').slice(0, 11); event.target.value = digits.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d{1,4})$/, '$1-$2'); });
$('postalCode').addEventListener('input', event => { event.target.value = event.target.value.replace(/\D/g, '').slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2'); });
async function initialize() {
  if (state.payment?.token) {
    showPayment();
    if (state.payment.status === 'PAID') { goToReceipt(); return; }
    if (!['FAILED', 'CANCELLED', 'EXPIRED'].includes(state.payment.status)) schedule(Math.max(30, Math.ceil(((state.nextCheck || 0) - Date.now()) / 1000)));
    return;
  }
  if (state.draft) { fields.forEach(id => { $(id).value = state.draft[id] || ''; }); lockFields(true); }
  try { config = await api('/api/config'); state.orderToken ||= config.orderToken; save(); message(config.available ? (state.draft ? 'Sua tentativa anterior foi preservada. Toque em Tentar novamente para recuperar a mesma cobrança.' : '') : 'O pagamento Pix está temporariamente indisponível. Tente novamente mais tarde.', !config.available); }
  catch (error) { message(error.message, true); }
  setBusy(false);
}
initialize();
