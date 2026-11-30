import { endpoint } from '../../lib/http.js';
import { paymentStatus } from '../../lib/payment.js';
export default endpoint('POST', async req => {
  const payment = await paymentStatus(req.body.token);
  return payment;
});
