import { endpoint } from '../lib/http.js';
import { checkoutConfig } from '../lib/payment.js';
export default endpoint('GET', () => checkoutConfig());
