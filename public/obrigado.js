const $ = id => document.getElementById(id);
let lastRequest = 0;
async function verify() {
  if (Date.now() - lastRequest < 30000) return;
  lastRequest = Date.now();
  $('retry-receipt').hidden = true;
  let token;
  try { token = JSON.parse(sessionStorage.getItem('fml.checkout.v1') || '{}').payment?.token; } catch { /* Display recovery instructions below. */ }
  if (!token) { $('receipt-status').textContent = 'Não encontramos um pedido nesta aba. Volte ao checkout ou fale com a equipe com seu comprovante.'; $('back-checkout').hidden = false; return; }
  try {
    const response = await fetch('/api/receipt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }), cache: 'no-store', signal: AbortSignal.timeout(35000) });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error || 'Não foi possível confirmar seu pagamento.'), { retryAfter: data.retryAfter });
    if (data.status !== 'PAID') { $('receipt-status').textContent = 'Seu pagamento ainda não está confirmado. Volte ao checkout para acompanhar o Pix.'; $('back-checkout').hidden = false; return; }
    const contact = new URL(data.contactUrl);
    if (contact.origin !== 'https://wa.me') throw new Error('Não foi possível carregar o contato de atendimento.');
    $('access-link').href = contact.href;
    $('receipt-order').textContent = `Pedido: ${data.txId}`;
    $('receipt-loading').hidden = true;
    $('receipt-confirmed').hidden = false;
  } catch (error) {
    $('receipt-status').textContent = error.message || 'A consulta não respondeu. Tente novamente em alguns instantes.';
    const delay = Math.max(30, error.retryAfter || 30);
    lastRequest = Date.now() + (delay - 30) * 1000;
    setTimeout(() => { $('retry-receipt').hidden = false; }, delay * 1000);
  }
}
$('retry-receipt').addEventListener('click', verify);
verify();
