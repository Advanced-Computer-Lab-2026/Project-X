// Payment gateway adapter (Req 91, 93). Paymob SANDBOX, Intention API + Unified Checkout (hosted page).
//
// Interface (what the settlement service depends on, and what tests replace with a fake via setPaymentGateway):
//   isConfigured(): boolean
//   createCheckout({ reference, attemptId, requestId, attempt, amount, items, customer, description })
//        -> { checkoutUrl, gatewaySessionId }
//   getCheckoutResult({ reference, amount, currency }) -> { outcome, transactionId, orderId, failureReason }
//        outcome: 'SUCCESS' | 'FAILED' | 'PENDING' | 'NOT_FOUND' | 'MISMATCH'
//   verifyCallback(params, { source: 'redirect' | 'processed' }) -> { valid, reference, transactionId, orderId, success }
//   cancelCheckout(reference) -> noop (Paymob has nothing to cancel; abandoned intentions simply expire)
//
// Amounts that cross this interface are EGP. Paymob wants piasters (EGP x 100); that conversion happens ONLY here (toCents).
// Card numbers/CVVs are typed on Paymob's hosted page, never on our pages and never in our logs or database.
// Errors raised here are PaymentGatewayError: safe messages only, never gateway response bodies or secrets.
import crypto from 'node:crypto';

export class PaymentGatewayError extends Error {
  constructor(status, code, message, hint) {
    super(message);
    this.name = 'PaymentGatewayError';
    this.status = status;
    this.code = code;
    this.hint = hint;
  }
}

const UNAVAILABLE_HINT = 'Please try again in a few minutes. If it keeps happening, pay with your wallet or defer to the next installment.';
const unconfigured = () => new PaymentGatewayError(503, 'PAYMENT_GATEWAY_UNAVAILABLE',
  'Online card payment is not available right now.', 'Pay with your wallet or defer to the next installment, or try again later.');
const unreachable = () => new PaymentGatewayError(502, 'PAYMENT_GATEWAY_UNREACHABLE',
  'We could not reach the payment provider.', UNAVAILABLE_HINT);

// EGP -> piasters (the ONLY conversion to the gateway's unit).
export const toCents = (egp) => Math.round(Number(egp) * 100);

// Keys of the transaction object, in the exact lexicographic order Paymob concatenates their values.
export const PAYMOB_HMAC_KEYS = Object.freeze([
  'amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id',
  'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment', 'is_voided', 'order', 'owner',
  'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success',
]);

const REQUEST_TIMEOUT_MS = 15000;
const PLACEHOLDER = 'NA';

const stringify = (value) => {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) return stringify(value[0]);
  return typeof value === 'object' ? '' : String(value);
};
const getPath = (object, path) => path.split('.').reduce((current, key) => (current && typeof current === 'object' ? current[key] : undefined), object);

// Concatenated values for the HMAC.
//  - redirect (GET query): flat keys exactly as Paymob appends them ("source_data.pan" is a literal key).
//    The docs list the order id as "order_id" in one place and the sample query string uses "order", so either is accepted.
//  - processed (POST JSON): the same keys read from `obj`; the transaction id is obj.id and the order id is obj.order.id.
export function hmacPayload(params, source) {
  return PAYMOB_HMAC_KEYS.map((key) => {
    if (source === 'processed') {
      const obj = params?.obj || {};
      if (key === 'order') return stringify(getPath(obj, 'order.id') ?? obj.order);
      return stringify(getPath(obj, key));
    }
    if (key === 'order') return stringify(params?.order ?? params?.order_id);
    return stringify(params?.[key]);
  }).join('');
}

export function computeHmac(params, source, secret) {
  return crypto.createHmac('sha512', secret).update(hmacPayload(params, source)).digest('hex');
}

function safeEqualHex(a, b) {
  const left = Buffer.from(String(a || '').toLowerCase(), 'utf8');
  const right = Buffer.from(String(b || '').toLowerCase(), 'utf8');
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

const bool = (value) => value === true || value === 'true';

export function createPaymobGateway({ env = process.env, fetchImpl = (...args) => fetch(...args) } = {}) {
  const config = () => ({
    secretKey: env.PAYMOB_SECRET_KEY,
    publicKey: env.PAYMOB_PUBLIC_KEY,
    apiKey: env.PAYMOB_API_KEY,
    integrationId: env.PAYMOB_INTEGRATION_ID,
    hmacSecret: env.PAYMOB_HMAC_SECRET,
    baseUrl: (env.PAYMOB_BASE_URL || 'https://accept.paymob.com').replace(/\/+$/, ''),
    checkoutUrl: env.PAYMOB_CHECKOUT_URL || 'https://eg.checkout.paymob.com/',
    returnUrl: env.PAYMENT_RETURN_URL,
    notificationUrl: env.PAYMOB_NOTIFICATION_URL || '',
  });

  const isConfigured = () => {
    const c = config();
    return Boolean(c.secretKey && c.publicKey && c.apiKey && c.integrationId && c.hmacSecret && c.returnUrl);
  };

  async function call(path, { method = 'POST', headers = {}, body } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchImpl(`${config().baseUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      let data = null;
      try { data = await response.json(); } catch { data = null; }
      return { status: response.status, ok: response.ok, data };
    } catch (error) {
      // Log the error class only: never the URL, headers or body.
      console.error('Payment gateway request failed:', error?.name || 'Error');
      throw unreachable();
    } finally {
      clearTimeout(timer);
    }
  }

  // Redirect URL with our own params first; Paymob appends its own (id, success, hmac, ...) to the same query string.
  // Final shape: <PAYMENT_RETURN_URL>?settleRequest=<requestId>&attempt=<attemptId>[&id=..&hmac=..]
  function buildRedirectUrl(c, { requestId, attemptId }) {
    const url = new URL(c.returnUrl);
    url.searchParams.set('settleRequest', String(requestId));
    url.searchParams.set('attempt', String(attemptId));
    return url.toString();
  }

  function buildCheckoutUrl(c, clientSecret) {
    const url = new URL(c.checkoutUrl);
    url.searchParams.set('publicKey', c.publicKey);
    url.searchParams.set('clientSecret', clientSecret);
    return url.toString();
  }

  async function createCheckout({ reference, attemptId, requestId, attempt, amount, items = [], customer = {}, description = '' }) {
    if (!isConfigured()) throw unconfigured();
    const c = config();
    const amountCents = toCents(amount);
    let itemPayload = items.map((item) => ({
      name: String(item.name || 'Extra credit hours').slice(0, 50),
      amount: toCents(item.amount),
      description: String(item.description || description || 'Extra credit hours').slice(0, 255),
      quantity: Number(item.quantity) > 0 ? Number(item.quantity) : 1,
    }));
    // Paymob rejects an intention whose items do not add up to the total.
    if (!itemPayload.length || itemPayload.reduce((sum, item) => sum + item.amount * item.quantity, 0) !== amountCents) {
      itemPayload = [{ name: 'Extra credit hours', amount: amountCents, description: String(description || 'Extra credit hours').slice(0, 255), quantity: 1 }];
    }
    const payload = {
      amount: amountCents,
      currency: 'EGP',
      payment_methods: [Number(c.integrationId)],
      items: itemPayload,
      billing_data: {
        first_name: String(customer.firstName || PLACEHOLDER),
        last_name: String(customer.lastName || PLACEHOLDER),
        email: String(customer.email || 'na@example.com'),
        phone_number: String(customer.phone || PLACEHOLDER),
        apartment: PLACEHOLDER, floor: PLACEHOLDER, street: PLACEHOLDER, building: PLACEHOLDER,
        shipping_method: PLACEHOLDER, postal_code: PLACEHOLDER, city: PLACEHOLDER, country: PLACEHOLDER, state: PLACEHOLDER,
      },
      special_reference: reference,
      // No personal data in extras.
      extras: { requestId: String(requestId), attempt },
      redirection_url: buildRedirectUrl(c, { requestId, attemptId }),
      ...(c.notificationUrl ? { notification_url: c.notificationUrl } : {}),
    };
    const result = await call('/v1/intention/', { headers: { Authorization: `Token ${c.secretKey}` }, body: payload });
    if (!result.ok || !result.data?.client_secret) {
      console.error('Payment gateway refused the checkout request with status', result.status);
      if ([401, 403].includes(result.status)) throw unconfigured();
      throw new PaymentGatewayError(502, 'PAYMENT_GATEWAY_ERROR', 'The payment provider could not start the payment.', UNAVAILABLE_HINT);
    }
    return {
      checkoutUrl: buildCheckoutUrl(c, result.data.client_secret),
      gatewaySessionId: String(result.data.intention_order_id ?? result.data.id ?? ''),
    };
  }

  async function authToken() {
    const result = await call('/api/auth/tokens', { body: { api_key: config().apiKey } });
    if (!result.ok || !result.data?.token) {
      console.error('Payment gateway authentication failed with status', result.status);
      throw [401, 403].includes(result.status) || result.status === 400 ? unconfigured() : unreachable();
    }
    return result.data.token;
  }

  // Server-side confirmation. The browser redirect is never trusted on its own.
  async function getCheckoutResult({ reference, amount, currency = 'EGP' }) {
    if (!isConfigured()) throw unconfigured();
    const token = await authToken();
    const result = await call('/api/ecommerce/orders/transaction_inquiry', { body: { auth_token: token, merchant_order_id: reference } });
    if (result.status === 404 || (result.ok && (!result.data || (typeof result.data === 'object' && !Object.keys(result.data).length)))) {
      return { outcome: 'NOT_FOUND' };
    }
    if (!result.ok) {
      console.error('Payment gateway inquiry failed with status', result.status);
      throw unreachable();
    }
    return interpretTransaction(result.data, { amount, currency });
  }

  function verifyCallback(params, { source = 'redirect', hmac } = {}) {
    const c = config();
    if (!c.hmacSecret) throw unconfigured();
    const received = hmac ?? (source === 'processed' ? params?.hmac : params?.hmac);
    const valid = safeEqualHex(computeHmac(params, source, c.hmacSecret), stringify(received));
    const obj = source === 'processed' ? (params?.obj || {}) : (params || {});
    return {
      valid,
      // merchant_order_id is NOT covered by the HMAC. It only says which attempt to reconcile; the decision always
      // comes from the server-side inquiry, so a replayed callback with a swapped reference cannot settle anything.
      reference: stringify(source === 'processed' ? (obj.order?.merchant_order_id ?? obj.merchant_order_id) : obj.merchant_order_id) || null,
      transactionId: stringify(obj.id) || null,
      orderId: stringify(source === 'processed' ? obj.order?.id : (obj.order ?? obj.order_id)) || null,
      success: bool(obj.success),
    };
  }

  return { isConfigured, createCheckout, getCheckoutResult, verifyCallback, cancelCheckout: async () => {} };
}

// Pure: turns a Paymob transaction object into our outcome. Exported for tests.
export function interpretTransaction(txn, { amount, currency = 'EGP' }) {
  // Some responses wrap the transaction (e.g. { transaction: {...} } or { results: [...] }).
  const t = txn?.transaction || (Array.isArray(txn?.results) ? txn.results[0] : txn) || {};
  const transactionId = t.id !== undefined && t.id !== null ? String(t.id) : null;
  const orderId = t.order?.id !== undefined ? String(t.order.id) : (t.order !== undefined && typeof t.order !== 'object' ? String(t.order) : null);
  if (t.pending === true) return { outcome: 'PENDING', transactionId, orderId };
  const clean = t.success === true && t.pending === false && !t.is_voided && !t.is_refunded && !t.error_occured;
  if (clean) {
    const matches = Number(t.amount_cents) === toCents(amount) && String(t.currency || '').toUpperCase() === String(currency).toUpperCase();
    return matches
      ? { outcome: 'SUCCESS', transactionId, orderId }
      : { outcome: 'MISMATCH', transactionId, orderId, failureReason: 'The payment amount did not match this request. Contact the Student Affairs office.' };
  }
  if (t.is_voided) return { outcome: 'FAILED', transactionId, orderId, failureReason: 'The payment was voided.' };
  if (t.is_refunded) return { outcome: 'FAILED', transactionId, orderId, failureReason: 'The payment was refunded.' };
  if (t.success === false && t.pending === false) {
    return { outcome: 'FAILED', transactionId, orderId, failureReason: 'The payment was declined by the card issuer.' };
  }
  return { outcome: 'PENDING', transactionId, orderId };
}

let current = null;
// The gateway used by the settlement service. Created lazily so .env is already loaded.
export function getPaymentGateway() {
  if (!current) current = createPaymobGateway();
  return current;
}
// Tests inject a fake gateway here (setPaymentGateway(null) restores the real one).
export function setPaymentGateway(gateway) {
  current = gateway || null;
}

export default getPaymentGateway;
