Warning: truncated output (original token count: 34527)
Total output lines: 3028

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
};
const deliveryCountryCount = Object.keys(deliveryConfig.countries || {}).length;
const deliveryMethodSummaries = (Array.isArray(deliveryConfig.methods) ? deliveryConfig.methods : [])
  .filter((method) => method && Array.isArray(method.countries))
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
  if (!dpdPickupVerificationReady()) {
    throw new HttpError(503, 'Punkty DPD Pickup nie są jeszcze skonfigurowane.', 'dpd_pickup_not_ready');
  }
  const method = deliveryConfig.methods.find((candidate) => candidate.id === 'dpd-pickup');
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
  if (typeof payload.access_token !== 'string' || !payload.access_token || !Number.isFinite(Number(payload.expires_i…24527 tokens truncated…ductSchema = {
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
