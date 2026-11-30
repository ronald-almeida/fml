import { endpoint } from '../lib/http.js';
import { receipt } from '../lib/payment.js';
export default endpoint('POST', req => receipt(req.body.token));
