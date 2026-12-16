import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { PassThrough, Readable } from 'node:stream';
import { isIP } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendOrderEmail, sendSupportReceiptEmail, smtpReady } from './mail.js';
import {
  DatabaseUnavailableError,
  getDatabaseCounts,
  hasPersistentDatabase,
  initializeDatabase,
  initializeVercelDatabase,
  readAppState,
  readCollection,
  readSetting,
  withDatabaseRequest,
  writeAppState,
  writeCollection,
  writeSetting,
} from './database.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = join(ROOT, 'public');
const STORE_INFO_PATH = join(ROOT, 'config', 'store-info.json');
const DATA_DIR = join(ROOT, 'data');
const ORDERS_PATH = join(DATA_DIR, 'orders.json');
const SUPPORT_REQUESTS_PATH = join(DATA_DIR, 'support-requests.json');
const SUPPORT_ATTACHMENTS_DIR = join(DATA_DIR, 'support-attachments');
const EMAIL_OUTBOX_PATH = join(DATA_DIR, 'email-outbox.json');
const HOMEPAGE_CONTENT_PATH = join(DATA_DIR, 'homepage-content.json');
const SIZE_GUIDES_SETTING_KEY = 'size_guides';
const HOMEPAGE_MEDIA_DIR = join(DATA_DIR, 'homepage-media');
const SIZE_GUIDE_MEDIA_DIR = join(DATA_DIR, 'size-guide-media');
const DELIVERY_OPTIONS_PATH = join(ROOT, 'config', 'delivery-options.json');
const IS_VERCEL = process.env.VERCEL === '1';
const testStripeBase = process.env.TEST_STRIPE_API_BASE_URL || '';
const API_BASE = process.env.NODE_ENV === 'test'
  ? (/^http:\/\/127\.0\.0\.1:\d{1,5}\/v1$/.test(testStripeBase) ? testStripeBase : 'http://127.0.0.1:1/v1')
  : 'https://api.stripe.com/v1';
const DEPARTMENTS = new Set(['men', 'women', 'kids', 'all']);
const CATEGORIES = new Set(['pants', 'blouses', 'hoodies', 'sweaters', 'accessories']);
const SIZE_SELECTION_CATEGORIES = new Set(['pants', 'blouses', 'hoodies', 'sweaters']);
const STORE_CLOTHING_SIZES = new Set(['S', 'M', 'L', 'XL', '2XL', '3XL']);
// Known Stripe price entered as 1 PLN for a 3XL hoodie. Keep it out of the
// catalog and reject it at checkout until the seller replaces the price in Stripe.
const BLOCKED_STRIPE_PRICE_IDS = new Set(['price_1UluxmR5UEDuXAA6Z3snx464']);
const SIZE_GUIDE_DEPARTMENTS = ['men', 'women', 'kids'];
const SIZE_GUIDE_CATEGORIES = ['pants', 'blouses', 'hoodies'];
// Monaco is outside the EU but is treated as French territory for EU customs rules.
const EU_CUSTOMS_TERRITORY_CODES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT',
  'LV', 'LT', 'LU', 'MT', 'MC', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
]);
const MAX_HOMEPAGE_SLIDES = 8;
const MAX_HOMEPAGE_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_SIZE_GUIDE_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_VERCEL_INLINE_IMAGE_BYTES = 3 * 1024 * 1024;
const ORPHAN_HOMEPAGE_IMAGE_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
const MAX_SUPPORT_ATTACHMENT_BYTES = 3 * 1024 * 1024;
const MAX_SUPPORT_ATTACHMENT_TOTAL_BYTES = 12 * 1024 * 1024;
const MAX_VERCEL_SUPPORT_ATTACHMENT_TOTAL_BYTES = 2.5 * 1024 * 1024;
const MAX_SUPPORT_ATTACHMENTS = 5;
const ORDER_RETENTION_YEARS_AFTER_YEAR_END = 6;
const SUPPORT_RETENTION_YEARS_AFTER_RESOLUTION = 6;
const EMAIL_HISTORY_RETENTION_DAYS = 90;
const RETENTION_INTERVAL_MS = 24 * 60 * 60_000;
// Stripe allows up to 8 digits in the amount for PLN (minor units).
const MAX_CHECKOUT_AMOUNT_MINOR = 99_999_999;
const DEFAULT_HOMEPAGE_CONTENT = {
  intervalMs: 6500,
  slides: [
    {
      id: 'slide-hero',
      eyebrow: 'RUDE GIFT PRINT / SKLEP ONLINE',
      title: 'Pomysł, który zostaje.',
      description: 'Odkrywaj ubrania i dodatki, które sprawdzą się na co dzień i jako prezent.',
      caption: 'OD PIERWSZEGO POMYSŁU DO GOTOWEGO PROJEKTU',
      image: 'https://images.unsplash.com/photo-1753162660733-45bcad593b16?auto=format&fit=crop&w=1600&q=85',
      imageAlt: 'Dwie projektantki w jasnej pracowni odzieżowej',
      buttonText: 'Odkryj sklep',
      buttonHref: '#catalog',
    },
    {
      id: 'slide-gifts',
      eyebrow: 'RUDE GIFT PRINT / POMYSŁY NA PREZENT',
      title: 'Wybierz prezent z charakterem.',
      description: 'Poznaj ubrania i dodatki, które sprawdzą się jako prezent dla bliskiej osoby.',
      caption: 'POMYSŁY, KTÓRE STAJĄ SIĘ PREZENTEM',
      image: 'https://images.unsplash.com/photo-1753162660171-acb3ad758666?auto=format&fit=crop&w=1600&q=85',
      imageAlt: 'Projektantka szyjąca w jasnej pracowni',
      buttonText: 'Poznaj kolekcję',
      buttonHref: '#catalog',
    },
  ],
};
const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function loadDotEnv() {
  const fileValues = new Map();
  for (const fileName of ['.env.local', '.env']) {
    const envPath = join(ROOT, fileName);
    if (!existsSync(envPath)) continue;
    for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!match || fileValues.has(match[1])) continue;
      let value = match[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      fileValues.set(match[1], value);
    }
  }
  const allowLocalLiveStripeKey = process.env.ALLOW_LIVE_STRIPE_KEY_IN_DEVELOPMENT !== undefined
    ? process.env.ALLOW_LIVE_STRIPE_KEY_IN_DEVELOPMENT === 'true'
    : fileValues.get('ALLOW_LIVE_STRIPE_KEY_IN_DEVELOPMENT') === 'true';
  let skippedLocalLiveStripeKey = false;
  for (const [name, value] of fileValues) {
    if (process.env[name] !== undefined) continue;
    if (name === 'STRIPE_SECRET_KEY' && /^(?:sk|rk)_live_/.test(value)
        && process.env.NODE_ENV !== 'production' && !allowLocalLiveStripeKey) {
      skippedLocalLiveStripeKey = true;
      continue;
    }
    process.env[name] = value;
  }
  if (skippedLocalLiveStripeKey) console.warn('Lokalny serwer pomija klucz Stripe live; do testów użyj klucza sk_test_.');
}

loadDotEnv();

if (IS_VERCEL) {
  await initializeVercelDatabase();
} else {
  initializeDatabase({
    dataDir: DATA_DIR,
    legacyPaths: {
      orders: ORDERS_PATH,
      supportRequests: SUPPORT_REQUESTS_PATH,
      emailOutbox: EMAIL_OUTBOX_PATH,
      homepageContent: HOMEPAGE_CONTENT_PATH,
    },
  });
}

const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || '';
const defaultSiteUrl = IS_VERCEL && vercelHost ? `https://${vercelHost}` : `http://localhost:${PORT}`;
const PUBLIC_SITE_URL = (process.env.PUBLIC_SITE_URL || defaultSiteUrl).replace(/\/$/, '');
const storeInfo = JSON.parse(readFileSync(STORE_INFO_PATH, 'utf8'));
const deliveryConfig = JSON.parse(readFileSync(DELIVERY_OPTIONS_PATH, 'utf8'));
const deliverySummaryNames = {
  'dhl-ecommerce': 'DHL eCommerce',
  'dpd-courier': 'DPD kurier',
  'dpd-pickup': 'DPD Pickup',
  'inpost-pickup': 'InPost International',
  'inpost-courier': 'InPost International · kurier',
};
const deliveryCountryCount = Object.keys(deliveryConfig.countries || {}).length;
const deliveryMethodSummaries = (Array.isArray(deliveryConfig.methods) ? deliveryConfig.methods : [])
  .filter((method) => method && method.enabled !== false && Array.isArray(method.countries))
  .map((method) => {
    const count = method.countries.filter((country) => Object.hasOwn(deliveryConfig.countries || {}, country)).length;
    return `${deliverySummaryNames[method.id] || method.carrier || method.label || method.id} (${count})`;
  });
storeInfo.deliveryCountries = `Sklep oferuje wysyłkę do ${deliveryCountryCount} kierunków europejskich. Dostępne metody: ${deliveryMethodSummaries.join(', ')}. Koszyk pokaże wyłącznie metody dostępne dla wybranego kraju.`;
const requestBuckets = new Map();
const adminSessions = new Map();
let inpostAccessTokenCache = { value: '', expiresAt: 0 };
const dpdPickupPointCache = new Map();
let sitemapCache = { expiresAt: 0, xml: '' };
const ADMIN_SESSION_COOKIE = 'rgp_admin_session';
const ADMIN_SESSION_LIFETIME = 8 * 60 * 60 * 1000;
const ORDER_STATUSES = new Set(['new', 'processing', 'packed', 'shipped', 'delivered', 'cancelled']);
const SUPPORT_REQUEST_STATUSES = new Set(['new', 'in_progress', 'resolved']);

class HttpError extends Error {
  constructor(status, message, code = 'request_failed') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function putPrivateBlob(pathname, bytes, contentType) {
  try {
    const { put } = await import('@vercel/blob');
    await put(pathname, bytes, {
      access: 'private',
      addRandomSuffix: false,
      contentType,
      cacheControlMaxAge: 60,
    });
  } catch {
    throw new HttpError(503, 'Trwały magazyn plików Vercel Blob nie jest podłączony lub jest niedostępny.', 'blob_storage_unavailable');
  }
}

async function getPrivateBlob(pathname) {
  try {
    const { get } = await import('@vercel/blob');
    return await get(pathname, { access: 'private' });
  } catch {
    throw new HttpError(503, 'Trwały magazyn plików Vercel Blob jest niedostępny.', 'blob_storage_unavailable');
  }
}

async function deletePrivateBlob(pathname) {
  try {
    const { del } = await import('@vercel/blob');
    await del(pathname, { access: 'private' });
  } catch {
    throw new HttpError(503, 'Trwały magazyn plików Vercel Blob jest niedostępny.', 'blob_storage_unavailable');
  }
}

function isPlaceholder(value) {
  return !value || /DO UZUPEŁNIENIA|UZUPEŁNIJ|WYMAGA UZUPEŁNIENIA|PROJEKT INFORMACJI|NAZWA MARKI|REPLACE_ME/i.test(String(value));
}

function isPaidOrder(order) {
  return ['paid', 'no_payment_required'].includes(order?.paymentStatus);
}

function isStripeKeyConfigured() {
  const key = process.env.STRIPE_SECRET_KEY || '';
  if (process.env.NODE_ENV !== 'production' && /^(?:sk|rk)_live_/.test(key)
      && process.env.ALLOW_LIVE_STRIPE_KEY_IN_DEVELOPMENT !== 'true') return false;
  return /^(?:sk|rk)_(?:test|live)_[A-Za-z0-9]+$/.test(key) && !key.includes('REPLACE_ME');
}

function parseCommaSeparated(name) {
  return (process.env[name] || '').split(',').map((value) => value.trim()).filter(Boolean);
}

function inpostApiBaseUrl() {
  const testBase = process.env.TEST_INPOST_API_BASE_URL || '';
  if (process.env.NODE_ENV === 'test' && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(testBase)) return testBase;
  return process.env.INPOST_API_ENV === 'stage'
    ? 'https://stage-api.inpost-group.com'
    : 'https://api.inpost-group.com';
}

function dpdPickupApiBaseUrl() {
  const testBase = process.env.TEST_DPD_PICKUP_API_BASE_URL || '';
  if (process.env.NODE_ENV === 'test' && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(testBase)) return testBase;
  return 'https://mypudo.dpd.com.pl';
}

function inpostPointVerificationReady() {
  const scope = (process.env.INPOST_API_SCOPE || 'openid api:points:read').split(/\s+/);
  const environment = process.env.INPOST_API_ENV || 'production';
  const credentials = [process.env.INPOST_GEOWIDGET_TOKEN, process.env.INPOST_API_CLIENT_ID, process.env.INPOST_API_CLIENT_SECRET];
  return Boolean(
    ['production', 'stage'].includes(environment) &&
    credentials.every((value) => typeof value === 'string' && value.trim() && !/REPLACE_ME|CHANGE_ME/i.test(value)) &&
    scope.includes('api:points:read'),
  );
}

function dpdPickupVerificationReady() {
  const key = process.env.DPD_PICKUP_API_KEY || '';
  return Boolean(key.trim() && !/REPLACE_ME|CHANGE_ME/i.test(key));
}

const DPD_PICKUP_COUNTRY_CODES = {
  AT: 'AUT', BE: 'BEL', BG: 'BGR', HR: 'HRV', CZ: 'CZE', DK: 'DNK', EE: 'EST', FI: 'FIN',
  FR: 'FRA', DE: 'DEU', GR: 'GRC', HU: 'HUN', IE: 'IRL', IT: 'ITA', LV: 'LVA', LT: 'LTU',
  LU: 'LUX', NL: 'NLD', PL: 'POL', PT: 'PRT', RO: 'ROU', SK: 'SVK', SI: 'SVN', ES: 'ESP', SE: 'SWE',
};
const DPD_PICKUP_COUNTRIES_BY_ALPHA3 = Object.fromEntries(
  Object.entries(DPD_PICKUP_COUNTRY_CODES).map(([alpha2, alpha3]) => [alpha3, alpha2]),
);

function validDpdPickupItem(point, expectedCountry) {
  const services = typeof point?.servicePudo === 'string'
    ? point.servicePudo.split(';').map((code) => code.trim())
    : Array.isArray(point?.servicePudo) ? point.servicePudo.map(String) : [];
  return Boolean(
    point && point.active === true &&
    typeof point.pudoId === 'string' && /^[A-Za-z0-9._-]{2,80}$/.test(point.pudoId) &&
    DPD_PICKUP_COUNTRIES_BY_ALPHA3[String(point.country || '').toUpperCase()] === expectedCountry &&
    services.includes('100'),
  );
}

function cleanCarrierText(value, maxLength) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function normalizeDpdPickupItem(point) {
  return {
    id: String(point.pudoId),
    name: cleanCarrierText(point.name || point.partner || point.pudoTypeInfo || point.pudoId, 120),
    address: [point.address1, point.address2, point.address3]
      .filter((value) => typeof value === 'string' && value.trim())
      .map((value) => cleanCarrierText(value, 100))
      .join(', ').slice(0, 180),
    city: cleanCarrierText(point.city, 100),
    postalCode: cleanCarrierText(point.zipCode || point.zipcode, 20),
    country: DPD_PICKUP_COUNTRIES_BY_ALPHA3[String(point.country || '').toUpperCase()] || '',
    partner: cleanCarrierText(point.partner, 80),
    openingHours: Array.isArray(point.openingHoursItems)
      ? point.openingHoursItems.slice(0, 14).map((item) => ({
        day: Number.isInteger(Number(item.dayId)) ? Number(item.dayId) : null,
        from: typeof item.startTm === 'string' ? item.startTm.slice(0, 8) : '',
        to: typeof item.endTm === 'string' ? item.endTm.slice(0, 8) : '',
      })).filter((item) => item.day !== null)
      : [],
  };
}

async function requestDpdPickupApi(path, params) {
  if (!dpdPickupVerificationReady()) {
    throw new HttpError(503, 'Punkty DPD Pickup nie są skonfigurowane.', 'dpd_pickup_not_ready');
  }
  const url = new URL(`/api/v2/pudo/list/${path}`, dpdPickupApiBaseUrl());
  for (const [key, value] of Object.entries(params || {})) url.searchParams.set(key, String(value));
  url.searchParams.set('key', process.env.DPD_PICKUP_API_KEY);
  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new HttpError(503, 'Nie można połączyć się z usługą punktów DPD Pickup.', 'dpd_pickup_api_unavailable');
  }
  if (!response.ok) {
    throw new HttpError(503, 'Usługa punktów DPD Pickup nie potwierdziła żądania.', 'dpd_pickup_api_failed');
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new HttpError(503, 'Usługa DPD Pickup zwróciła nieprawidłową odpowiedź.', 'dpd_pickup_api_invalid_response');
  }
  if (Array.isArray(payload.errors) && payload.errors.length) {
    throw new HttpError(503, 'Usługa DPD Pickup nie mogła przetworzyć żądania.', 'dpd_pickup_api_failed');
  }
  return payload;
}

async function searchDpdPickupPoints(country, postalCodeValue, cityValue) {
  const method = deliveryConfig.methods.find((candidate) => candidate.id === 'dpd-pickup');
  if (!method || method.enabled === false) {
    throw new HttpError(503, 'DPD Pickup jest tymczasowo wyłączony.', 'dpd_pickup_disabled');
  }
  if (!dpdPickupVerificationReady()) {
    throw new HttpError(503, 'Punkty DPD Pickup nie są jeszcze skonfigurowane.', 'dpd_pickup_not_ready');
  }
  const countryCode = typeof country === 'string' ? country.toUpperCase() : '';
  const countryAlpha3 = DPD_PICKUP_COUNTRY_CODES[countryCode];
  if (!countryAlpha3 || !method?.countries?.includes(countryCode)) {
    throw new HttpError(400, 'DPD Pickup nie jest dostępny dla wybranego kraju.', 'dpd_pickup_country_unavailable');
  }
  const postalCode = typeof postalCodeValue === 'string' ? postalCodeValue.trim().replace(/[\s-]/g, '') : '';
  const city = typeof cityValue === 'string' ? cityValue.trim().replace(/\s+/g, ' ') : '';
  if (!/^[A-Za-z0-9]{3,10}$/.test(postalCode) || !city || city.length > 70 || /[\u0000-\u001f\u007f]/.test(city)) {
    throw new HttpError(400, 'Wpisz poprawny kod pocztowy i miasto punktu odbioru.', 'invalid_dpd_point_search');
  }
  const cacheKey = `${countryCode}:${postalCode.toUpperCase()}:${city.toLocaleLowerCase()}`;
  const cached = dpdPickupPointCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.points;

  const payload = await requestDpdPickupApi('byaddress', {
    requestID: randomBytes(10).toString('hex'),
    countryCode: countryAlpha3,
    zipCode: postalCode,
    city,
    servicePudo_display: 1,
    maxPudoNumber: 25,
  });
  const points = (Array.isArray(payload.pudoItems) ? payload.pudoItems : [])
    .filter((point) => validDpdPickupItem(point, countryCode))
    .map(normalizeDpdPickupItem)
    .filter((point) => point.address && point.city && point.postalCode);
  if (dpdPickupPointCache.size >= 500) dpdPickupPointCache.delete(dpdPickupPointCache.keys().next().value);
  dpdPickupPointCache.set(cacheKey, { points, expiresAt: Date.now() + 6 * 60 * 60 * 1_000 });
  return points;
}

async function verifyDpdPickupPoint(candidate, expectedCountry) {
  if (!dpdPickupVerificationReady()) {
    throw new HttpError(503, 'Weryfikacja punktów DPD Pickup nie jest skonfigurowana.', 'dpd_pickup_not_ready');
  }
  const payload = await requestDpdPickupApi('byshortcut', { pudoId: candidate.id });
  const point = (Array.isArray(payload.pudoItems) ? payload.pudoItems : [])
    .find((item) => String(item.pudoId || '').toUpperCase() === candidate.id.toUpperCase());
  if (!point || !validDpdPickupItem(point, expectedCountry)) {
    throw new HttpError(400, 'Wybrany punkt DPD Pickup nie jest aktywny lub nie pasuje do kraju dostawy.', 'invalid_pickup_point');
  }
  const verified = normalizeDpdPickupItem(point);
  if (!verified.address || !verified.city || !verified.postalCode) {
    throw new HttpError(503, 'DPD nie zwróciło pełnego adresu wybranego punktu.', 'dpd_pickup_api_invalid_response');
  }
  return { provider: 'dpd', ...verified };
}

async function inpostAccessToken() {
  if (inpostAccessTokenCache.value && inpostAccessTokenCache.expiresAt > Date.now() + 30_000) {
    return inpostAccessTokenCache.value;
  }
  const clientId = process.env.INPOST_API_CLIENT_ID || '';
  const clientSecret = process.env.INPOST_API_CLIENT_SECRET || '';
  const scope = (process.env.INPOST_API_SCOPE || 'openid api:points:read').trim();
  if (!clientId || !clientSecret || !scope.split(/\s+/).includes('api:points:read')) {
    throw new HttpError(503, 'Weryfikacja punktu InPost nie jest skonfigurowana.', 'inpost_api_not_ready');
  }

  let response;
  try {
    const form = new URLSearchParams({
      grant_type: 'client_credentials',
      scope,
      client_id: clientId,
      client_secret: clientSecret,
    });
    response = await fetch(`${inpostApiBaseUrl()}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: form,
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new HttpError(503, 'Nie można połączyć się z usługą weryfikacji punktów InPost.', 'inpost_api_unavailable');
  }
  if (!response.ok) {
    throw new HttpError(503, 'Usługa weryfikacji punktów InPost odrzuciła połączenie.', 'inpost_api_auth_failed');
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new HttpError(503, 'Usługa weryfikacji punktów InPost zwróciła nieprawidłową odpowiedź.', 'inpost_api_invalid_response');
  }
  if (typeof payload.access_token !== 'string' || !payload.access_token || !Number.isFinite(Number(payload.expires_in))) {
    throw new HttpError(503, 'Usługa weryfikacji punktów InPost nie zwróciła tokenu dostępu.', 'inpost_api_invalid_token');
  }
  const lifetime = Math.max(5, Number(payload.expires_in) - 30);
  inpostAccessTokenCache = { value: payload.access_token, expiresAt: Date.now() + lifetime * 1_000 };
  return inpostAccessTokenCache.value;
}

async function verifyInpostPickupPoint(candidate, expectedCountry) {
  if (!inpostPointVerificationReady()) {
    throw new HttpError(503, 'Weryfikacja punktu InPost nie jest skonfigurowana.', 'inpost_api_not_ready');
  }
  const pointName = candidate.id.toUpperCase().startsWith(`${expectedCountry}_`)
    ? candidate.id.slice(expectedCountry.length + 1)
    : candidate.id;
  if (!/^[A-Za-z0-9.-]{2,80}$/.test(pointName)) {
    throw new HttpError(400, 'Wybrany punkt InPost ma nieprawidłowy identyfikator.', 'invalid_pickup_point');
  }

  const token = await inpostAccessToken();
  let response;
  try {
    response = await fetch(`${inpostApiBaseUrl()}/location/v1/points/${encodeURIComponent(`${expectedCountry}_${pointName}`)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Accept-Language': 'pl-PL' },
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new HttpError(503, 'Nie można potwierdzić punktu InPost. Spróbuj ponownie.', 'inpost_point_verification_failed');
  }
  if (response.status === 404) {
    throw new HttpError(400, 'Wybrany punkt InPost nie istnieje lub nie jest dostępny.', 'invalid_pickup_point');
  }
  if (!response.ok) {
    throw new HttpError(503, 'Nie można potwierdzić dostępności punktu InPost. Spróbuj ponownie.', 'inpost_point_verification_failed');
  }
  let point;
  try {
    point = await response.json();
  } catch {
    throw new HttpError(503, 'Usługa InPost zwróciła nieprawidłowe dane punktu.', 'inpost_api_invalid_response');
  }

  const canonicalId = typeof point.id === 'string' ? point.id : '';
  const country = String(point.country || point.address?.country || '').toUpperCase();
  const capabilities = Array.isArray(point.capabilities) ? point.capabilities : [];
  const address = [point.address?.street, point.address?.buildingNumber].filter((part) => typeof part === 'string' && part.trim()).join(' ');
  const city = typeof point.address?.city === 'string' ? point.address.city.trim() : '';
  const postalCode = typeof point.address?.postalCode === 'string' ? point.address.postalCode.trim() : '';
  const name = typeof point.displayName === 'string' ? point.displayName.trim() : '';
  if (
    canonicalId.toUpperCase() !== `${expectedCountry}_${pointName}`.toUpperCase() || country !== expectedCountry ||
    !capabilities.includes('PARCEL_COLLECT') || !['APM', 'PUDO'].includes(point.type) ||
    !address || !city || !postalCode || !name
  ) {
    throw new HttpError(400, 'Wybrany punkt InPost nie obsługuje odbioru przesyłek albo nie pasuje do kraju dostawy.', 'invalid_pickup_point');
  }
  return {
    provider: 'inpost',
    id: canonicalId,
    name: name.slice(0, 120),
    address: address.slice(0, 180),
    city: city.slice(0, 100),
    postalCode: postalCode.slice(0, 20),
    country,
  };
}

function deliveryOptionsForCountry(country) {
  const countryCode = typeof country === 'string' ? country.toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(countryCode) || !deliveryConfig.countries?.[countryCode]) return [];
  return (Array.isArray(deliveryConfig.methods) ? deliveryConfig.methods : [])
    .filter((method) => method.enabled !== false && Array.isArray(method.countries) && method.countries.includes(countryCode))
    .map((method) => ({
      id: method.id,
      carrier: method.carrier,
      label: method.label,
      kind: method.kind,
      estimatedDelivery: typeof method.estimatedDeliveryByCountry?.[countryCode] === 'string'
        ? method.estimatedDeliveryByCountry[countryCode].slice(0, 120)
        : typeof method.estimatedDelivery === 'string' ? method.estimatedDelivery.slice(0, 120) : '',
      country: countryCode,
      countryName: deliveryConfig.countries[countryCode],
      amount: Number.isInteger(method.flatFeeByCountry?.[countryCode])
        ? method.flatFeeByCountry[countryCode]
        : method.flatFeeByCountry?.default,
      currency: deliveryConfig.currency || 'pln',
      pointSelectionReady: method.kind !== 'pickup' || (
        method.id === 'inpost-pickup' ? inpostPointVerificationReady() && Boolean(process.env.INPOST_GEOWIDGET_TOKEN) :
          method.id === 'dpd-pickup' ? dpdPickupVerificationReady() : false
      ),
    }))
    .filter((option) => Number.isInteger(option.amount) && option.amount >= 0);
}

function deliveryConfigIsValid() {
  return Boolean(
    deliveryConfig.currency === 'pln' &&
    deliveryConfig.countries && Object.keys(deliveryConfig.countries).length > 0 &&
    Array.isArray(deliveryConfig.methods) && deliveryConfig.methods.length > 0 &&
    deliveryConfig.methods.every((method) =>
      typeof method.id === 'string' && /^[a-z0-9-]{2,50}$/.test(method.id) &&
      ['courier', 'pickup'].includes(method.kind) &&
      Array.isArray(method.countries) && method.countries.length > 0 &&
      method.countries.every((country) => /^[A-Z]{2}$/.test(country) && (method.enabled === false || Boolean(deliveryConfig.countries[country]))) &&
      method.flatFeeByCountry && Object.values(method.flatFeeByCountry).every((amount) => Number.isInteger(amount) && amount >= 0),
    ),
  );
}

function normalizePickupPoint(value, expectedCountry, expectedProvider) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'Wybierz punkt odbioru.', 'pickup_point_required');
  }
  const provider = typeof value.provider === 'string' ? value.provider : '';
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  const address = typeof value.address === 'string' ? value.address.trim() : '';
  const city = typeof value.city === 'string' ? value.city.trim() : '';
  const postalCode = typeof value.postalCode === 'string' ? value.postalCode.trim() : '';
  const country = typeof value.country === 'string' ? value.country.toUpperCase() : '';
  if (
    provider !== expectedProvider || !/^[A-Za-z0-9._-]{2,80}$/.test(id) ||
    !name || name.length > 120 || !address || address.length > 180 ||
    !city || city.length > 100 || !postalCode || postalCode.length > 20 || country !== expectedCountry ||
    [name, address, city, postalCode].some((field) => /[\u0000-\u001f\u007f]/.test(field))
  ) {
    throw new HttpError(400, 'Dane punktu odbioru są niepełne albo nie pasują do kraju dostawy.', 'invalid_pickup_point');
  }
  return { provider, id, name, address, city, postalCode, country };
}

function productSlugPath(product) {
  const rawName = typeof product?.name === 'string' ? product.name : 'produkt';
  const slug = rawName.toLocaleLowerCase('pl-PL')
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'produkt';
  return `/produkt/${slug}-${product.id}`;
}

function legalInfoReady() {
  const requiredFields = [
    'brandName', 'companyName', 'legalForm', 'registeredAddress', 'nip', 'regon', 'krs', 'registrationCourt', 'shareCapital', 'corporateGroupDisclosure',
    'email', 'phone', 'deliveryCountries', 'deliveryMethods', 'deliveryCosts', 'deliveryTimes',
    'returns', 'complaints', 'terms', 'privacy', 'cookies', 'dataController', 'analyticsAndCookies', 'externalServices', 'lastUpdated',
    'customsAndImportFees',
  ];
  const requiredInformationComplete = requiredFields.every((field) => !isPlaceholder(storeInfo[field]));
  return requiredInformationComplete && process.env.LEGAL_INFO_APPROVED === 'true';
}

function checkoutReadiness() {
  const databaseReady = hasPersistentDatabase();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || '';
  const checkoutExplicitlyEnabled = process.env.CHECKOUT_ENABLED === 'true';
  const validDeliveryConfig = deliveryConfigIsValid();
  const deliveryRatesConfirmed = deliveryConfig.flatRatesConfirmed === true;
  const inpostPickupReady = inpostPointVerificationReady();
  const dpdPickupReady = dpdPickupVerificationReady();
  const pickupSelectionReady = inpostPickupReady && dpdPickupReady;
  const webhookReady = /^whsec_[A-Za-z0-9]+$/.test(webhookSecret) && !webhookSecret.includes('REPLACE_ME');
  const storeLegalInfoReady = legalInfoReady();
  const validContactEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(storeInfo.email || '');
  const taxConfigurationReady = process.env.TAX_CONFIGURATION_CONFIRMED === 'true';
  const hasExternalCustomsDestinations = Object.keys(deliveryConfig.countries).some((country) => !EU_CUSTOMS_TERRITORY_CODES.has(country));
  const customsExportReady = !hasExternalCustomsDestinations || process.env.CUSTOMS_EXPORT_CONFIRMED === 'true';
  const dataHandlingReady = process.env.DATA_HANDLING_CONFIRMED === 'true';
  const adminSecurityReady = adminIsConfigured() && Boolean(adminTotpSecretBytes());
  const backupConfigurationReady = process.env.BACKUP_CONFIGURATION_CONFIRMED === 'true';
  let siteUrlIsSecure = false;
  let siteUrl = null;
  try {
    siteUrl = new URL(PUBLIC_SITE_URL);
    siteUrlIsSecure = siteUrl.protocol === 'https:' || ['localhost', '127.0.0.1', '::1'].includes(siteUrl.hostname);
  } catch {
    siteUrlIsSecure = false;
  }
  const catalogReady = isStripeKeyConfigured();
  const productionHttpsReady = Boolean(
    siteUrl?.protocol === 'https:' && !['localhost', '127.0.0.1', '::1'].includes(siteUrl.hostname),
  );
  const stripeUsesLiveKey = /^(?:sk|rk)_live_[A-Za-z0-9]+$/.test(process.env.STRIPE_SECRET_KEY || '');
  const livePaymentsSiteReady = !stripeUsesLiveKey || Boolean(
    siteUrl?.protocol === 'https:' && !['localhost', '127.0.0.1', '::1'].includes(siteUrl.hostname),
  );
  // Courier delivery can be used without pickup-point APIs. Each pickup method is
  // validated separately at selection and again when creating the Stripe session.
  const deliveryReady = validDeliveryConfig && deliveryRatesConfirmed;
  const transactionalEmailReady = smtpReady(storeInfo);
  // Keep the backup state observable for operations, but do not make a backup
  // confirmation flag a checkout dependency. Persistent storage, signed
  // webhooks, contact, legal and payment configuration remain required.
  const checkoutReady = databaseReady && checkoutExplicitlyEnabled && catalogReady && webhookReady && deliveryReady && siteUrlIsSecure && livePaymentsSiteReady && storeLegalInfoReady && validContactEmail && transactionalEmailReady && taxConfigurationReady && customsExportReady && dataHandlingReady && adminSecurityReady;
  return {
    databaseReady,
    catalogReady,
    webhookReady,
    transactionalEmailReady,
    deliveryReady,
    deliveryRatesConfigured: validDeliveryConfig && deliveryRatesConfirmed,
    pickupSelectionReady,
    inpostPickupReady,
    dpdPickupReady,
    secureSiteReady: siteUrlIsSecure,
    productionHttpsReady,
    livePaymentsSiteReady,
    taxConfigurationReady,
    customsExportReady,
    dataHandlingReady,
    adminSecurityReady,
    backupConfigurationReady,
    legalInfoReady: storeLegalInfoReady && validContactEmail,
    checkoutEnabled: checkoutExplicitlyEnabled,
    checkoutReady,
  };
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' https://geowidget.inpost-group.com; style-src 'self' https://geowidget.inpost-group.com 'unsafe-inline'; img-src 'self' https: data: blob:; connect-src 'self' https://geowidget.inpost-group.com; font-src 'self' https://geowidget.inpost-group.com data:; frame-src https://geowidget.inpost-group.com https://geowidget-app.inpost-group.com; base-uri 'self'; form-action 'self' https://checkout.stripe.com; frame-ancestors 'none'; object-src 'none'",
  );
  if (PUBLIC_SITE_URL.startsWith('https://')) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function xmlEscape(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  })[character]);
}

async function serveSitemap(res) {
  if (sitemapCache.expiresAt <= Date.now()) {
    const locations = new Set([new URL('/', PUBLIC_SITE_URL).href, new URL('/sklep', PUBLIC_SITE_URL).href]);
    if (checkoutReadiness().legalInfoReady) locations.add(new URL('/informacje', PUBLIC_SITE_URL).href);
    if (checkoutReadiness().catalogReady) {
      try {
        let cursor = '';
        for (let pageIndex = 0; pageIndex < 50; pageIndex += 1) {
          const productsUrl = new URL('/api/products', PUBLIC_SITE_URL);
          productsUrl.searchParams.set('limit', '48');
          if (cursor) productsUrl.searchParams.set('cursor', cursor);
          const page = await listProducts(productsUrl);
          page.products.forEach((product) => {
            const location = new URL(productSlugPath(product), PUBLIC_SITE_URL);
            locations.add(location.href);
          });
          if (!page.hasMore || !page.nextCursor) break;
          cursor = page.nextCursor;
        }
      } catch (error) {
        console.error('Product sitemap generation failed:', error?.message || 'catalog unavailable');
      }
    }
    const entries = [...locations].map((location) => `<url><loc>${xmlEscape(location)}</loc></url>`).join('');
    sitemapCache = {
      expiresAt: Date.now() + 30 * 60_000,
      xml: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</urlset>`,
    };
  }
  res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  res.end(sitemapCache.xml);
}

function sendError(res, error) {
  if (error instanceof HttpError) {
    sendJson(res, error.status, { error: error.code, message: error.message });
    return;
  }
  console.error('Request failed:', error?.message || 'unknown error');
  sendJson(res, 500, { error: 'internal_error', message: 'Wystąpił błąd serwera. Spróbuj ponownie później.' });
}

function getStripeKey() {
  if (!isStripeKeyConfigured()) {
    throw new HttpError(503, 'Oferta jest chwilowo niedostępna.', 'products_not_configured');
  }
  return process.env.STRIPE_SECRET_KEY;
}

async function stripeRequest(endpoint, options = {}) {
  const key = getStripeKey();
  const headers = {
    Authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}`,
    ...(options.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
  };
  const response = await fetch(`${API_BASE}${endpoint}`, {
    method: options.method || 'GET',
    headers,
    body: options.form,
    signal: AbortSignal.timeout(12000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('Stripe request failed:', response.status, payload?.error?.type || 'unknown_error');
    throw new HttpError(502, 'Nie udało się pobrać danych ze Stripe.', 'stripe_request_failed');
  }
  return payload;
}

function getClientAddress(req) {
  const normalizeAddress = (value) => String(value || '').replace(/^::ffff:/, '').toLowerCase();
  const remoteAddress = normalizeAddress(req.socket?.remoteAddress);
  if (!remoteAddress) return 'unknown';

  const trustedProxyAddresses = new Set([
    '127.0.0.1',
    '::1',
    ...parseCommaSeparated('TRUSTED_PROXY_IPS').map(normalizeAddress),
  ]);
  if (!trustedProxyAddresses.has(remoteAddress)) return remoteAddress;

  const forwardedHeader = req.headers['x-forwarded-for'];
  const forwardedValue = Array.isArray(forwardedHeader) ? forwardedHeader[0] : forwardedHeader;
  const forwardedAddress = normalizeAddress(String(forwardedValue || '').split(',')[0].trim());
  return isIP(forwardedAddress) ? forwardedAddress : remoteAddress;
}

function enforceRateLimit(req, { maxRequests, windowMs }) {
  const now = Date.now();
  const key = `${getClientAddress(req)}:${req.url?.split('?')[0] || '/'}`;
  const bucket = requestBuckets.get(key) || { count: 0, resetAt: now + windowMs };
  if (now > bucket.resetAt) {
    bucket.count = 0;
    bucket.resetAt = now + windowMs;
  }
  bucket.count += 1;
  requestBuckets.set(key, bucket);
  if (bucket.count > maxRequests) {
    throw new HttpError(429, 'Zbyt wiele prób. Odczekaj chwilę i spróbuj ponownie.', 'rate_limited');
  }
  if (requestBuckets.size > 2000) {
    for (const [bucketKey, value] of requestBuckets) {
      if (now > value.resetAt) requestBuckets.delete(bucketKey);
    }
  }
}

function assertSameOrigin(req) {
  const expectedOrigin = new URL(PUBLIC_SITE_URL).origin;
  const origin = req.headers.origin;
  const fetchSite = req.headers['sec-fetch-site'];
  if ((origin && origin !== expectedOrigin) || fetchSite === 'cross-site') {
    throw new HttpError(403, 'Żądanie odrzucone.', 'origin_rejected');
  }
}

async function readJson(req, maxBytes = 16 * 1024) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new HttpError(415, 'Oczekiwano danych JSON.', 'unsupported_media_type');
  }
  const declaredLength = Number(req.headers['content-length'] || 0);
  if (declaredLength > maxBytes) throw new HttpError(413, 'Żądanie jest zbyt duże.', 'payload_too_large');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, 'Żądanie jest zbyt duże.', 'payload_too_large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Nieprawidłowy format danych.', 'invalid_json');
  }
}

function adminTotpSecretBytes() {
  const encoded = (process.env.ADMIN_TOTP_SECRET || '').trim().toUpperCase();
  if (!/^(?:[A-Z2-7]{8}){4,8}$/.test(encoded)) return null;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const decoded = [];
  let accumulator = 0;
  let bits = 0;
  for (const character of encoded) {
    accumulator = (accumulator << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      decoded.push((accumulator >> bits) & 0xff);
      accumulator &= (1 << bits) - 1;
    }
  }
  if (bits !== 0 || decoded.length < 20) return null;
  return Buffer.from(decoded);
}

function adminMfaIsRequired() {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.ADMIN_TOTP_SECRET);
}

function verifyAdminTotp(value, secret = adminTotpSecretBytes()) {
  if (!secret || typeof value !== 'string' || !/^\d{6}$/.test(value)) return false;
  const supplied = Buffer.from(value, 'ascii');
  const counter = Math.floor(Date.now() / 30_000);
  let matches = false;
  for (const offset of [-1, 0, 1]) {
    const counterBuffer = Buffer.alloc(8);
    counterBuffer.writeBigUInt64BE(BigInt(counter + offset));
    const digest = createHmac('sha1', secret).update(counterBuffer).digest();
    const truncationOffset = digest[digest.length - 1] & 0x0f;
    const binary = ((digest[truncationOffset] & 0x7f) << 24) |
      ((digest[truncationOffset + 1] & 0xff) << 16) |
      ((digest[truncationOffset + 2] & 0xff) << 8) |
      (digest[truncationOffset + 3] & 0xff);
    const expected = Buffer.from(String(binary % 1_000_000).padStart(6, '0'), 'ascii');
    matches = timingSafeEqual(supplied, expected) || matches;
  }
  return matches;
}

function adminIsConfigured() {
  const username = process.env.ADMIN_USERNAME || '';
  const password = process.env.ADMIN_PASSWORD || '';
  const credentialsReady = username.length >= 3 && password.length >= 10 && !/CHANGE_ME|REPLACE_ME/i.test(password);
  const sessionSecret = process.env.ADMIN_SESSION_SECRET || '';
  const sessionSecretReady = !IS_VERCEL || (sessionSecret.length >= 32 && !/CHANGE_ME|REPLACE_ME/i.test(sessionSecret));
  return credentialsReady && sessionSecretReady && (!adminMfaIsRequired() || Boolean(adminTotpSecretBytes()));
}

function constantTimeTextEqual(actual, expected) {
  const actualDigest = createHash('sha256').update(String(actual)).digest();
  const expectedDigest = createHash('sha256').update(String(expected)).digest();
  return timingSafeEqual(actualDigest, expectedDigest);
}

function readCookie(req, name) {
  const cookies = (req.headers.cookie || '').split(';');
  for (const entry of cookies) {
    const separator = entry.indexOf('=');
    if (separator < 0 || entry.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(entry.slice(separator + 1).trim());
    } catch {
      return '';
    }
  }
  return '';
}

function getAdminSession(req) {
  const token = readCookie(req, ADMIN_SESSION_COOKIE);
  if (IS_VERCEL) {
    const match = token.match(/^s_([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/);
    if (!match) return null;
    const expected = createHmac('sha256', process.env.ADMIN_SESSION_SECRET || '').update(match[1]).digest('base64url');
    const suppliedSignature = Buffer.from(match[2]);
    const expectedSignature = Buffer.from(expected);
    if (suppliedSignature.length !== expectedSignature.length || !timingSafeEqual(suppliedSignature, expectedSignature)) return null;
    let payload;
    try { payload = Buffer.from(match[1], 'base64url').toString('utf8').split('.'); } catch { return null; }
    const expiresAt = Number(payload[0]);
    const issuedAt = Number(payload[1]);
    const revokedBefore = Number(readAppState('admin_sessions_revoked_before') || 0);
    return Number.isSafeInteger(expiresAt) && expiresAt > Date.now() &&
      Number.isSafeInteger(issuedAt) && issuedAt > revokedBefore ? token : null;
  }
  if (!/^[A-Za-z0-9_-]{40,50}$/.test(token)) return null;
  const expiresAt = adminSessions.get(token);
  if (!expiresAt || expiresAt <= Date.now()) {
    adminSessions.delete(token);
    return null;
  }
  return token;
}

function requireAdmin(req) {
  if (!adminIsConfigured()) {
    throw new HttpError(503, 'Panel nie jest skonfigurowany.', 'admin_not_configured');
  }
  if (!getAdminSession(req)) {
    throw new HttpError(401, 'Zaloguj się, aby zobaczyć zamówienia.', 'admin_auth_required');
  }
}

function adminTransportIsSecure(req) {
  try {
    const siteUrl = new URL(PUBLIC_SITE_URL);
    const normalizedAddress = (value) => String(value || '').replace(/^::ffff:/, '').toLowerCase();
    const normalizedHostname = (value) => String(value || '').replace(/^\[|\]$/g, '').toLowerCase();
    const remoteAddress = normalizedAddress(req.socket?.remoteAddress);
    const localHosts = new Set(['localhost', '127.0.0.1', '::1']);
    const requestHost = normalizedHostname(new URL(`http://${req.headers.host || ''}`).hostname);
    const publicHost = normalizedHostname(siteUrl.hostname);
    if (requestHost !== publicHost) return false;
    if (req.socket?.encrypted) return true;

    if (siteUrl.protocol === 'https:') {
      const trustedProxyAddresses = new Set([
        '127.0.0.1',
        '::1',
        ...parseCommaSeparated('TRUSTED_PROXY_IPS').map(normalizedAddress),
      ]);
      const forwardedProtocol = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
      return trustedProxyAddresses.has(remoteAddress) && forwardedProtocol === 'https';
    }

    return siteUrl.protocol === 'http:' && localHosts.has(publicHost) &&
      localHosts.has(requestHost) && localHosts.has(remoteAddress);
  } catch {
    return false;
  }
}

function setAdminCookie(res, token, maxAge) {
  const secure = new URL(PUBLIC_SITE_URL).protocol === 'https:' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`);
}

function readOrders() {
  return readCollection('orders');
}

function writeOrders(orders) {
  writeCollection('orders', orders);
}

function readEmailOutbox() {
  return readCollection('email_outbox');
}

function writeEmailOutbox(messages) {
  writeCollection('email_outbox', messages);
}

function updateEmailOutboxMessage(messageId, update) {
  const messages = readEmailOutbox();
  const message = messages.find((item) => item.id === messageId);
  if (!message) return false;
  update(message);
  writeEmailOutbox(messages);
  return true;
}

function queueOrderEmail(order, kind, key) {
  const messages = readEmailOutbox();
  if (messages.some((message) => message.key === key)) return false;
  messages.unshift({
    id: `em_${randomBytes(12).toString('hex')}`,
    key,
    orderId: order.id,
    kind,
    fulfillmentStatus: order.fulfillmentStatus || 'new',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    sentAt: null,
    lastError: '',
  });
  writeEmailOutbox(messages);
  return true;
}

function queueSupportRequestEmail(supportRequest) {
  if (!supportRequest.email) return false;
  const key = `support_received:${supportRequest.id}`;
  const messages = readEmailOutbox();
  if (messages.some((message) => message.key === key)) return false;
  messages.unshift({
    id: `em_${randomBytes(12).toString('hex')}`,
    key,
    supportRequestId: supportRequest.id,
    kind: 'support_received',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    sentAt: null,
    lastError: '',
  });
  writeEmailOutbox(messages);
  return true;
}

let emailQueueBusy = false;

async function processEmailOutbox() {
  if (emailQueueBusy || !smtpReady(storeInfo)) return;
  emailQueueBusy = true;
  try {
    const messages = readEmailOutbox();
    const now = Date.now();
    const message = messages.find((item) => ['pending', 'retry'].includes(item.status) && Date.parse(item.nextAttemptAt || '') <= now);
    if (!message) return;
    const supportRequest = message.supportRequestId
      ? readSupportRequests().find((item) => item.id === message.supportRequestId)
      : null;
    const order = message.orderId
      ? readOrders().find((item) => item.id === message.orderId)
      : null;
    if (!supportRequest && !order) {
      updateEmailOutboxMessage(message.id, (current) => {
        current.status = 'failed';
        current.lastError = message.supportRequestId
          ? 'Nie znaleziono zgłoszenia do wysyłki.'
          : 'Nie znaleziono zamówienia do wysyłki.';
        current.updatedAt = new Date().toISOString();
      });
      return;
    }
    try {
      if (supportRequest) {
        await sendSupportReceiptEmail(supportRequest, storeInfo, PUBLIC_SITE_URL);
      } else {
        await sendOrderEmail({ ...order, fulfillmentStatus: message.fulfillmentStatus || order.fulfillmentStatus }, message.kind, storeInfo, PUBLIC_SITE_URL);
      }
      updateEmailOutboxMessage(message.id, (current) => {
        current.status = 'sent';
        current.sentAt = new Date().toISOString();
        current.updatedAt = current.sentAt;
        current.lastError = '';
      });
    } catch (error) {
      updateEmailOutboxMessage(message.id, (current) => {
        current.attempts = (Number.isInteger(current.attempts) ? current.attempts : 0) + 1;
        current.status = 'retry';
        current.lastError = String(error?.message || 'Błąd wysyłki e-maila').slice(0, 180);
        const retryDelay = Math.min(6 * 60 * 60_000, 60_000 * (2 ** Math.min(current.attempts - 1, 8)));
        current.nextAttemptAt = new Date(Date.now() + retryDelay).toISOString();
        current.updatedAt = new Date().toISOString();
      });
    }
  } finally {
    emailQueueBusy = false;
  }
}

function readSupportRequests() {
  return readCollection('support_requests');
}

function writeSupportRequests(requests) {
  writeCollection('support_requests', requests);
}

function isSizeGuideImageUrl(value) {
  return typeof value === 'string' && /^\/size-guide-media\/[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(value);
}

function readSizeGuides() {
  const saved = readSetting(SIZE_GUIDES_SETTING_KEY) || {};
  const guides = {};
  for (const department of SIZE_GUIDE_DEPARTMENTS) {
    for (const category of SIZE_GUIDE_CATEGORIES) {
      const key = `${department}.${category}`;
      const guide = saved[key] || {};
      guides[key] = {
        department,
        category,
        image: isSizeGuideImageUrl(guide.image) ? guide.image : '',
        updatedAt: typeof guide.updatedAt === 'string' ? guide.updatedAt : '',
      };
    }
  }
  return guides;
}

function sizeGuideFor(department, category) {
  if (!SIZE_GUIDE_DEPARTMENTS.includes(department) || !SIZE_GUIDE_CATEGORIES.includes(category)) return null;
  const guide = readSizeGuides()[`${department}.${category}`];
  return guide?.image ? guide : null;
}

function normalizeSizeGuide(body) {
  const department = typeof body?.department === 'string' ? body.department : '';
  const category = typeof body?.category === 'string' ? body.category : '';
  const image = typeof body?.image === 'string' ? body.image : '';
  if (!SIZE_GUIDE_DEPARTMENTS.includes(department) || !SIZE_GUIDE_CATEGORIES.includes(category)) {
    throw new HttpError(400, 'Wybierz prawidłowy dział i kategorię tabeli rozmiarów.', 'invalid_size_guide_group');
  }
  if (image && !isSizeGuideImageUrl(image)) {
    throw new HttpError(400, 'Wybierz grafikę wgraną przez panel administratora.', 'invalid_size_guide_image');
  }
  return { department, category, image, updatedAt: new Date().toISOString() };
}

function pruneOrphanedSizeGuideImages(guides) {
  if (!existsSync(SIZE_GUIDE_MEDIA_DIR)) return;
  const referenced = new Set(Object.values(guides).map((guide) => guide.image).filter(isSizeGuideImageUrl));
  try {
    for (const filename of readdirSync(SIZE_GUIDE_MEDIA_DIR)) {
      if (!/^[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(filename)) continue;
      const imagePath = join(SIZE_GUIDE_MEDIA_DIR, filename);
      if (!referenced.has(`/size-guide-media/${filename}`) && lstatSync(imagePath).mtimeMs < Date.now() - ORPHAN_HOMEPAGE_IMAGE_MAX_AGE_MS) {
        unlinkSync(imagePath);
      }
    }
  } catch (error) {
    console.error('Unused size guide images could not be pruned:', error?.message || 'filesystem error');
  }
}

async function uploadAdminSizeGuideImage(req, res) {
  enforceRateLimit(req, { maxRequests: 20, windowMs: 60_000 });
  requireAdmin(req);
  assertSameOrigin(req);
  const body = await readJson(req, IS_VERCEL ? 4.3 * 1024 * 1024 : 6 * 1024 * 1024);
  const match = typeof body?.imageData === 'string'
    ? body.imageData.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/)
    : null;
  if (!match) throw new HttpError(400, 'Wybierz zdjęcie JPG, PNG lub WebP.', 'invalid_image');
  const bytes = Buffer.from(match[2], 'base64');
  const maxBytes = IS_VERCEL ? MAX_VERCEL_INLINE_IMAGE_BYTES : MAX_SIZE_GUIDE_IMAGE_BYTES;
  if (!bytes.length || bytes.length > maxBytes || bytes.toString('base64').replace(/=+$/, '') !== match[2].replace(/=+$/, '')) {
    throw new HttpError(413, IS_VERCEL
      ? 'Grafika jest za duża albo ma nieprawidłowy format. Maksymalny rozmiar to 3 MB.'
      : 'Grafika jest za duża albo ma nieprawidłowy format. Maksymalny rozmiar to 4 MB.', 'invalid_image');
  }
  const detectedType = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ? 'png'
    : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      ? 'jpeg'
      : bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
        ? 'webp'
        : '';
  if (!detectedType || detectedType !== match[1]) {
    throw new HttpError(400, 'Plik nie jest poprawnym zdjęciem JPG, PNG lub WebP.', 'invalid_image');
  }
  const extension = detectedType === 'jpeg' ? 'jpg' : detectedType;
  const filename = `${randomBytes(16).toString('hex')}.${extension}`;
  if (IS_VERCEL) {
    await putPrivateBlob(`size-guide-media/${filename}`, bytes, `image/${detectedType === 'jpeg' ? 'jpeg' : detectedType}`);
  } else {
    mkdirSync(SIZE_GUIDE_MEDIA_DIR, { recursive: true, mode: 0o700 });
    chmodSync(SIZE_GUIDE_MEDIA_DIR, 0o700);
    writeFileSync(join(SIZE_GUIDE_MEDIA_DIR, filename), bytes, { flag: 'wx', mode: 0o600 });
  }
  sendJson(res, 201, { image: `/size-guide-media/${filename}` });
}

async function saveAdminSizeGuide(req, res) {
  enforceRateLimit(req, { maxRequests: 30, windowMs: 60_000 });
  requireAdmin(req);
  assertSameOrigin(req);
  const guide = normalizeSizeGuide(await readJson(req, 16 * 1024));
  const guides = readSetting(SIZE_GUIDES_SETTING_KEY) || {};
  guides[`${guide.department}.${guide.category}`] = guide;
  writeSetting(SIZE_GUIDES_SETTING_KEY, guides);
  pruneOrphanedSizeGuideImages(readSizeGuides());
  sendJson(res, 200, { guide });
}

function safeHomepageImageUrl(value) {
  if (typeof value !== 'string') return false;
  if (/^\/media\/[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(value)) return true;
  try {
    const image = new URL(value);
    return image.protocol === 'https:' && !image.username && !image.password;
  } catch {
    return false;
  }
}

function safeHomepageLink(value) {
  if (typeof value !== 'string' || value.length > 250 || /[\\\u0000-\u001f]/.test(value)) return false;
  if (/^#[a-zA-Z][\w-]*$/.test(value)) return true;
  return value.startsWith('/') && !value.startsWith('//');
}

function normalizeHomepageContent(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'Nieprawidłowe ustawienia strony głównej.', 'invalid_homepage_content');
  }
  if (!Array.isArray(input.slides) || input.slides.length < 1 || input.slides.length > MAX_HOMEPAGE_SLIDES) {
    throw new HttpError(400, `Dodaj od 1 do ${MAX_HOMEPAGE_SLIDES} slajdów.`, 'invalid_homepage_slides');
  }
  const slides = input.slides.map((slide, index) => {
    if (!slide || typeof slide !== 'object' || Array.isArray(slide)) {
      throw new HttpError(400, `Slajd ${index + 1} ma nieprawidłowy format.`, 'invalid_homepage_slide');
    }
    const text = (value, maxLength) => typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
    const title = text(slide.title, 120);
    const image = text(slide.image, 2048);
    const buttonText = text(slide.buttonText, 48);
    const buttonHref = text(slide.buttonHref, 250);
    if (!title || !image || !safeHomepageImageUrl(image)) {
      throw new HttpError(400, `Slajd ${index + 1} wymaga tytułu i bezpiecznego adresu zdjęcia.`, 'invalid_homepage_slide');
    }
    if (buttonText && !safeHomepageLink(buttonHref)) {
      throw new HttpError(400, `Przycisk na slajdzie ${index + 1} wymaga poprawnego linku w sklepie.`, 'invalid_homepage_link');
    }
    return {
      id: /^[A-Za-z0-9_-]{1,40}$/.test(slide.id || '') ? slide.id : `slide-${randomBytes(6).toString('hex')}`,
      eyebrow: text(slide.eyebrow, 70),
      title,
      description: text(slide.description, 420),
      caption: text(slide.caption, 100),
      image,
      imageAlt: text(slide.imageAlt, 180) || title,
      buttonText,
      buttonHref: buttonText ? buttonHref : '',
    };
  });
  const requestedInterval = Number(input.intervalMs);
  const intervalMs = Number.isFinite(requestedInterval)
    ? Math.min(15000, Math.max(3000, Math.round(requestedInterval)))
    : DEFAULT_HOMEPAGE_CONTENT.intervalMs;
  return { intervalMs, slides };
}

function readHomepageContent() {
  const stored = readSetting('homepage_content');
  if (!stored) return DEFAULT_HOMEPAGE_CONTENT;
  try { return normalizeHomepageContent(stored); } catch { return DEFAULT_HOMEPAGE_CONTENT; }
}

function writeHomepageContent(content) {
  writeSetting('homepage_content', content);
}

function pruneOrphanedHomepageImages(content) {
  if (!Array.isArray(content?.slides) || !existsSync(HOMEPAGE_MEDIA_DIR)) return;
  const referencedImages = new Set(content.slides.map((slide) => {
    const match = typeof slide?.image === 'string' ? slide.image.match(/^\/media\/([a-f0-9]{32}\.(?:jpg|png|webp))$/) : null;
    return match?.[1] || '';
  }).filter(Boolean));
  const olderThan = Date.now() - ORPHAN_HOMEPAGE_IMAGE_MAX_AGE_MS;
  let filenames;
  try {
    filenames = readdirSync(HOMEPAGE_MEDIA_DIR);
  } catch (error) {
    console.error('Unused homepage images could not be scanned:', error?.message || 'filesystem error');
    return;
  }
  for (const filename of filenames) {
    if (!/^[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(filename) || referencedImages.has(filename)) continue;
    const path = join(HOMEPAGE_MEDIA_DIR, filename);
    try {
      const metadata = lstatSync(path);
      if (metadata.isFile() && metadata.mtimeMs < olderThan) unlinkSync(path);
    } catch (error) {
      console.error('Unused homepage image could not be pruned:', error?.message || 'filesystem error');
    }
  }
}

async function saveAdminHomepageContent(req, res) {
  enforceRateLimit(req, { maxRequests: 30, windowMs: 60_000 });
  requireAdmin(req);
  assertSameOrigin(req);
  const content = normalizeHomepageContent(await readJson(req, 32 * 1024));
  writeHomepageContent(content);
  pruneOrphanedHomepageImages(content);
  sendJson(res, 200, { homepage: content });
}

async function uploadAdminHomepageImage(req, res) {
  enforceRateLimit(req, { maxRequests: 20, windowMs: 60_000 });
  requireAdmin(req);
  assertSameOrigin(req);
  const body = await readJson(req, IS_VERCEL ? 4.3 * 1024 * 1024 : 6 * 1024 * 1024);
  const match = typeof body?.imageData === 'string'
    ? body.imageData.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/)
    : null;
  if (!match) throw new HttpError(400, 'Wybierz zdjęcie JPG, PNG lub WebP.', 'invalid_image');

  const bytes = Buffer.from(match[2], 'base64');
  const maxBytes = IS_VERCEL ? MAX_VERCEL_INLINE_IMAGE_BYTES : MAX_HOMEPAGE_IMAGE_BYTES;
  if (!bytes.length || bytes.length > maxBytes || bytes.toString('base64').replace(/=+$/, '') !== match[2].replace(/=+$/, '')) {
    throw new HttpError(413, IS_VERCEL
      ? 'Zdjęcie jest za duże lub ma nieprawidłowy format. Maksymalny rozmiar to 3 MB.'
      : 'Zdjęcie jest za duże lub ma nieprawidłowy format. Maksymalny rozmiar to 4 MB.', 'invalid_image');
  }
  const detectedType = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ? 'png'
    : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      ? 'jpeg'
      : bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
        ? 'webp'
        : '';
  if (!detectedType || detectedType !== match[1]) {
    throw new HttpError(400, 'Plik nie jest poprawnym zdjęciem JPG, PNG lub WebP.', 'invalid_image');
  }

  const extension = detectedType === 'jpeg' ? 'jpg' : detectedType;
  const filename = `${randomBytes(16).toString('hex')}.${extension}`;
  if (IS_VERCEL) {
    await putPrivateBlob(`media/${filename}`, bytes, `image/${detectedType === 'jpeg' ? 'jpeg' : detectedType}`);
  } else {
    mkdirSync(HOMEPAGE_MEDIA_DIR, { recursive: true, mode: 0o700 });
    chmodSync(HOMEPAGE_MEDIA_DIR, 0o700);
    writeFileSync(join(HOMEPAGE_MEDIA_DIR, filename), bytes, { flag: 'wx', mode: 0o600 });
  }
  sendJson(res, 201, { image: `/media/${filename}` });
}

function upsertOrder(order) {
  const orders = readOrders();
  const index = orders.findIndex((existing) => existing.id === order.id);
  if (index === -1) orders.unshift(order);
  else orders[index] = { ...orders[index], ...order };
  writeOrders(orders);
  return index === -1 ? order : orders[index];
}

function productIsInCatalog(product) {
  const department = product?.metadata?.department;
  const category = product?.metadata?.category;
  const departmentIsValid = category === 'accessories'
    ? department === 'all'
    : DEPARTMENTS.has(department) && department !== 'all';
  return Boolean(
    product?.active &&
    departmentIsValid &&
    CATEGORIES.has(category),
  );
}

function safeStripeImages(images) {
  if (!Array.isArray(images)) return [];
  return images.flatMap((value) => {
    if (typeof value !== 'string') return [];
    try {
      const image = new URL(value);
      return image.protocol === 'https:' ? [image.href] : [];
    } catch {
      return [];
    }
  }).slice(0, 8);
}

function mapStripeProduct(product) {
  const price = product.default_price && typeof product.default_price === 'object'
    ? product.default_price
    : null;
  const images = safeStripeImages(product.images);
  const priceActive = Boolean(price && isStorePrice(price));
  return {
    id: product.id,
    name: product.metadata?.display_name || product.name,
    description: product.description || '',
    images,
    imageUrl: images[0] || null,
    department: product.metadata?.department,
    category: product.metadata?.category,
    details: ['material', 'fit', 'care', 'size_guide', 'origin'].reduce((details, key) => {
      const value = product.metadata?.[key];
      if (typeof value === 'string' && value.trim()) details[key] = value.trim().slice(0, 500);
      return details;
    }, {}),
    priceId: priceActive ? price.id : null,
    amount: priceActive ? price.unit_amount : null,
    currency: priceActive ? price.currency : null,
    priceActive,
  };
}

async function listProducts(url) {
  const department = url.searchParams.get('department') || '';
  const category = url.searchParams.get('category') || '';
  const searchTerm = (url.searchParams.get('q') || '').trim();
  if (department && !DEPARTMENTS.has(department)) throw new HttpError(400, 'Nieprawidłowy dział.', 'invalid_department');
  if (category && !CATEGORIES.has(category)) throw new HttpError(400, 'Nieprawidłowa kategoria.', 'invalid_category');
  if (searchTerm.length > 80 || /[\u0000-\u001f\u007f]/.test(searchTerm)) {
    throw new HttpError(400, 'Wyszukiwana fraza jest za długa lub nieprawidłowa.', 'invalid_search');
  }
  const normalizedSearch = searchTerm.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pl-PL');
  const requestedLimit = Number.parseInt(url.searchParams.get('limit') || '24', 10);
  const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(requestedLimit, 48)) : 24;
  let stripeCursor = url.searchParams.get('cursor') || '';
  if (stripeCursor && !/^prod_[A-Za-z0-9]+$/.test(stripeCursor)) {
    throw new HttpError(400, 'Nieprawidłowy wskaźnik katalogu.', 'invalid_cursor');
  }
  const products = [];
  let hasMore = false;
  let pagesScanned = 0;
  const maxPages = 5;

  while (products.length < limit && pagesScanned < maxPages) {
    const params = new URLSearchParams({ active: 'true', limit: '100' });
    params.append('expand[]', 'data.default_price');
    if (stripeCursor) params.set('starting_after', stripeCursor);
    const page = await stripeRequest(`/products?${params.toString()}`);
    pagesScanned += 1;
    const data = Array.isArray(page.data) ? page.data : [];
    let reachedLimit = false;

    for (let index = 0; index < data.length; index += 1) {
      const product = data[index];
      stripeCursor = product.id;
      if (
        productIsInCatalog(product) &&
        (!department || department === 'all' || product.metadata.department === department) &&
        (!category || product.metadata.category === category) &&
        (!normalizedSearch || `${product.metadata?.display_name || ''} ${product.name || ''} ${product.description || ''}`
          .normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pl-PL').includes(normalizedSearch))
      ) {
        const mappedProduct = mapStripeProduct(product);
        if (mappedProduct.priceActive) products.push(mappedProduct);
      }
      if (products.length >= limit) {
        hasMore = Boolean(page.has_more || index < data.length - 1);
        reachedLimit = true;
        break;
      }
    }

    if (reachedLimit) break;
    if (!page.has_more || data.length === 0) {
      stripeCursor = '';
      hasMore = false;
      break;
    }
    hasMore = true;
  }

  return { products, nextCursor: hasMore ? stripeCursor || null : null, hasMore };
}

function createSupportRequest(body) {
  const type = typeof body?.type === 'string' ? body.type : '';
  let firstName = typeof body?.firstName === 'string' ? body.firstName.trim() : '';
  let lastName = typeof body?.lastName === 'string' ? body.lastName.trim() : '';
  const legacyName = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!firstName && !lastName && legacyName) {
    const nameParts = legacyName.split(/\s+/);
    firstName = nameParts.shift() || '';
    lastName = nameParts.join(' ');
  }
  const name = `${firstName} ${lastName}`.trim();
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
  const orderNumber = typeof body?.orderNumber === 'string' ? body.orderNumber.trim() : '';
  const productDetails = typeof body?.productDetails === 'string' ? body.productDetails.trim() : '';
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!['return', 'complaint'].includes(type)) {
    throw new HttpError(400, 'Wybierz zwrot albo reklamację.', 'invalid_support_type');
  }
  if (!firstName || !lastName || firstName.length > 60 || lastName.length > 60 || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new HttpError(400, 'Podaj prawidłowe imię i nazwisko.', 'invalid_support_name');
  }
  if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)) {
    throw new HttpError(400, 'Podaj prawidłowy adres e-mail.', 'invalid_support_email');
  }
  const phoneDigits = phone.replace(/\D/g, '').length;
  if (phone.length > 40 || /[\u0000-\u001f\u007f]/.test(phone) || (phone && (!/^[+0-9().\s-]+$/.test(phone) || phoneDigits < 7 || phoneDigits > 15))) {
    throw new HttpError(400, 'Sprawdź numer telefonu.', 'invalid_support_phone');
  }
  if (!email && !phone) {
    throw new HttpError(400, 'Podaj adres e-mail albo numer telefonu do kontaktu.', 'support_contact_required');
  }
  if (!orderNumber || orderNumber.length > 100 || /[\u0000-\u001f\u007f]/.test(orderNumber)) {
    throw new HttpError(400, 'Podaj numer zamówienia.', 'invalid_order_reference');
  }
  if (productDetails.length < 3 || productDetails.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(productDetails)) {
    throw new HttpError(400, 'Podaj nazwę produktu, wariant i liczbę sztuk.', 'invalid_support_product_details');
  }
  if (message.length < 10 || message.length > 5000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(message)) {
    throw new HttpError(400, 'Opisz sprawę w 10–5000 znakach.', 'invalid_support_message');
  }
  if (body?.privacyAcknowledged !== true) {
    throw new HttpError(400, 'Potwierdź zapoznanie się z informacją o przetwarzaniu danych.', 'privacy_acknowledgement_required');
  }
  const incomingAttachments = body?.attachments === undefined ? [] : body.attachments;
  if (!Array.isArray(incomingAttachments) || incomingAttachments.length > MAX_SUPPORT_ATTACHMENTS) {
    throw new HttpError(400, `Możesz dodać maksymalnie ${MAX_SUPPORT_ATTACHMENTS} zdjęć.`, 'invalid_support_attachments');
  }
  const attachmentFiles = [];
  let totalBytes = 0;
  for (const attachment of incomingAttachments) {
    if (!attachment || typeof attachment !== 'object' || Array.isArray(attachment)) {
      throw new HttpError(400, 'Jedno ze zdjęć ma nieprawidłowy format.', 'invalid_support_attachment');
    }
    const contentType = typeof attachment.contentType === 'string' ? attachment.contentType.toLowerCase() : '';
    const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' })[contentType];
    const base64 = typeof attachment.data === 'string' ? attachment.data : '';
    const name = typeof attachment.name === 'string' ? attachment.name.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 160) : '';
    if (!extension || !name || base64.length < 4 || base64.length > Math.ceil(MAX_SUPPORT_ATTACHMENT_BYTES * 4 / 3) + 8 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) {
      throw new HttpError(400, 'Zdjęcie musi być plikiem JPG, PNG albo WebP.', 'invalid_support_attachment');
    }
    const bytes = Buffer.from(base64, 'base64');
    if (!bytes.length || bytes.length > MAX_SUPPORT_ATTACHMENT_BYTES) {
      throw new HttpError(400, 'Każde zdjęcie może mieć maksymalnie 3 MB.', 'support_attachment_too_large');
    }
    const isJpeg = contentType === 'image/jpeg' && bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isPng = contentType === 'image/png' && bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isWebp = contentType === 'image/webp' && bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!(isJpeg || isPng || isWebp)) {
      throw new HttpError(400, 'Format pliku nie zgadza się z zawartością zdjęcia.', 'support_attachment_type_mismatch');
    }
    totalBytes += bytes.length;
    const totalLimit = IS_VERCEL ? MAX_VERCEL_SUPPORT_ATTACHMENT_TOTAL_BYTES : MAX_SUPPORT_ATTACHMENT_TOTAL_BYTES;
    if (totalBytes > totalLimit) {
      throw new HttpError(400, IS_VERCEL
        ? 'Łączny rozmiar zdjęć nie może przekraczać 2,5 MB.'
        : 'Łączny rozmiar zdjęć nie może przekraczać 12 MB.', 'support_attachments_too_large');
    }
    const id = `att_${randomBytes(8).toString('hex')}`;
    attachmentFiles.push({ id, name, contentType, size: bytes.length, filename: `${id}.${extension}`, bytes });
  }
  const request = {
    id: `zg_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`,
    type,
    status: 'new',
    firstName,
    lastName,
    name,
    email,
    phone,
    orderNumber,
    productDetails,
    message,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    attachments: attachmentFiles.map(({ id, name, contentType, size, filename }) => ({ id, name, contentType, size, filename })),
  };
  return { request, attachmentFiles };
}

async function submitSupportRequest(req, res) {
  enforceRateLimit(req, { maxRequests: 5, windowMs: 15 * 60_000 });
  assertSameOrigin(req);
  if (!checkoutReadiness().legalInfoReady) {
    throw new HttpError(
      503,
      'Formularz zwrotów i reklamacji będzie dostępny po zatwierdzeniu informacji o sklepie i prywatności.',
      'support_form_not_configured',
    );
  }
  const body = await readJson(req, IS_VERCEL ? 4 * 1024 * 1024 : 18 * 1024 * 1024);
  if (typeof body?.website === 'string' && body.website.trim()) {
    sendJson(res, 202, { accepted: true });
    return;
  }
  const { request: supportRequest, attachmentFiles } = createSupportRequest(body);
  const attachmentDirectory = join(SUPPORT_ATTACHMENTS_DIR, supportRequest.id);
  let confirmationEmailQueued = false;
  const uploadedAttachments = [];
  if (!IS_VERCEL) {
    mkdirSync(attachmentDirectory, { recursive: true, mode: 0o700 });
    chmodSync(SUPPORT_ATTACHMENTS_DIR, 0o700);
    chmodSync(attachmentDirectory, 0o700);
  }
  try {
    for (const attachment of attachmentFiles) {
      if (IS_VERCEL) {
        const pathname = `support/${supportRequest.id}/${attachment.filename}`;
        await putPrivateBlob(pathname, attachment.bytes, attachment.contentType);
        uploadedAttachments.push(pathname);
      } else {
        const path = join(attachmentDirectory, attachment.filename);
        writeFileSync(path, attachment.bytes, { flag: 'wx', mode: 0o600 });
        chmodSync(path, 0o600);
      }
    }
  } catch (error) {
    for (const attachment of attachmentFiles) {
      const path = join(attachmentDirectory, attachment.filename);
      if (!IS_VERCEL && existsSync(path)) unlinkSync(path);
    }
    await Promise.all(uploadedAttachments.map((pathname) => deletePrivateBlob(pathname).catch(() => {})));
    throw error;
  }
  try {
    writeSupportRequests([supportRequest, ...readSupportRequests()]);
    confirmationEmailQueued = queueSupportRequestEmail(supportRequest);
  } catch (error) {
    try {
      writeSupportRequests(readSupportRequests().filter((item) => item.id !== supportRequest.id));
    } catch {}
    for (const attachment of attachmentFiles) {
      const path = join(attachmentDirectory, attachment.filename);
      if (!IS_VERCEL && existsSync(path)) unlinkSync(path);
    }
    if (!IS_VERCEL) try { rmdirSync(attachmentDirectory); } catch {}
    await Promise.all(uploadedAttachments.map((pathname) => deletePrivateBlob(pathname).catch(() => {})));
    throw error;
  }
  sendJson(res, 201, { accepted: true, requestId: supportRequest.id, confirmationEmailQueued });
}

async function serveSupportAttachment(req, res, requestId, attachmentId) {
  enforceRateLimit(req, { maxRequests: 60, windowMs: 60_000 });
  requireAdmin(req);
  if (!/^zg_[a-z0-9]+_[a-f0-9]{10}$/.test(requestId) || !/^att_[a-f0-9]{16}$/.test(attachmentId)) {
    throw new HttpError(404, 'Nie znaleziono zdjęcia.', 'not_found');
  }
  const request = readSupportRequests().find((item) => item.id === requestId);
  const attachment = request?.attachments?.find((item) => item.id === attachmentId);
  if (!attachment || !['image/jpeg', 'image/png', 'image/webp'].includes(attachment.contentType) || !/^att_[a-f0-9]{16}\.(?:jpg|png|webp)$/.test(attachment.filename || '')) {
    throw new HttpError(404, 'Nie znaleziono zdjęcia.', 'not_found');
  }
  const safeName = attachment.name.replace(/[\r\n"\\]/g, '_').slice(0, 120) || 'zdjecie';
  const headers = {
    'Content-Type': attachment.contentType,
    'Content-Length': String(attachment.size),
    'Content-Disposition': `inline; filename="photo"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  if (req.method === 'HEAD') {
    res.writeHead(200, headers);
    res.end();
    return;
  }
  if (IS_VERCEL) {
    const blob = await getPrivateBlob(`support/${requestId}/${attachment.filename}`);
    if (!blob || blob.statusCode !== 200 || !blob.stream) throw new HttpError(404, 'Nie znaleziono zdjęcia.', 'not_found');
    res.writeHead(200, headers);
    Readable.fromWeb(blob.stream).pipe(res);
    return;
  }
  const filePath = join(SUPPORT_ATTACHMENTS_DIR, requestId, attachment.filename);
  if (!existsSync(filePath)) throw new HttpError(404, 'Nie znaleziono zdjęcia.', 'not_found');
  res.writeHead(200, headers);
  createReadStream(filePath).pipe(res);
}

function listAdminSupportRequests(req, url, res) {
  enforceRateLimit(req, { maxRequests: 120, windowMs: 60_000 });
  requireAdmin(req);
  const requestedStatus = url.searchParams.get('status') || '';
  if (requestedStatus && !SUPPORT_REQUEST_STATUSES.has(requestedStatus)) {
    throw new HttpError(400, 'Nieprawidłowy status zgłoszenia.', 'invalid_support_status');
  }
  const emailBySupportRequest = new Map();
  readEmailOutbox().forEach((message) => {
    if (!message.supportRequestId) return;
    if (!emailBySupportRequest.has(message.supportRequestId)) emailBySupportRequest.set(message.supportRequestId, []);
    emailBySupportRequest.get(message.supportRequestId).push({ kind: message.kind, status: message.status, sentAt: message.sentAt || null, lastError: message.lastError || '' });
  });
  const requests = readSupportRequests()
    .filter((item) => !requestedStatus || item.status === requestedStatus)
    .sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt))
    .slice(0, 500);
  sendJson(res, 200, {
    requests: requests.map((item) => ({ ...item, emailNotifications: emailBySupportRequest.get(item.id) || [] })),
    limited: requests.length === 500,
  });
}

async function updateSupportRequest(req, requestId, res) {
  enforceRateLimit(req, { maxRequests: 90, windowMs: 60_000 });
  requireAdmin(req);
  assertSameOrigin(req);
  if (!/^zg_[a-z0-9]+_[a-f0-9]{10}$/.test(requestId)) {
    throw new HttpError(400, 'Nieprawidłowy numer zgłoszenia.', 'invalid_support_request_id');
  }
  const body = await readJson(req, 4 * 1024);
  const status = typeof body?.status === 'string' ? body.status : '';
  if (!SUPPORT_REQUEST_STATUSES.has(status)) {
    throw new HttpError(400, 'Wybierz prawidłowy status zgłoszenia.', 'invalid_support_status');
  }
  const requests = readSupportRequests();
  const supportRequest = requests.find((item) => item.id === requestId);
  if (!supportRequest) throw new HttpError(404, 'Nie znaleziono zgłoszenia.', 'support_request_not_found');
  if (status === 'resolved' && supportRequest.status !== 'resolved') supportRequest.resolvedAt = new Date().toISOString();
  if (status !== 'resolved') supportRequest.resolvedAt = null;
  supportRequest.status = status;
  supportRequest.updatedAt = new Date().toISOString();
  writeSupportRequests(requests);
  sendJson(res, 200, { request: supportRequest });
}

function dateAfterYears(value, years) {
  const timestamp = Date.parse(value || '');
  if (!Number.isFinite(timestamp)) return null;
  const date = new Date(timestamp);
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return date;
}

function orderRetentionDeadline(order) {
  const timestamp = Date.parse(order?.createdAt || '');
  if (!Number.isFinite(timestamp)) return null;
  const transactionYear = new Date(timestamp).getUTCFullYear();
  return new Date(Date.UTC(transactionYear + ORDER_RETENTION_YEARS_AFTER_YEAR_END + 1, 0, 1));
}

async function deleteSupportAttachments(request) {
  if (!/^zg_[a-z0-9]+_[a-f0-9]{10}$/.test(request?.id || '')) return 0;
  const directory = join(SUPPORT_ATTACHMENTS_DIR, request.id);
  let removed = 0;
  for (const attachment of Array.isArray(request.attachments) ? request.attachments : []) {
    if (!/^att_[a-f0-9]{16}\.(?:jpg|png|webp)$/.test(attachment?.filename || '')) continue;
    if (IS_VERCEL) {
      await deletePrivateBlob(`support/${request.id}/${attachment.filename}`);
      removed += 1;
      continue;
    }
    const path = join(directory, attachment.filename);
    try {
      if (existsSync(path) && lstatSync(path).isFile()) {
        unlinkSync(path);
        removed += 1;
      }
    } catch (error) {
      console.error('Retencja nie mogła usunąć załącznika:', error?.message || 'filesystem error');
    }
  }
  try { rmdirSync(directory); } catch {}
  return removed;
}

async function runRetentionCleanup() {
  const now = new Date();
  const activeSupportReferences = new Set(readSupportRequests()
    .filter((request) => request.status !== 'resolved')
    .map((request) => String(request.orderNumber || '').trim().toLowerCase())
    .filter(Boolean));

  const orders = readOrders();
  const retainedOrders = orders.filter((order) => {
    const deadline = orderRetentionDeadline(order);
    return !deadline || deadline > now || order.retentionHold === true || activeSupportReferences.has(String(order.id || '').toLowerCase());
  });
  const deletedOrders = orders.length - retainedOrders.length;
  if (deletedOrders) writeOrders(retainedOrders);

  const requests = readSupportRequests();
  let deletedAttachments = 0;
  const retainedRequests = [];
  for (const request of requests) {
    if (request.status !== 'resolved') {
      retainedRequests.push(request);
      continue;
    }
    const deadline = dateAfterYears(request.resolvedAt || request.updatedAt || request.createdAt, SUPPORT_RETENTION_YEARS_AFTER_RESOLUTION);
    if (!deadline || deadline > now) {
      retainedRequests.push(request);
      continue;
    }
    deletedAttachments += await deleteSupportAttachments(request);
  }
  const deletedSupportRequests = requests.length - retainedRequests.length;
  if (deletedSupportRequests) writeSupportRequests(retainedRequests);

  const outboxCutoff = now.getTime() - EMAIL_HISTORY_RETENTION_DAYS * 24 * 60 * 60_000;
  const messages = readEmailOutbox();
  const retainedMessages = messages.filter((message) => {
    if (['pending', 'retry'].includes(message.status)) return true;
    const completedAt = Date.parse(message.sentAt || message.updatedAt || message.createdAt || '');
    return !Number.isFinite(completedAt) || completedAt >= outboxCutoff;
  });
  const deletedEmailHistory = messages.length - retainedMessages.length;
  if (deletedEmailHistory) writeEmailOutbox(retainedMessages);

  const result = {
    at: now.toISOString(),
    deletedOrders,
    deletedSupportRequests,
    deletedAttachments,
    deletedEmailHistory,
  };
  writeAppState('last_retention_run', JSON.stringify(result));
  return result;
}

function adminRetentionStatus(req, res) {
  enforceRateLimit(req, { maxRequests: 60, windowMs: 60_000 });
  requireAdmin(req);
  let lastRun = null;
  try { lastRun = JSON.parse(readAppState('last_retention_run') || 'null'); } catch {}
  sendJson(res, 200, {
    database: IS_VERCEL ? 'PostgreSQL' : 'SQLite',
    counts: getDatabaseCounts(),
    lastRun,
    nextRun: lastRun?.at ? new Date(Date.parse(lastRun.at) + RETENTION_INTERVAL_MS).toISOString() : new Date(Date.now() + RETENTION_INTERVAL_MS).toISOString(),
    policies: {
      orders: `Do 1 stycznia po upływie ${ORDER_RETENTION_YEARS_AFTER_YEAR_END} lat od końca roku transakcji; aktywne sprawy blokują usunięcie powiązanego zamówienia.`,
      support: `${SUPPORT_RETENTION_YEARS_AFTER_RESOLUTION} lat po zamknięciu sprawy; nierozstrzygnięte zgłoszenia i ich zdjęcia pozostają.`,
      emailHistory: `${EMAIL_HISTORY_RETENTION_DAYS} dni od wysłania lub zakończenia próby; oczekujące wiadomości pozostają w kolejce.`,
    },
  });
}

async function runAdminRetentionCleanup(req, res) {
  enforceRateLimit(req, { maxRequests: 10, windowMs: 60_000 });
  requireAdmin(req);
  assertSameOrigin(req);
  sendJson(res, 200, { result: await runRetentionCleanup() });
}

function isStorePrice(price) {
  return Boolean(
    !BLOCKED_STRIPE_PRICE_IDS.has(price?.id) &&
    price?.active &&
    price?.type === 'one_time' &&
    price?.billing_scheme === 'per_unit' &&
    Number.isInteger(price?.unit_amount) &&
    typeof price?.currency === 'string',
  );
}

function priceVariantLabel(price) {
  const raw = price?.metadata?.option || price?.metadata?.size || price?.nickname || '';
  if (typeof raw !== 'string' || /[\u0000-\u001f\u007f]/.test(raw)) return '';
  return raw.trim().replace(/^size:/i, '').slice(0, 60);
}

async function checkoutShippingSummary(session) {
  const shippingCost = session?.shipping_cost || {};
  const selectedRate = shippingCost.shipping_rate;
  let rate = selectedRate && typeof selectedRate === 'object' ? selectedRate : null;
  const rateId = typeof selectedRate === 'string' ? selectedRate : (typeof rate?.id === 'string' ? rate.id : '');
  if (!rate && /^shr_[A-Za-z0-9]+$/.test(rateId)) {
    try {
      rate = await stripeRequest(`/shipping_rates/${encodeURIComponent(rateId)}`);
    } catch {
      rate = null;
    }
  }
  return {
    amountTotal: Number.isInteger(shippingCost.amount_total) ? shippingCost.amount_total : 0,
    currency: session?.currency || 'pln',
    rateId: /^shr_[A-Za-z0-9]+$/.test(rateId) ? rateId : '',
    name: typeof rate?.display_name === 'string' ? rate.display_name.slice(0, 120) : '',
  };
}

async function loadProductDetails(productId) {
  if (!/^prod_[A-Za-z0-9]+$/.test(productId || '')) {
    throw new HttpError(400, 'Nieprawidłowy produkt.', 'invalid_product_id');
  }
  const productQuery = new URLSearchParams();
  productQuery.append('expand[]', 'default_price');
  const product = await stripeRequest(`/products/${encodeURIComponent(productId)}?${productQuery.toString()}`);
  if (!productIsInCatalog(product)) {
    throw new HttpError(404, 'Nie znaleziono aktywnego produktu.', 'product_not_found');
  }

  const priceQuery = new URLSearchParams({ product: product.id, active: 'true', type: 'one_time', limit: '100' });
  const pricePayload = await stripeRequest(`/prices?${priceQuery.toString()}`);
  const activePrices = (Array.isArray(pricePayload.data) ? pricePayload.data : []).filter(isStorePrice);
  const defaultPrice = product.default_price && typeof product.default_price === 'object' && isStorePrice(product.default_price)
    ? product.default_price
    : null;
  const displayCurrency = defaultPrice?.currency || activePrices[0]?.currency || '';
  const sameCurrencyPrices = activePrices.filter((price) => price.currency === displayCurrency);
  const labeledPrices = sameCurrencyPrices.filter((price) => priceVariantLabel(price));
  let selectedPrices;

  if (labeledPrices.length) {
    const byLabel = new Map();
    const sortedPrices = [...labeledPrices].sort((first, second) => {
      const firstDefault = first.id === defaultPrice?.id ? 1 : 0;
      const secondDefault = second.id === defaultPrice?.id ? 1 : 0;
      return secondDefault - firstDefault || Number(second.created || 0) - Number(first.created || 0);
    });
    sortedPrices.forEach((price) => {
      const label = priceVariantLabel(price);
      if (!byLabel.has(label)) byLabel.set(label, price);
    });
    selectedPrices = Array.from(byLabel.values());
  } else {
    const singlePrice = defaultPrice || sameCurrencyPrices[0] || null;
    selectedPrices = singlePrice ? [singlePrice] : [];
  }

  return mapProductDetails(product, selectedPrices);
}

function mapProductDetails(product, prices) {
  const details = mapStripeProduct(product);
  const variants = prices.map((price) => ({
    priceId: price.id,
    amount: price.unit_amount,
    currency: price.currency,
    label: priceVariantLabel(price),
    isDefault: price.id === details.priceId,
  }));
  return { ...details, variants, sizeGuide: sizeGuideFor(details.department, details.category) };
}

async function getProductDetails(productId, res) {
  sendJson(res, 200, { product: await loadProductDetails(productId) });
}

function publicStoreInfo() {
  const readiness = checkoutReadiness();
  return {
    storeInfo,
    delivery: {
      currency: deliveryConfig.currency,
      ratesConfirmed: deliveryConfig.flatRatesConfirmed === true,
      ratesNote: deliveryConfig.ratesNote,
      countries: deliveryConfig.countries,
      inpostGeowidgetToken: process.env.INPOST_GEOWIDGET_TOKEN || '',
      optionsByCountry: Object.fromEntries(Object.keys(deliveryConfig.countries || {}).map((country) => [country, deliveryOptionsForCountry(country)])),
    },
    readiness: {
      checkoutReady: readiness.checkoutReady,
      legalInfoReady: readiness.legalInfoReady,
    },
  };
}

function parseCheckoutConfiguration() {
  const ready = checkoutReadiness().checkoutReady;
  if (!ready) {
    throw new HttpError(
      503,
      'Płatności są wyłączone do czasu przygotowania całej konfiguracji sklepu i procesu realizacji zamówień.',
      'checkout_not_configured',
    );
  }
  return { countries: Object.keys(deliveryConfig.countries || {}) };
}

async function createCheckout(req, res) {
  enforceRateLimit(req, { maxRequests: 12, windowMs: 60_000 });
  assertSameOrigin(req);
  const config = parseCheckoutConfiguration();
  const suppliedIdempotencyKey = req.headers['idempotency-key'];
  if (suppliedIdempotencyKey !== undefined &&
      (Array.isArray(suppliedIdempotencyKey) || !/^[a-f0-9]{32}$/i.test(suppliedIdempotencyKey))) {
    throw new HttpError(400, 'Nieprawidłowy identyfikator próby płatności.', 'invalid_checkout_attempt');
  }
  const idempotencyKey = suppliedIdempotencyKey || randomBytes(16).toString('hex');
  const body = await readJson(req);
  if (body?.acceptedPolicies !== true) {
    throw new HttpError(400, 'Przed płatnością zaakceptuj regulamin i potwierdź zapoznanie się z informacjami o zakupie.', 'policies_not_accepted');
  }
  const invoiceRequested = body?.invoiceRequested === true;
  const invoiceType = invoiceRequested && ['individual', 'company'].includes(body?.invoiceType) ? body.invoiceType : '';
  const invoiceBusinessName = typeof body?.invoiceBusinessName === 'string'
    ? body.invoiceBusinessName.trim().replace(/\s+/g, ' ')
    : '';
  const invoiceTaxId = typeof body?.invoiceTaxId === 'string'
    ? body.invoiceTaxId.trim().replace(/\s+/g, ' ')
    : '';
  if (invoiceRequested && !invoiceType) {
    throw new HttpError(400, 'Wybierz, czy faktura ma być wystawiona dla osoby prywatnej, czy firmy.', 'invalid_invoice_details');
  }
  if (invoiceRequested && invoiceType === 'company' && (
    invoiceBusinessName.length < 2 || invoiceBusinessName.length > 180 || /[\u0000-\u001f\u007f]/.test(invoiceBusinessName) ||
    invoiceTaxId.length < 3 || invoiceTaxId.length > 80 || !/^[\p{L}\p{N}][\p{L}\p{N} .\/-]*$/u.test(invoiceTaxId)
  )) {
    throw new HttpError(400, 'Podaj pełną nazwę firmy oraz poprawny numer NIP lub inny numer identyfikacji podatkowej.', 'invalid_invoice_details');
  }
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) {
    throw new HttpError(400, 'Koszyk musi zawierać od 1 do 20 produktów.', 'invalid_cart');
  }
  const deliveryCountry = typeof body.deliveryCountry === 'string' ? body.deliveryCountry.toUpperCase() : '';
  const deliveryMethodId = typeof body.deliveryMethodId === 'string' ? body.deliveryMethodId : '';
  const deliveryOption = deliveryOptionsForCountry(deliveryCountry).find((option) => option.id === deliveryMethodId);
  if (!deliveryOption) {
    throw new HttpError(400, 'Wybierz kraj i dostępną metodę dostawy.', 'invalid_delivery_option');
  }
  let pickupPoint = null;
  if (deliveryOption.kind === 'pickup') {
    const readiness = checkoutReadiness();
    const expectedProvider = deliveryOption.id === 'inpost-pickup' ? 'inpost' : 'dpd';
    const providerReady = expectedProvider === 'inpost' ? readiness.inpostPickupReady : readiness.dpdPickupReady;
    if (!providerReady) {
      const message = expectedProvider === 'inpost'
        ? 'Punkty InPost będą dostępne po skonfigurowaniu mapy i serwerowego dostępu do API InPost.'
        : 'Punkty DPD Pickup będą dostępne po skonfigurowaniu dostępu do MyPUDO.';
      throw new HttpError(503, message, 'pickup_point_not_ready');
    }
    if (expectedProvider === 'inpost' && !process.env.INPOST_GEOWIDGET_TOKEN) {
      throw new HttpError(503, 'Mapa InPost wymaga klucza przypisanego do domeny sklepu.', 'inpost_widget_not_ready');
    }
    const candidate = normalizePickupPoint(body.pickupPoint, deliveryCountry, expectedProvider);
    pickupPoint = expectedProvider === 'inpost'
      ? await verifyInpostPickupPoint(candidate, deliveryCountry)
      : await verifyDpdPickupPoint(candidate, deliveryCountry);
  }

  const items = body.items.map((item) => {
    if (!item || typeof item.priceId !== 'string' || !/^price_[A-Za-z0-9]+$/.test(item.priceId)) {
      throw new HttpError(400, 'Koszyk zawiera nieprawidłową cenę.', 'invalid_price');
    }
    const productId = typeof item.productId === 'string' ? item.productId : '';
    if (productId && !/^prod_[A-Za-z0-9]+$/.test(productId)) {
      throw new HttpError(400, 'Koszyk zawiera nieprawidłowy produkt.', 'invalid_product_id');
    }
    const variant = typeof item.variant === 'string' ? item.variant.trim() : '';
    if (variant.length > 60 || /[\u0000-\u001f\u007f]/.test(variant)) {
      throw new HttpError(400, 'Koszyk zawiera nieprawidłowy wariant.', 'invalid_product_variant');
    }
    const quantity = Number(item.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new HttpError(400, 'Liczba sztuk musi być dodatnią liczbą całkowitą.', 'invalid_quantity');
    }
    return { priceId: item.priceId, productId, variant, quantity };
  });

  const validatedPrices = await Promise.all(items.map(async (item) => {
    const params = new URLSearchParams({ 'expand[]': 'product' });
    const price = await stripeRequest(`/prices/${encodeURIComponent(item.priceId)}?${params.toString()}`);
    const product = typeof price.product === 'object' ? price.product : null;
    if (!isStorePrice(price) || !productIsInCatalog(product)) {
      throw new HttpError(400, 'Produkt lub cena nie są dostępne w sklepie.', 'product_unavailable');
    }
    const canonicalVariant = priceVariantLabel(price);
    if (SIZE_SELECTION_CATEGORIES.has(product.metadata?.category) && !STORE_CLOTHING_SIZES.has(canonicalVariant.toUpperCase())) {
      throw new HttpError(400, 'Dla tego produktu nie ma jeszcze wybranego, dostępnego rozmiaru.', 'product_size_unavailable');
    }
    if ((item.productId && item.productId !== product.id) || item.variant !== canonicalVariant) {
      throw new HttpError(400, 'Wariant produktu zmienił się. Otwórz produkt i wybierz go ponownie.', 'product_variant_changed');
    }
    return { ...item, currency: price.currency, variant: canonicalVariant, unitAmount: price.unit_amount };
  }));

  const checkoutCurrencies = new Set(validatedPrices.map((item) => item.currency));
  if (checkoutCurrencies.size > 1) {
    throw new HttpError(400, 'W jednym zamówieniu można połączyć produkty w tej samej walucie.', 'mixed_currency_cart');
  }
  if (checkoutCurrencies.values().next().value !== deliveryConfig.currency) {
    throw new HttpError(400, 'Wybrana dostawa jest obecnie dostępna dla cen w złotych.', 'shipping_currency_not_supported');
  }
  const checkoutAmountMinor = validatedPrices.reduce(
    (total, item) => total + BigInt(item.unitAmount) * BigInt(item.quantity),
    BigInt(deliveryOption.amount),
  );
  if (checkoutAmountMinor > BigInt(MAX_CHECKOUT_AMOUNT_MINOR)) {
    throw new HttpError(400, 'Łączna kwota zamówienia przekracza maksymalną kwotę transakcji. Zmniejsz liczbę sztuk.', 'checkout_amount_too_large');
  }

  const form = new URLSearchParams({
    mode: 'payment',
    success_url: `${PUBLIC_SITE_URL}/dziekujemy?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${PUBLIC_SITE_URL}/sklep?checkout=cancelled`,
    locale: 'pl',
    'phone_number_collection[enabled]': 'true',
  });
  form.set('metadata[policies_accepted]', 'true');
  form.set('metadata[policies_accepted_at]', new Date().toISOString());
  form.set('metadata[policies_version]', String(storeInfo.lastUpdated || '').slice(0, 40));
  form.set('metadata[invoice_requested]', invoiceRequested ? 'true' : 'false');
  if (invoiceRequested) form.set('metadata[invoice_type]', invoiceType);
  if (invoiceRequested && invoiceType === 'company') {
    form.set('metadata[invoice_business_name]', invoiceBusinessName);
    form.set('metadata[invoice_tax_id]', invoiceTaxId);
  }
  form.set('metadata[delivery_method_id]', deliveryOption.id);
  form.set('metadata[delivery_method_name]', deliveryOption.label.slice(0, 100));
  form.set('metadata[delivery_country]', deliveryCountry);
  if (pickupPoint) {
    form.set('metadata[pickup_point_provider]', pickupPoint.provider);
    form.set('metadata[pickup_point_id]', pickupPoint.id);
    form.set('metadata[pickup_point_name]', pickupPoint.name);
    form.set('metadata[pickup_point_address]', [pickupPoint.address, pickupPoint.postalCode, pickupPoint.city, pickupPoint.country].filter(Boolean).join(', ').slice(0, 240));
  }
  validatedPrices.forEach((item, index) => {
    form.set(`line_items[${index}][price]`, item.priceId);
    form.set(`line_items[${index}][quantity]`, String(item.quantity));
    form.set(`metadata[item_${index}_price]`, item.priceId);
    form.set(`metadata[item_${index}_variant]`, item.variant);
  });
  const selectedVariants = validatedPrices
    .filter((item) => item.variant)
    .map((item) => `${item.quantity} × ${item.variant}`)
    .join(', ');
  if (selectedVariants) {
    form.set('custom_text[submit][message]', `Wybrane warianty: ${selectedVariants}`.slice(0, 1200));
  }
  if (invoiceRequested) {
    form.set('customer_creation', 'always');
    form.set('billing_address_collection', 'required');
    form.set('name_collection[business][enabled]', 'true');
    form.set('name_collection[business][optional]', 'true');
    form.set('name_collection[individual][enabled]', 'true');
    form.set('name_collection[individual][optional]', 'false');
    form.set('tax_id_collection[enabled]', 'true');
    const submitMessage = [
      selectedVariants ? `Wybrane warianty: ${selectedVariants}` : '',
      'Płatność jest wymagana od razu. Fakturę wystawi i wyśle pracownik po opłaceniu zamówienia.',
    ].filter(Boolean).join(' · ');
    form.set('custom_text[submit][message]', submitMessage.slice(0, 1200));
  }
  form.set('shipping_address_collection[allowed_countries][0]', deliveryCountry);
  form.set('shipping_options[0][shipping_rate_data][display_name]', deliveryOption.label.slice(0, 100));
  form.set('shipping_options[0][shipping_rate_data][type]', 'fixed_amount');
  form.set('shipping_options[0][shipping_rate_data][fixed_amount][amount]', String(deliveryOption.amount));
  form.set('shipping_options[0][shipping_rate_data][fixed_amount][currency]', deliveryOption.currency);

  const session = await stripeRequest('/checkout/sessions', { method: 'POST', form, idempotencyKey });
  let checkoutUrl;
  try {
    checkoutUrl = new URL(session.url);
  } catch {
    throw new HttpError(502, 'Stripe nie zwrócił poprawnego adresu płatności.', 'invalid_checkout_url');
  }
  if (checkoutUrl.origin !== 'https://checkout.stripe.com') {
    throw new HttpError(502, 'Stripe zwrócił nieoczekiwany adres płatności.', 'invalid_checkout_url');
  }
  sendJson(res, 200, { url: checkoutUrl.href });
}

async function readRawBody(req, maxBytes = 256 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, 'Webhook jest zbyt duży.', 'payload_too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function verifyStripeSignature(rawBody, header, secret) {
  if (!header || !secret || secret.includes('REPLACE_ME')) return false;
  const fields = header.split(',').map((field) => field.split('='));
  const timestamp = fields.find(([key]) => key === 't')?.[1];
  const signatures = fields.filter(([key]) => key === 'v1').map(([, value]) => value);
  const timestampNumber = Number(timestamp);
  if (!Number.isFinite(timestampNumber) || Math.abs(Date.now() / 1000 - timestampNumber) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody.toString('utf8')}`).digest();
  return signatures.some((signature) => {
    if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
    const supplied = Buffer.from(signature, 'hex');
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  });
}

async function captureStripeOrder(sessionId, eventType, eventCreated) {
  if (!/^cs_(?:test|live)_[A-Za-z0-9]+$/.test(sessionId || '')) {
    throw new HttpError(400, 'Nieprawidłowa sesja zamówienia.', 'invalid_order_session');
  }
  const encodedSessionId = encodeURIComponent(sessionId);
  const lineItemsQuery = new URLSearchParams({ limit: '100' });
  lineItemsQuery.append('expand[]', 'data.price.product');
  const [session, lineItemPayload] = await Promise.all([
    stripeRequest(`/checkout/sessions/${encodedSessionId}`),
    stripeRequest(`/checkout/sessions/${encodedSessionId}/line_items?${lineItemsQuery.toString()}`),
  ]);
  const shipping = await checkoutShippingSummary(session);

  const existing = readOrders().find((order) => order.id === sessionId);
  const customerDetails = session.customer_details || {};
  const shippingDetails = session.shipping_details || {};
  const address = shippingDetails.address || customerDetails.address || {};
  const stripePaymentStatus = session.payment_status || 'unpaid';
  const paymentStatus = ['paid', 'no_payment_required'].includes(stripePaymentStatus)
    ? stripePaymentStatus
    : eventType === 'checkout.session.async_payment_succeeded'
      ? 'paid'
      : eventType === 'checkout.session.async_payment_failed'
        ? 'failed'
        : eventType === 'checkout.session.expired'
          ? 'expired'
          : stripePaymentStatus;
  const paid = ['paid', 'no_payment_required'].includes(paymentStatus);
  const previousFulfillment = existing?.fulfillmentStatus;
  const fulfillmentStatus = previousFulfillment && (previousFulfillment !== 'waiting' || !paid)
    ? previousFulfillment
    : (paid ? 'new' : 'waiting');
  const selectedVariantForPrice = (priceId) => {
    for (let index = 0; index < 20; index += 1) {
      if (session.metadata?.[`item_${index}_price`] === priceId) {
        return session.metadata?.[`item_${index}_variant`] || '';
      }
    }
    return '';
  };
  const items = (Array.isArray(lineItemPayload.data) ? lineItemPayload.data : []).map((lineItem) => {
    const price = lineItem.price || {};
    const product = typeof price.product === 'object' ? price.product : null;
    const metadata = product?.metadata || {};
    return {
      name: metadata.display_name || product?.name || lineItem.description || 'Produkt',
      variant: selectedVariantForPrice(price.id) || priceVariantLabel(price),
      quantity: Number.isInteger(lineItem.quantity) ? lineItem.quantity : 1,
      amountTotal: Number.isInteger(lineItem.amount_total) ? lineItem.amount_total : null,
      currency: lineItem.currency || price.currency || session.currency || null,
      department: DEPARTMENTS.has(metadata.department) ? metadata.department : null,
      category: CATEGORIES.has(metadata.category) ? metadata.category : null,
    };
  });
  const createdSeconds = Number(session.created || eventCreated || Date.now() / 1000);
  const fulfillmentHistory = Array.isArray(existing?.fulfillmentHistory) ? existing.fulfillmentHistory : [];
  if (paid && !fulfillmentHistory.some((entry) => entry.status === 'new')) {
    fulfillmentHistory.push({ status: 'new', changedAt: new Date(createdSeconds * 1000).toISOString(), source: 'system' });
  }
  const now = new Date().toISOString();
  const invoiceRequested = session.metadata?.invoice_requested === 'true';
  const previousInvoice = existing?.invoice || {};
  const invoiceIssueStatus = invoiceRequested
    ? (paid
      ? (['manual_pending', 'issued', 'sent'].includes(previousInvoice.issueStatus) ? previousInvoice.issueStatus : 'manual_pending')
      : 'awaiting_payment')
    : '';
  const invoiceHistory = invoiceRequested && Array.isArray(previousInvoice.history) ? [...previousInvoice.history] : [];
  if (invoiceRequested && invoiceIssueStatus && previousInvoice.issueStatus !== invoiceIssueStatus) {
    invoiceHistory.push({ status: invoiceIssueStatus, changedAt: now, source: 'webhook' });
  }
  const policyAcceptanceAt = session.metadata?.policies_accepted_at || '';
  const validPolicyAcceptanceAt = typeof policyAcceptanceAt === 'string' && !Number.isNaN(Date.parse(policyAcceptanceAt))
    ? new Date(policyAcceptanceAt).toISOString()
    : '';
  const order = {
    id: session.id,
    createdAt: new Date(createdSeconds * 1000).toISOString(),
    updatedAt: now,
    paymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id || null,
    paymentStatus,
    fulfillmentStatus,
    fulfillmentHistory,
    amountTotal: Number.isInteger(session.amount_total) ? session.amount_total : 0,
    currency: session.currency || 'pln',
    shipping,
    delivery: {
      methodId: typeof session.metadata?.delivery_method_id === 'string' ? session.metadata.delivery_method_id.slice(0, 50) : '',
      methodName: typeof session.metadata?.delivery_method_name === 'string' ? session.metadata.delivery_method_name.slice(0, 100) : shipping.name,
      country: /^[A-Z]{2}$/.test(session.metadata?.delivery_country || '') ? session.metadata.delivery_country : address.country || '',
      pickupPoint: session.metadata?.pickup_point_id
        ? {
          id: String(session.metadata.pickup_point_id).slice(0, 80),
          name: String(session.metadata.pickup_point_name || '').slice(0, 120),
          address: String(session.metadata.pickup_point_address || '').slice(0, 240),
        }
        : null,
    },
    policyAcceptance: session.metadata?.policies_accepted === 'true' && validPolicyAcceptanceAt
      ? { acceptedAt: validPolicyAcceptanceAt, version: String(session.metadata?.policies_version || '').slice(0, 40) }
      : null,
    invoice: {
      requested: invoiceRequested,
      type: ['individual', 'company'].includes(session.metadata?.invoice_type) ? session.metadata.invoice_type : '',
      id: typeof session.invoice === 'string' ? session.invoice : session.invoice?.id || '',
      issueStatus: invoiceIssueStatus,
      history: invoiceHistory,
      businessName: ((typeof customerDetails.business_name === 'string' && customerDetails.business_name.trim())
        ? customerDetails.business_name
        : session.metadata?.invoice_business_name || '').slice(0, 180),
      taxIds: Array.isArray(customerDetails.tax_ids) && customerDetails.tax_ids.length
        ? customerDetails.tax_ids.slice(0, 5).map((taxId) => ({
          type: String(taxId.type || '').slice(0, 40),
          value: String(taxId.value || '').slice(0, 100),
        }))
        : (session.metadata?.invoice_tax_id ? [{ type: 'numer identyfikacji podatkowej', value: String(session.metadata.invoice_tax_id).slice(0, 100) }] : []),
    },
    customer: {
      name: shippingDetails.name || customerDetails.name || '',
      email: customerDetails.email || session.customer_email || '',
      phone: shippingDetails.phone || customerDetails.phone || '',
    },
    shippingAddress: {
      line1: address.line1 || '',
      line2: address.line2 || '',
      city: address.city || '',
      state: address.state || '',
      postalCode: address.postal_code || '',
      country: address.country || '',
    },
    billingAddress: {
      line1: customerDetails.address?.line1 || '',
      line2: customerDetails.address?.line2 || '',
      city: customerDetails.address?.city || '',
      state: customerDetails.address?.state || '',
      postalCode: customerDetails.address?.postal_code || '',
      country: customerDetails.address?.country || '',
    },
    items,
  };
  const savedOrder = upsertOrder(order);
  if (paid) queueOrderEmail(savedOrder, 'order_received', `order_received:${savedOrder.id}`);
  return savedOrder;
}

function adminSessionStatus(req, res) {
  const configured = adminIsConfigured();
  sendJson(res, 200, {
    configured,
    mfaRequired: adminMfaIsRequired(),
    mfaConfigured: Boolean(adminTotpSecretBytes()),
    secureConnection: adminTransportIsSecure(req),
    authenticated: configured && Boolean(getAdminSession(req)),
  });
}

async function adminLogin(req, res) {
  enforceRateLimit(req, { maxRequests: 6, windowMs: 15 * 60_000 });
  assertSameOrigin(req);
  if (!adminTransportIsSecure(req)) {
    throw new HttpError(503, 'Logowanie do panelu wymaga połączenia HTTPS.', 'admin_https_required');
  }
  if (!adminIsConfigured()) {
    throw new HttpError(503, 'Panel wymaga skonfigurowania danych logowania na serwerze.', 'admin_not_configured');
  }
  const body = await readJson(req, 4 * 1024);
  const username = typeof body?.username === 'string' ? body.username : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const validUsername = constantTimeTextEqual(username, process.env.ADMIN_USERNAME || '');
  const validPassword = constantTimeTextEqual(password, process.env.ADMIN_PASSWORD || '');
  const validOtp = !adminMfaIsRequired() || verifyAdminTotp(body?.otp);
  if (!(validUsername && validPassword && validOtp)) {
    throw new HttpError(401, 'Nieprawidłowe dane logowania lub kod uwierzytelniający.', 'admin_login_failed');
  }
  const now = Date.now();
  let token;
  if (IS_VERCEL) {
    const revokedBefore = Number(readAppState('admin_sessions_revoked_before') || 0);
    const issuedAt = Math.max(now, revokedBefore + 1);
    const payload = Buffer.from(`${issuedAt + ADMIN_SESSION_LIFETIME}.${issuedAt}.${randomBytes(18).toString('base64url')}`).toString('base64url');
    const signature = createHmac('sha256', process.env.ADMIN_SESSION_SECRET).update(payload).digest('base64url');
    token = `s_${payload}.${signature}`;
  } else {
    for (const [existingToken, expiresAt] of adminSessions) {
      if (expiresAt <= now) adminSessions.delete(existingToken);
    }
    token = randomBytes(32).toString('base64url');
    adminSessions.set(token, now + ADMIN_SESSION_LIFETIME);
  }
  setAdminCookie(res, token, Math.floor(ADMIN_SESSION_LIFETIME / 1000));
  sendJson(res, 200, { authenticated: true });
}

function adminLogout(req, res) {
  assertSameOrigin(req);
  const token = getAdminSession(req);
  if (token && IS_VERCEL) writeAppState('admin_sessions_revoked_before', Date.now());
  else if (token) adminSessions.delete(token);
  setAdminCookie(res, '', 0);
  sendJson(res, 200, { authenticated: false });
}

function listAdminOrders(req, url, res) {
  enforceRateLimit(req, { maxRequests: 120, windowMs: 60_000 });
  requireAdmin(req);
  const search = (url.searchParams.get('q') || '').trim().toLocaleLowerCase('pl-PL').slice(0, 100);
  const requestedStatus = url.searchParams.get('status') || '';
  if (requestedStatus && !ORDER_STATUSES.has(requestedStatus) && requestedStatus !== 'waiting') {
    throw new HttpError(400, 'Nieprawidłowy status zamówienia.', 'invalid_order_status');
  }
  const emailByOrder = new Map();
  readEmailOutbox().forEach((message) => {
    if (!message.orderId) return;
    if (!emailByOrder.has(message.orderId)) emailByOrder.set(message.orderId, []);
    emailByOrder.get(message.orderId).push({ kind: message.kind, status: message.status, sentAt: message.sentAt || null, lastError: message.lastError || '' });
  });
  const orders = readOrders()
    .filter((order) => !requestedStatus || order.fulfillmentStatus === requestedStatus)
    .filter((order) => !search || [order.id, order.customer?.name, order.customer?.email].some((value) => String(value || '').toLocaleLowerCase('pl-PL').includes(search)))
    .sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt))
    .slice(0, 200)
    .map((order) => ({ ...order, emailNotifications: emailByOrder.get(order.id) || [] }));
  sendJson(res, 200, { orders, limited: orders.length === 200 });
}

async function updateAdminOrder(req, orderId, res) {
  enforceRateLimit(req, { maxRequests: 90, windowMs: 60_000 });
  requireAdmin(req);
  assertSameOrigin(req);
  if (!/^cs_(?:test|live)_[A-Za-z0-9]+$/.test(orderId)) {
    throw new HttpError(400, 'Nieprawidłowy numer zamówienia.', 'invalid_order_id');
  }
  const body = await readJson(req, 4 * 1024);
  const status = typeof body?.status === 'string' ? body.status : '';
  if (!ORDER_STATUSES.has(status)) {
    throw new HttpError(400, 'Wybierz prawidłowy status zamówienia.', 'invalid_order_status');
  }
  const hasInvoiceIssueStatus = Object.hasOwn(body || {}, 'invoiceIssueStatus');
  const invoiceIssueStatus = hasInvoiceIssueStatus && typeof body.invoiceIssueStatus === 'string'
    ? body.invoiceIssueStatus
    : '';
  if (hasInvoiceIssueStatus && !['manual_pending', 'issued', 'sent'].includes(invoiceIssueStatus)) {
    throw new HttpError(400, 'Wybierz prawidłowy status faktury.', 'invalid_invoice_status');
  }
  let trackingNumber = '';
  if (Object.hasOwn(body || {}, 'trackingNumber')) {
    if (typeof body.trackingNumber !== 'string') {
      throw new HttpError(400, 'Numer przesyłki musi być tekstem.', 'invalid_tracking_number');
    }
    trackingNumber = body.trackingNumber.trim();
    if (trackingNumber.length > 80 || (trackingNumber && !/^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,79}$/.test(trackingNumber))) {
      throw new HttpError(400, 'Sprawdź numer przesyłki i usuń niedozwolone znaki.', 'invalid_tracking_number');
    }
  }
  const orders = readOrders();
  const order = orders.find((item) => item.id === orderId);
  if (!order) throw new HttpError(404, 'Nie znaleziono zamówienia.', 'order_not_found');
  if (hasInvoiceIssueStatus && order.invoice?.requested !== true) {
    throw new HttpError(409, 'To zamówienie nie zawiera prośby o fakturę.', 'invoice_not_requested');
  }
  if (hasInvoiceIssueStatus && !isPaidOrder(order)) {
    throw new HttpError(409, 'Fakturę można obsłużyć dopiero po opłaceniu zamówienia.', 'invoice_order_not_paid');
  }
  if (!['paid', 'no_payment_required'].includes(order.paymentStatus) && ['processing', 'packed', 'shipped', 'delivered'].includes(status)) {
    throw new HttpError(409, 'Nie można realizować zamówienia przed potwierdzeniem płatności.', 'order_not_paid');
  }
  const previousStatus = order.fulfillmentStatus;
  const statusChanged = previousStatus !== status;
  const previousTrackingNumber = typeof order.trackingNumber === 'string' ? order.trackingNumber : '';
  const trackingNumberChanged = Object.hasOwn(body || {}, 'trackingNumber') && previousTrackingNumber !== trackingNumber;
  const invoiceIssueStatusChanged = hasInvoiceIssueStatus && order.invoice.issueStatus !== invoiceIssueStatus;
  if (trackingNumberChanged) order.trackingNumber = trackingNumber;
  if (invoiceIssueStatusChanged) {
    order.invoice.issueStatus = invoiceIssueStatus;
    order.invoice.updatedAt = new Date().toISOString();
    order.invoice.history = Array.isArray(order.invoice.history) ? order.invoice.history : [];
    order.invoice.history.push({ status: invoiceIssueStatus, changedAt: order.invoice.updatedAt, source: 'admin' });
  }
  if (statusChanged || trackingNumberChanged || invoiceIssueStatusChanged) {
    order.fulfillmentStatus = status;
    order.updatedAt = new Date().toISOString();
  }
  order.fulfillmentHistory = Array.isArray(order.fulfillmentHistory) ? order.fulfillmentHistory : [];
  if (statusChanged) {
    order.fulfillmentHistory.push({ status, changedAt: order.updatedAt, source: 'admin' });
  }
  writeOrders(orders);
  let emailQueued = false;
  let emailKind = '';
  const statusEvent = [...order.fulfillmentHistory].reverse().find((entry) => entry.status === status && entry.source === 'admin');
  if (statusChanged && statusEvent && isPaidOrder(order)) {
    emailQueued = queueOrderEmail(order, 'status_changed', `status:${order.id}:${statusEvent.changedAt}`);
    if (emailQueued) emailKind = 'status_changed';
  } else if (trackingNumberChanged && trackingNumber && status === 'shipped' && isPaidOrder(order)) {
    emailQueued = queueOrderEmail(order, 'tracking_updated', `tracking:${order.id}:${order.updatedAt}`);
    if (emailQueued) emailKind = 'tracking_updated';
  }
  sendJson(res, 200, { order, emailQueued, emailKind, trackingNumberChanged, invoiceIssueStatusChanged });
}

async function handleWebhook(req, res) {
  const rawBody = await readRawBody(req);
  const secret = process.env.STRIPE_WEBHOOK_SECRET || '';
  const signature = req.headers['stripe-signature'];
  if (!verifyStripeSignature(rawBody, signature, secret)) {
    throw new HttpError(400, 'Nieprawidłowy podpis webhooka.', 'invalid_signature');
  }
  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Nieprawidłowy webhook.', 'invalid_webhook');
  }
  if ([
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.async_payment_failed',
    'checkout.session.expired',
  ].includes(event.type)) {
    const sessionId = event.data?.object?.id;
    if (typeof sessionId === 'string') {
      const order = await captureStripeOrder(sessionId, event.type, event.created);
      console.info('Stripe order recorded:', event.type, order.id);
    }
  }
  sendJson(res, 200, { received: true });
}

async function getCheckoutSession(url, req, res) {
  enforceRateLimit(req, { maxRequests: 60, windowMs: 60_000 });
  const sessionId = url.searchParams.get('session_id') || '';
  if (!/^cs_(?:test|live)_[A-Za-z0-9]+$/.test(sessionId)) {
    throw new HttpError(400, 'Nieprawidłowa sesja płatności.', 'invalid_session');
  }
  const lineItemsQuery = new URLSearchParams({ limit: '100' });
  lineItemsQuery.append('expand[]', 'data.price.product');
  const [session, lineItemPayload] = await Promise.all([
    stripeRequest(`/checkout/sessions/${encodeURIComponent(sessionId)}`),
    stripeRequest(`/checkout/sessions/${encodeURIComponent(sessionId)}/line_items?${lineItemsQuery.toString()}`),
  ]);
  const shipping = await checkoutShippingSummary(session);
  const items = (Array.isArray(lineItemPayload.data) ? lineItemPayload.data : []).map((lineItem) => {
    const price = lineItem.price || {};
    const product = typeof price.product === 'object' ? price.product : null;
    let variant = priceVariantLabel(price);
    for (let index = 0; index < 20; index += 1) {
      if (session.metadata?.[`item_${index}_price`] === price.id) {
        variant = session.metadata?.[`item_${index}_variant`] || variant;
        break;
      }
    }
    return {
      name: product?.metadata?.display_name || product?.name || lineItem.description || 'Produkt',
      variant,
      quantity: Number.isInteger(lineItem.quantity) ? lineItem.quantity : 1,
      amountTotal: Number.isInteger(lineItem.amount_total) ? lineItem.amount_total : null,
      currency: lineItem.currency || price.currency || session.currency || 'pln',
    };
  });
  sendJson(res, 200, {
    status: session.status,
    paymentStatus: session.payment_status,
    amountTotal: session.amount_total,
    currency: session.currency || 'pln',
    items,
    shipping: { amountTotal: shipping.amountTotal, currency: shipping.currency, name: shipping.name },
    delivery: {
      methodId: typeof session.metadata?.delivery_method_id === 'string' ? session.metadata.delivery_method_id.slice(0, 50) : '',
      methodName: typeof session.metadata?.delivery_method_name === 'string' ? session.metadata.delivery_method_name.slice(0, 100) : shipping.name,
      country: /^[A-Z]{2}$/.test(session.metadata?.delivery_country || '') ? session.metadata.delivery_country : '',
      pickupPoint: session.metadata?.pickup_point_id
        ? {
          id: String(session.metadata.pickup_point_id).slice(0, 80),
          name: String(session.metadata.pickup_point_name || '').slice(0, 120),
          address: String(session.metadata.pickup_point_address || '').slice(0, 240),
        }
        : null,
    },
  });
}

function staticPath(pathname) {
  const routes = {
    '/robots.txt': 'robots.txt',
    '/': 'shop.html',
    '/index.html': 'shop.html',
    '/sklep': 'shop.html',
    '/produkt': 'product.html',
    '/admin': 'admin.html',
    '/informacje': 'information.html',
    '/dziekujemy': 'success.html',
  };
  if (routes[pathname]) return join(PUBLIC_DIR, routes[pathname]);
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, 'Nieprawidłowa ścieżka.', 'invalid_path');
  }
  const normalized = normalize(decoded).replace(/^([/\\]|\.\.(?:[/\\]|$))+/, '');
  const filePath = resolve(PUBLIC_DIR, normalized);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(`${PUBLIC_DIR}${sep}`)) {
    throw new HttpError(404, 'Nie znaleziono strony.', 'not_found');
  }
  return filePath;
}

function htmlEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function safeInlineJson(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (character) => ({
    '<': '\\u003c',
    '>': '\\u003e',
    '&': '\\u0026',
    '\u2028': '\\u2028',
    '\u2029': '\\u2029',
  })[character]);
}

function stripeAmountForSchema(amount, currency) {
  if (!Number.isInteger(amount) || typeof currency !== 'string') return null;
  try {
    const code = currency.toUpperCase();
    const digits = new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits;
    return Number((amount / (10 ** digits)).toFixed(digits));
  } catch {
    return null;
  }
}

function renderProductPage(product) {
  const template = readFileSync(join(PUBLIC_DIR, 'product.html'), 'utf8');
  const brand = storeInfo.brandName || 'Rude Gift Print';
  const productName = String(product.name || `Produkt ${brand}`).replace(/\s+/g, ' ').trim();
  const title = `${productName} — ${brand}`;
  const description = String(product.description || `Sprawdź szczegóły produktu w sklepie ${brand}.`).replace(/\s+/g, ' ').trim().slice(0, 200);
  const canonicalUrl = new URL(productSlugPath(product), PUBLIC_SITE_URL);
  const imageUrl = product.images?.[0] || '';
  const schemaPrices = (Array.isArray(product.variants) ? product.variants : [])
    .map((variant) => ({ currency: variant.currency, amount: stripeAmountForSchema(variant.amount, variant.currency) }))
    .filter((variant) => Number.isFinite(variant.amount));
  const priceCurrencies = new Set(schemaPrices.map((variant) => variant.currency));
  const productSchema = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: productName,
    description: product.description || '',
    sku: product.id,
    category: product.category,
    brand: { '@type': 'Brand', name: brand },
    url: canonicalUrl.href,
    ...(imageUrl ? { image: product.images } : {}),
  };
  if (schemaPrices.length && priceCurrencies.size === 1) {
    const amounts = schemaPrices.map((variant) => variant.amount);
    productSchema.offers = {
      '@type': 'AggregateOffer',
      priceCurrency: [...priceCurrencies][0].toUpperCase(),
      lowPrice: Math.min(...amounts),
      highPrice: Math.max(...amounts),
      offerCount: schemaPrices.length,
      availability: 'https://schema.org/InStock',
      url: canonicalUrl.href,
    };
  }
  const headTags = [
    `<link rel="canonical" href="${htmlEscape(canonicalUrl.href)}">`,
    '<meta property="og:type" content="product">',
    `<meta property="og:site_name" content="${htmlEscape(brand)}">`,
    `<meta property="og:title" content="${htmlEscape(title)}">`,
    `<meta property="og:description" content="${htmlEscape(description)}">`,
    `<meta property="og:url" content="${htmlEscape(canonicalUrl.href)}">`,
    '<meta property="og:locale" content="pl_PL">',
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${htmlEscape(title)}">`,
    `<meta name="twitter:description" content="${htmlEscape(description)}">`,
    ...(imageUrl ? [`<meta property="og:image" content="${htmlEscape(imageUrl)}">`, `<meta name="twitter:image" content="${htmlEscape(imageUrl)}">`] : []),
    ...(schemaPrices.length && priceCurrencies.size === 1 ? [
      `<meta property="product:price:amount" content="${Math.min(...schemaPrices.map((variant) => variant.amount))}">`,
      `<meta property="product:price:currency" content="${htmlEscape([...priceCurrencies][0].toUpperCase())}">`,
    ] : []),
    `<script type="application/ld+json">${safeInlineJson(productSchema)}</script>`,
  ].join('\n    ');
  const sortedAmounts = schemaPrices.map((variant) => variant.amount).sort((first, second) => first - second);
  let noscriptPrice = '';
  if (sortedAmounts.length && priceCurrencies.size === 1) {
    const currency = [...priceCurrencies][0].toUpperCase();
    try {
      const digits = new Intl.NumberFormat('pl-PL', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
      const formatter = new Intl.NumberFormat('pl-PL', { style: 'currency', currency });
      const low = formatter.format(sortedAmounts[0] / (10 ** digits));
      const high = formatter.format(sortedAmounts[sortedAmounts.length - 1] / (10 ** digits));
      noscriptPrice = `<p>Cena: ${low}${low === high ? '' : `–${high}`}</p>`;
    } catch {
      noscriptPrice = '';
    }
  }
  const noscript = `<noscript><section class="product-noscript"><h1>${htmlEscape(productName)}</h1><p>${htmlEscape(description)}</p>${imageUrl ? `<img src="${htmlEscape(imageUrl)}" alt="${htmlEscape(productName)}">` : ''}${noscriptPrice}</section></noscript>`;
  return template
    .replace(/\s*<meta name="robots" content="noindex, nofollow">/, '')
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${htmlEscape(description.slice(0, 160))}">`)
    .replace(/<title[^>]*>[\s\S]*?<\/title>/, `<title>${htmlEscape(title)}</title>`)
    .replace('<!--PRODUCT_SEO_HEAD-->', headTags)
    .replace('<!--PRODUCT_NOSCRIPT-->', noscript)
    .replace('<!--PRODUCT_PAGE_DATA-->', `<script type="application/json" id="productInitialData">${safeInlineJson(product)}</script>`);
}

async function serveProductPage(productId, res) {
  const product = await loadProductDetails(productId);
  const html = renderProductPage(product);
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
  });
  res.end(html);
}

async function serveHomepageMedia(pathname, req, res) {
  const match = pathname.match(/^\/media\/([a-f0-9]{32}\.(?:jpg|png|webp))$/);
  if (!match) throw new HttpError(404, 'Nie znaleziono zdjęcia.', 'not_found');
  if (IS_VERCEL) {
    const blob = await getPrivateBlob(`media/${match[1]}`);
    if (!blob || blob.statusCode !== 200 || !blob.stream) throw new HttpError(404, 'Nie znaleziono zdjęcia.', 'not_found');
    res.writeHead(200, {
      'Content-Type': blob.blob.contentType || CONTENT_TYPES[extname(match[1])] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    Readable.fromWeb(blob.stream).pipe(res);
    return;
  }
  const imagePath = join(HOMEPAGE_MEDIA_DIR, match[1]);
  if (!existsSync(imagePath)) throw new HttpError(404, 'Nie znaleziono zdjęcia.', 'not_found');
  res.writeHead(200, {
    'Content-Type': CONTENT_TYPES[extname(imagePath)] || 'application/octet-stream',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(imagePath).pipe(res);
}

async function serveSizeGuideMedia(pathname, req, res) {
  const match = pathname.match(/^\/size-guide-media\/([a-f0-9]{32}\.(?:jpg|png|webp))$/);
  if (!match) throw new HttpError(404, 'Nie znaleziono grafiki tabeli rozmiarów.', 'not_found');
  if (IS_VERCEL) {
    const blob = await getPrivateBlob(`size-guide-media/${match[1]}`);
    if (!blob || blob.statusCode !== 200 || !blob.stream) throw new HttpError(404, 'Nie znaleziono grafiki tabeli rozmiarów.', 'not_found');
    res.writeHead(200, {
      'Content-Type': blob.blob.contentType || CONTENT_TYPES[extname(match[1])] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    Readable.fromWeb(blob.stream).pipe(res);
    return;
  }
  const imagePath = join(SIZE_GUIDE_MEDIA_DIR, match[1]);
  if (!existsSync(imagePath)) throw new HttpError(404, 'Nie znaleziono grafiki tabeli rozmiarów.', 'not_found');
  res.writeHead(200, {
    'Content-Type': CONTENT_TYPES[extname(imagePath)] || 'application/octet-stream',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(imagePath).pipe(res);
}

function serveStatic(pathname, res) {
  const filePath = staticPath(pathname);
  if (!existsSync(filePath)) throw new HttpError(404, 'Nie znaleziono strony.', 'not_found');
  const contentType = CONTENT_TYPES[extname(filePath)] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': pathname === '/admin' ? 'no-store' : 'no-cache',
  });
  createReadStream(filePath).pipe(res);
}

function restoreVercelRequestPath(req) {
  if (!IS_VERCEL || typeof req.url !== 'string') return;
  try {
    const rewrittenUrl = new URL(req.url, PUBLIC_SITE_URL);
    const originalPath = rewrittenUrl.searchParams.get('__vercel_path');
    if (!originalPath || !originalPath.startsWith('/') || originalPath.startsWith('//')) return;
    rewrittenUrl.searchParams.delete('__vercel_path');
    const remainingQuery = rewrittenUrl.searchParams.toString();
    req.url = `${originalPath}${remainingQuery ? `?${remainingQuery}` : ''}`;
  } catch {
    // Let the regular request handler return its standard invalid-URL response.
  }
}

function requestNeedsPersistentDatabase(req) {
  if (!req.url) return true;
  let pathname;
  try { pathname = new URL(req.url, PUBLIC_SITE_URL).pathname; } catch { return true; }
  if (!pathname.startsWith('/api/')) return false;
  if (req.method === 'GET' && [
    '/api/homepage',
    '/api/store-info',
    '/api/products',
    '/api/delivery/dpd-points',
  ].includes(pathname)) return false;
  return !(req.method === 'GET' && /^\/api\/products\/prod_[A-Za-z0-9]+$/.test(pathname));
}

function requestUsesDatabase(req) {
  if (!req.url) return true;
  let pathname;
  try { pathname = new URL(req.url, PUBLIC_SITE_URL).pathname; } catch { return true; }
  return pathname === '/api/homepage'
    || pathname === '/produkt'
    || pathname.startsWith('/produkt/')
    || /^\/api\/products\/prod_[A-Za-z0-9]+$/.test(pathname)
    || requestNeedsPersistentDatabase(req);
}

function createDeferredResponse(target) {
  const staged = new PassThrough();
  const headers = new Map();
  let statusCode = 200;
  staged.setHeader = (name, value) => { headers.set(String(name).toLowerCase(), [name, value]); return staged; };
  staged.getHeader = (name) => headers.get(String(name).toLowerCase())?.[1];
  staged.writeHead = (status, responseHeaders = {}) => {
    statusCode = status;
    for (const [name, value] of Object.entries(responseHeaders)) staged.setHeader(name, value);
    return staged;
  };
  staged.commit = () => {
    target.writeHead(statusCode, Object.fromEntries([...headers.values()].map(([name, value]) => [name, value])));
    staged.pipe(target);
  };
  staged.discard = () => { staged.destroy(); };
  return staged;
}

async function handleRequest(req, res) {
  setSecurityHeaders(res);
  let url;
  try {
    url = new URL(req.url || '/', PUBLIC_SITE_URL);
  } catch {
    sendJson(res, 400, { error: 'invalid_url', message: 'Nieprawidłowy adres żądania.' });
    return;
  }

  try {
    if (url.pathname === '/robots.txt' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
      res.end(`User-agent: *\nDisallow: /admin\nDisallow: /api/\nDisallow: /dziekujemy\nSitemap: ${PUBLIC_SITE_URL}/sitemap.xml\n`);
      return;
    }
    if (url.pathname === '/sitemap.xml' && req.method === 'GET') {
      enforceRateLimit(req, { maxRequests: 12, windowMs: 60_000 });
      await serveSitemap(res);
      return;
    }
    const prettyProductMatch = url.pathname.match(/^\/produkt\/[a-z0-9-]+-(prod_[A-Za-z0-9]+)$/);
    if (req.method === 'GET' && ((url.pathname === '/produkt' && url.searchParams.has('id')) || prettyProductMatch)) {
      enforceRateLimit(req, { maxRequests: 60, windowMs: 60_000 });
      try {
        await serveProductPage(prettyProductMatch?.[1] || url.searchParams.get('id'), res);
      } catch (error) {
        console.error('Product page metadata unavailable:', error?.message || 'catalog unavailable');
        serveStatic('/produkt', res);
      }
      return;
    }
    if (url.pathname === '/api/homepage' && req.method === 'GET') {
      enforceRateLimit(req, { maxRequests: 120, windowMs: 60_000 });
      sendJson(res, 200, { homepage: readHomepageContent() });
      return;
    }
    if (url.pathname === '/api/delivery/dpd-points' && req.method === 'GET') {
      enforceRateLimit(req, { maxRequests: 12, windowMs: 60_000 });
      const points = await searchDpdPickupPoints(
        url.searchParams.get('country'),
        url.searchParams.get('postalCode'),
        url.searchParams.get('city'),
      );
      sendJson(res, 200, { points });
      return;
    }
    if (url.pathname === '/api/store-info' && req.method === 'GET') {
      sendJson(res, 200, publicStoreInfo());
      return;
    }
    if (url.pathname === '/api/products' && req.method === 'GET') {
      enforceRateLimit(req, { maxRequests: 120, windowMs: 60_000 });
      sendJson(res, 200, await listProducts(url));
      return;
    }
    const productMatch = url.pathname.match(/^\/api\/products\/(prod_[A-Za-z0-9]+)$/);
    if (productMatch && req.method === 'GET') {
      enforceRateLimit(req, { maxRequests: 120, windowMs: 60_000 });
      await getProductDetails(productMatch[1], res);
      return;
    }
    if (url.pathname === '/api/checkout' && req.method === 'POST') {
      await createCheckout(req, res);
      return;
    }
    if (url.pathname === '/api/checkout-session' && req.method === 'GET') {
      await getCheckoutSession(url, req, res);
      return;
    }
    if (url.pathname === '/api/admin/session' && req.method === 'GET') {
      adminSessionStatus(req, res);
      return;
    }
    if (url.pathname === '/api/admin/homepage' && req.method === 'GET') {
      enforceRateLimit(req, { maxRequests: 60, windowMs: 60_000 });
      requireAdmin(req);
      sendJson(res, 200, { homepage: readHomepageContent() });
      return;
    }
    if (url.pathname === '/api/admin/homepage' && req.method === 'PUT') {
      await saveAdminHomepageContent(req, res);
      return;
    }
    if (url.pathname === '/api/admin/homepage/images' && req.method === 'POST') {
      await uploadAdminHomepageImage(req, res);
      return;
    }
    if (url.pathname === '/api/admin/retention' && req.method === 'GET') {
      adminRetentionStatus(req, res);
      return;
    }
    if (url.pathname === '/api/admin/retention/run' && req.method === 'POST') {
      await runAdminRetentionCleanup(req, res);
      return;
    }
    if (url.pathname === '/api/cron/retention' && req.method === 'GET') {
      const cronSecret = process.env.CRON_SECRET || '';
      if (!cronSecret || req.headers.authorization !== `Bearer ${cronSecret}`) {
        throw new HttpError(401, 'Nieprawidłowe uwierzytelnienie zadania harmonogramu.', 'cron_auth_required');
      }
      sendJson(res, 200, { result: await runRetentionCleanup() });
      return;
    }
    if (url.pathname === '/api/admin/size-guides' && req.method === 'GET') {
      enforceRateLimit(req, { maxRequests: 60, windowMs: 60_000 });
      requireAdmin(req);
      sendJson(res, 200, { guides: readSizeGuides(), departments: SIZE_GUIDE_DEPARTMENTS, categories: SIZE_GUIDE_CATEGORIES });
      return;
    }
    if (url.pathname === '/api/admin/size-guides/images' && req.method === 'POST') {
      await uploadAdminSizeGuideImage(req, res);
      return;
    }
    if (url.pathname === '/api/admin/size-guides' && req.method === 'PUT') {
      await saveAdminSizeGuide(req, res);
      return;
    }
    if (url.pathname === '/api/admin/login' && req.method === 'POST') {
      await adminLogin(req, res);
      return;
    }
    if (url.pathname === '/api/admin/logout' && req.method === 'POST') {
      adminLogout(req, res);
      return;
    }
    if (url.pathname === '/api/admin/orders' && req.method === 'GET') {
      listAdminOrders(req, url, res);
      return;
    }
    if (url.pathname === '/api/admin/support-requests' && req.method === 'GET') {
      listAdminSupportRequests(req, url, res);
      return;
    }
    const supportAttachmentMatch = url.pathname.match(/^\/api\/admin\/support-requests\/(zg_[a-z0-9]+_[a-f0-9]{10})\/attachments\/(att_[a-f0-9]{16})$/);
    if (supportAttachmentMatch && (req.method === 'GET' || req.method === 'HEAD')) {
      await serveSupportAttachment(req, res, supportAttachmentMatch[1], supportAttachmentMatch[2]);
      return;
    }
    const supportRequestMatch = url.pathname.match(/^\/api\/admin\/support-requests\/(zg_[a-z0-9]+_[a-f0-9]{10})$/);
    if (supportRequestMatch && req.method === 'PATCH') {
      await updateSupportRequest(req, supportRequestMatch[1], res);
      return;
    }
    const adminOrderMatch = url.pathname.match(/^\/api\/admin\/orders\/(cs_(?:test|live)_[A-Za-z0-9]+)$/);
    if (adminOrderMatch && req.method === 'PATCH') {
      await updateAdminOrder(req, adminOrderMatch[1], res);
      return;
    }
    if (url.pathname === '/api/support-requests' && req.method === 'POST') {
      await submitSupportRequest(req, res);
      return;
    }
    if (url.pathname === '/api/stripe/webhook' && req.method === 'POST') {
      await handleWebhook(req, res);
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      throw new HttpError(404, 'Nie znaleziono punktu API.', 'not_found');
    }
    if (url.pathname.startsWith('/media/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        throw new HttpError(405, 'Ta metoda nie jest dostępna.', 'method_not_allowed');
      }
      await serveHomepageMedia(url.pathname, req, res);
      return;
    }
    if (url.pathname.startsWith('/size-guide-media/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        throw new HttpError(405, 'Ta metoda nie jest dostępna.', 'method_not_allowed');
      }
      await serveSizeGuideMedia(url.pathname, req, res);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      throw new HttpError(405, 'Ta metoda nie jest dostępna.', 'method_not_allowed');
    }
    serveStatic(url.pathname, res);
  } catch (error) {
    sendError(res, error);
  }
}

export default async function vercelHandler(req, res) {
  restoreVercelRequestPath(req);
  setSecurityHeaders(res);
  if (!hasPersistentDatabase() && requestNeedsPersistentDatabase(req)) {
    sendJson(res, 503, {
      error: 'persistent_storage_required',
      message: 'Ta funkcja wymaga podłączonej trwałej bazy danych. Sklep nie zapisze zamówienia ani zgłoszenia do pamięci tymczasowej.',
    });
    return;
  }

  if (!hasPersistentDatabase() || !requestUsesDatabase(req)) {
    await handleRequest(req, res);
    return;
  }

  const staged = createDeferredResponse(res);
  try {
    await withDatabaseRequest(async () => {
      await handleRequest(req, staged);
      if (String(req.url || '').includes('/api/')) await processEmailOutbox();
    });
    staged.commit();
  } catch (error) {
    staged.discard();
    if (error instanceof DatabaseUnavailableError) {
      sendJson(res, 503, {
        error: 'persistent_storage_unavailable',
        message: 'Trwała baza danych jest chwilowo niedostępna. Nie zapisano zamówienia ani zgłoszenia.',
      });
      return;
    }
    console.error('Vercel request failed:', error?.message || 'unknown error');
    sendJson(res, 500, { error: 'internal_error', message: 'Wystąpił błąd serwera. Spróbuj ponownie później.' });
  }
}

if (!IS_VERCEL) {
  const server = createServer((req, res) => {
    handleRequest(req, res).catch((error) => sendError(res, error));
  });

  server.listen(PORT, process.env.HOST || '127.0.0.1', async () => {
    if (process.env.NODE_ENV !== 'production' && /^(?:sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY || '')) {
      console.info(process.env.ALLOW_LIVE_STRIPE_KEY_IN_DEVELOPMENT === 'true'
        ? 'Stripe live dopuszczony lokalnie na wyraźne żądanie; checkout nadal wymaga HTTPS i pełnej gotowości.'
        : 'Lokalny serwer ignoruje klucz Stripe live.');
    }
    console.info(`Sklep działa na ${PUBLIC_SITE_URL}`);
    console.info('Dane sklepu są zapisywane w lokalnej bazie SQLite.');
    if (!checkoutReadiness().catalogReady) console.info('Oferta jest nieaktywna — sprawdź lokalną konfigurację sklepu.');
    if (!smtpReady(storeInfo)) console.info('E-maile transakcyjne oczekują na konfigurację SMTP.');
    processEmailOutbox().catch((error) => console.error('Nie udało się uruchomić kolejki e-mail:', error?.message || 'unknown_error'));
    try { await runRetentionCleanup(); } catch (error) { console.error('Automatyczne czyszczenie danych nie powiodło się:', error?.message || 'unknown_error'); }
  });

  const emailWorkerIntervalMs = process.env.NODE_ENV === 'test' ? 50 : 15_000;
  const emailWorkerTimer = setInterval(() => {
    processEmailOutbox().catch((error) => console.error('Błąd kolejki e-mail:', error?.message || 'unknown_error'));
  }, emailWorkerIntervalMs);
  emailWorkerTimer.unref();
  const retentionTimer = setInterval(() => {
    runRetentionCleanup().catch((error) => console.error('Automatyczne czyszczenie danych nie powiodło się:', error?.message || 'unknown_error'));
  }, RETENTION_INTERVAL_MS);
  retentionTimer.unref();
}
