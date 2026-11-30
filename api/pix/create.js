import { endpoint } from '../../lib/http.js';
import { createPayment } from '../../lib/payment.js';
export default endpoint('POST', async req => {
  const payment = await createPayment(req.body);
  return payment;
});
