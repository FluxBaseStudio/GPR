import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createTlsServer } from 'node:tls';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import test from 'node:test';

const sourceRoot = path.resolve(import.meta.dirname, '..');
const stripeKey = 'sk_test_localfixtureonly';
const webhookSecret = 'whsec_localfixtureonly';
const smtpPassword = 'fixture_smtp_password';
const adminUsername = 'GiftPrint';
const adminPassword = 'TestPass10';
const adminTotpSecret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

function currentTotpCode(encodedSecret, time = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const decoded = [];
  let accumulator = 0;
  let bits = 0;
  for (const character of encodedSecret) {
    accumulator = (accumulator << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      decoded.push((accumulator >> bits) & 0xff);
      accumulator &= (1 << bits) - 1;
    }
  }
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(Math.floor(time / 30_000)));
  const digest = createHmac('sha1', Buffer.from(decoded)).update(counterBuffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function closeServer(server) {
  if (!server?.listening) return;
  await new Promise((resolve) => server.close(() => resolve()));
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 1500);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
  if (child.exitCode === null) child.kill('SIGKILL');
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksumInput = Buffer.concat([typeBytes, data]);
  let checksum = 0xffffffff;
  for (const byte of checksumInput) {
    checksum ^= byte;
    for (let bit = 0; bit < 8; bit += 1) checksum = (checksum >>> 1) ^ (0xedb88320 & -(checksum & 1));
  }
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE((checksum ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, checksumInput, crc]);
}

function onePixelPng() {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    signature,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.from([0, 0, 0, 0, 0]))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function waitFor(check, message, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(message + (lastError ? ': ' + lastError.message : ''));
}

async function expectJson(response, status = 200) {
  const text = await response.text();
  assert.equal(response.status, status, text);
  return text ? JSON.parse(text) : null;
}

test('support API rejects customer data until legal information is approved', { timeout: 20_000 }, async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'rgp-support-gate-'));
  const appPort = await freePort();
  const baseUrl = `http://127.0.0.1:${appPort}`;
  let child;

  try {
    await cp(path.join(sourceRoot, 'server.js'), path.join(tempRoot, 'server.js'));
    await cp(path.join(sourceRoot, 'database.js'), path.join(tempRoot, 'database.js'));
    await cp(path.join(sourceRoot, 'mail.js'), path.join(tempRoot, 'mail.js'));
    await cp(path.join(sourceRoot, 'email-templates.js'), path.join(tempRoot, 'email-templates.js'));
    await writeFile(path.join(tempRoot, 'package.json'), JSON.stringify({ type: 'module' }));
    await cp(path.join(sourceRoot, 'config'), path.join(tempRoot, 'config'), { recursive: true });
    await cp(path.join(sourceRoot, 'public'), path.join(tempRoot, 'public'), { recursive: true });

    child = spawn(process.execPath, ['server.js'], {
      cwd: tempRoot,
      env: {
        PATH: process.env.PATH,
        HOME: tempRoot,
        TMPDIR: tempRoot,
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(appPort),
        PUBLIC_SITE_URL: baseUrl,
        LEGAL_INFO_APPROVED: 'false',
        CHECKOUT_ENABLED: 'false',
        ADMIN_USERNAME: 'GiftPrint',
        ADMIN_PASSWORD: 'TestAdminPass10',
        ADMIN_TOTP_SECRET: 'not-a-valid-base32-secret',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const ready = await waitFor(async () => {
      const response = await fetch(baseUrl + '/api/store-info');
      return response.ok ? response : null;
    }, 'Aplikacja z blokadą formularza nie uruchomiła się');
    const readiness = await ready.json();
    assert.equal(readiness.readiness.legalInfoReady, false);
    assert.equal(readiness.readiness.checkoutReady, false);
    assert.deepEqual(Object.keys(readiness.readiness).sort(), ['checkoutReady', 'legalInfoReady']);
    assert.equal('adminSecurityReady' in readiness.readiness, false, 'Public readiness must not expose administrator security setup.');
    const adminSessionResponse = await fetch(baseUrl + '/api/admin/session');
    const adminSession = await adminSessionResponse.json();
    assert.equal(adminSession.mfaRequired, true);
    assert.equal(adminSession.mfaConfigured, false);
    assert.equal(adminSession.configured, false, 'Invalid TOTP configuration must keep the admin setup locked.');

    const response = await fetch(baseUrl + '/api/support-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ name: 'Nie zapisuj danych przed zgodą' }),
    });
    const payload = await expectJson(response, 503);
    assert.equal(payload.error, 'support_form_not_configured');
    await assert.rejects(readFile(path.join(tempRoot, 'data', 'support-requests.json')));
    await assert.rejects(readFile(path.join(tempRoot, 'data', 'email-outbox.json')));
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('isolated checkout, order management, support upload, and transactional email flow', { timeout: 60_000 }, async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'rgp-e2e-'));
  const certPath = path.join(tempRoot, 'smtp-cert.pem');
  const keyPath = path.join(tempRoot, 'smtp-key.pem');
  const smtpMessages = [];
  const stripeErrors = [];
  const carrierErrors = [];
  const carrierRequests = [];
  let releaseFirstSmtpMessage;
  const firstSmtpMessageRelease = new Promise((resolve) => { releaseFirstSmtpMessage = resolve; });
  let capturedCheckoutForm = null;
  let capturedMetadata = {};
  const capturedCheckoutForms = [];
  const metadataBySession = new Map();
  let checkoutCounter = 0;
  let child;
  let stripeServer;
  let carrierServer;
  let smtpServer;

  try {
    await cp(path.join(sourceRoot, 'server.js'), path.join(tempRoot, 'server.js'));
    await cp(path.join(sourceRoot, 'database.js'), path.join(tempRoot, 'database.js'));
    await cp(path.join(sourceRoot, 'mail.js'), path.join(tempRoot, 'mail.js'));
    await cp(path.join(sourceRoot, 'email-templates.js'), path.join(tempRoot, 'email-templates.js'));
    await cp(path.join(sourceRoot, 'package.json'), path.join(tempRoot, 'package.json'));
    await cp(path.join(sourceRoot, 'config'), path.join(tempRoot, 'config'), { recursive: true });
    await cp(path.join(sourceRoot, 'public'), path.join(tempRoot, 'public'), { recursive: true });
    await writeFile(path.join(tempRoot, 'package.json'), JSON.stringify({ type: 'module' }));

    const storeInfoPath = path.join(tempRoot, 'config', 'store-info.json');
    const storeInfo = JSON.parse(await readFile(storeInfoPath, 'utf8'));
    storeInfo.registrationCourt = 'Testowy sąd rejestrowy — wyłącznie fixture E2E';
    storeInfo.shareCapital = '100 zł — wyłącznie fixture E2E';
    storeInfo.corporateGroupDisclosure = 'Nie dotyczy — wyłącznie fixture E2E';
    storeInfo.terms = 'Warunki testowe używane wyłącznie w izolowanym teście lokalnym.';
    storeInfo.privacy = 'Informacja testowa o prywatności używana wyłącznie w izolowanym teście lokalnym.';
    await writeFile(storeInfoPath, JSON.stringify(storeInfo, null, 2));

    const certResult = spawnSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', certPath,
      '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ], { encoding: 'utf8' });
    assert.equal(certResult.status, 0, certResult.stderr || 'Nie udało się przygotować lokalnego certyfikatu SMTP.');

    const stripePort = await freePort();
    const appPort = await freePort();
    const smtpPort = await freePort();
    const baseUrl = 'http://127.0.0.1:' + appPort;
    const product = {
      id: 'prod_e2e',
      active: true,
      name: 'Spodnie testowe',
      description: 'Produkt testowy <script>alert(1)</script> do odizolowanego testu lokalnego.',
      images: ['https://cdn.example.test/spodnie-testowe.jpg'],
      metadata: { department: 'men', category: 'pants', display_name: 'Spodnie & testowe' },
      default_price: {
        id: 'price_e2e',
        active: true,
        type: 'one_time',
        billing_scheme: 'per_unit',
        unit_amount: 1999,
        currency: 'pln',
        metadata: { size: 'M' },
      },
    };
    const price = { ...product.default_price, product };
    const blockedPrice = {
      ...price,
      id: 'price_1UluxmR5UEDuXAA6Z3snx464',
      unit_amount: 100,
      metadata: { size: '3XL' },
    };
    const unpricedProduct = {
      id: 'prod_without_price',
      active: true,
      name: 'Produkt bez aktywnej ceny',
      description: 'Pozycja testowa, która nie powinna trafić do sklepu.',
      metadata: { department: 'men', category: 'pants', display_name: 'Produkt bez aktywnej ceny' },
      default_price: null,
    };
    const sweaterProduct = {
      id: 'prod_sweater',
      active: true,
      name: 'Sweter świąteczny testowy',
      description: 'Pozycja testowa do sprawdzenia kategorii swetrów.',
      images: ['https://cdn.example.test/sweter-testowy.jpg'],
      metadata: { department: 'women', category: 'sweaters', display_name: 'Sweter świąteczny testowy' },
      default_price: {
        id: 'price_sweater',
        active: true,
        type: 'one_time',
        billing_scheme: 'per_unit',
        unit_amount: 4999,
        currency: 'pln',
        metadata: { size: 'M' },
      },
    };
    const sessionId = 'cs_test_e2e123';
    const stripeSessionsByIdempotencyKey = new Map();
    const stripeSession = () => ({
      id: sessionId,
      status: 'complete',
      payment_status: 'paid',
      amount_total: 24488,
      currency: 'pln',
      created: Math.floor(Date.now() / 1000),
      payment_intent: 'pi_test_e2e1',
      metadata: metadataBySession.get(sessionId) || {},
      customer_details: {
        name: 'Jan Kowalski',
        business_name: '',
        email: 'buyer@example.test',
        phone: '+48111222333',
        address: { line1: 'Testowa 1', city: 'Łódź', postal_code: '90-001', country: 'PL' },
        tax_ids: [],
      },
      shipping_details: {
        name: 'Jan Kowalski',
        phone: '+48111222333',
        address: { line1: 'Testowa 1', city: 'Łódź', postal_code: '90-001', country: 'PL' },
      },
      shipping_cost: {
        amount_total: 2499,
        shipping_rate: { id: 'shr_e2e', display_name: 'DPD · kurier' },
      },
      invoice: null,
    });

    stripeServer = createHttpServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString('utf8');
      const requestUrl = new URL(req.url, 'http://stripe.test');
      if (req.headers.authorization !== 'Basic ' + Buffer.from(stripeKey + ':').toString('base64')) {
        stripeErrors.push('Unexpected Stripe authorization.');
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { type: 'authentication_error' } }));
        return;
      }
      if (req.method === 'GET' && requestUrl.pathname === '/v1/products/prod_e2e') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(product));
        return;
      }
      if (req.method === 'GET' && requestUrl.pathname === '/v1/products') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [unpricedProduct, product, sweaterProduct], has_more: false }));
        return;
      }
      if (req.method === 'GET' && requestUrl.pathname === '/v1/prices' && requestUrl.searchParams.get('product') === 'prod_e2e') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [price] }));
        return;
      }
      if (req.method === 'GET' && requestUrl.pathname === '/v1/prices/price_e2e') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(price));
        return;
      }
      if (req.method === 'GET' && requestUrl.pathname === '/v1/prices/price_1UluxmR5UEDuXAA6Z3snx464') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(blockedPrice));
        return;
      }
      if (req.method === 'POST' && requestUrl.pathname === '/v1/checkout/sessions') {
        const idempotencyKey = req.headers['idempotency-key'];
        if (!/^[a-f0-9]{32}$/i.test(idempotencyKey || '')) {
          stripeErrors.push('Missing or invalid Stripe idempotency key.');
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { type: 'invalid_request_error' } }));
          return;
        }
        if (stripeSessionsByIdempotencyKey.has(idempotencyKey)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(stripeSessionsByIdempotencyKey.get(idempotencyKey)));
          return;
        }
        capturedCheckoutForm = new URLSearchParams(body);
        capturedMetadata = {};
        for (const [key, value] of capturedCheckoutForm) {
          const metadataMatch = key.match(/^metadata\[([^\]]+)\]$/);
          if (metadataMatch) capturedMetadata[metadataMatch[1]] = value;
        }
        const currentSessionId = checkoutCounter === 0 ? sessionId : 'cs_test_extra' + checkoutCounter;
        metadataBySession.set(currentSessionId, { ...capturedMetadata });
        capturedCheckoutForms.push({ id: currentSessionId, form: capturedCheckoutForm, metadata: { ...capturedMetadata } });
        checkoutCounter += 1;
        const createdSession = { id: currentSessionId, url: 'https://checkout.stripe.com/c/pay/' + currentSessionId };
        stripeSessionsByIdempotencyKey.set(idempotencyKey, createdSession);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(createdSession));
        return;
      }
      if (req.method === 'GET' && requestUrl.pathname === '/v1/checkout/sessions/' + sessionId) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(stripeSession()));
        return;
      }
      if (req.method === 'GET' && requestUrl.pathname === '/v1/checkout/sessions/' + sessionId + '/line_items') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          data: [{
            id: 'li_e2e',
            description: 'Spodnie testowe',
            quantity: 11,
            amount_total: 21989,
            currency: 'pln',
            price,
          }],
        }));
        return;
      }
      stripeErrors.push(req.method + ' ' + requestUrl.pathname);
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { type: 'not_found' } }));
    });
    await new Promise((resolve, reject) => {
      stripeServer.once('error', reject);
      stripeServer.listen(stripePort, '127.0.0.1', resolve);
    });

    const inpostPoint = {
      id: 'PL_TEST01',
      country: 'PL',
      capabilities: ['PARCEL_COLLECT'],
      type: 'APM',
      displayName: 'Punkt InPost testowy',
      address: { street: 'Testowa', buildingNumber: '1', city: 'Łódź', postalCode: '90-001', country: 'PL' },
    };
    const dpdPoint = {
      pudoId: 'PUDO_PL_01',
      country: 'POL',
      active: true,
      servicePudo: '100',
      name: 'Punkt DPD testowy',
      partner: 'DPD',
      address1: 'Testowa 2',
      city: 'Łódź',
      zipCode: '90-002',
    };
    carrierServer = createHttpServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString('utf8');
      const requestUrl = new URL(req.url, 'http://carriers.test');
      carrierRequests.push({ method: req.method, pathname: requestUrl.pathname, searchParams: requestUrl.searchParams, body });
      const sendJson = (value, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(value));
      };
      if (requestUrl.pathname === '/oauth2/token' && req.method === 'POST') {
        const form = new URLSearchParams(body);
        if (form.get('client_id') !== 'fixture_client_id' || form.get('client_secret') !== 'fixture_client_secret') {
          carrierErrors.push('Invalid InPost fixture credentials.');
          sendJson({ error: 'invalid_client' }, 401);
          return;
        }
        sendJson({ access_token: 'fixture_inpost_access_token', expires_in: 300 });
        return;
      }
      if (requestUrl.pathname === '/location/v1/points/PL_TEST01' && req.method === 'GET') {
        if (req.headers.authorization !== 'Bearer fixture_inpost_access_token') carrierErrors.push('Missing InPost bearer token.');
        sendJson(inpostPoint);
        return;
      }
      if (requestUrl.pathname === '/api/v2/pudo/list/byaddress' && req.method === 'GET') {
        if (requestUrl.searchParams.get('key') !== 'fixture_dpd_key') carrierErrors.push('Missing DPD fixture key.');
        sendJson({ pudoItems: [dpdPoint] });
        return;
      }
      if (requestUrl.pathname === '/api/v2/pudo/list/byshortcut' && req.method === 'GET') {
        if (requestUrl.searchParams.get('key') !== 'fixture_dpd_key' || requestUrl.searchParams.get('pudoId') !== dpdPoint.pudoId) {
          carrierErrors.push('DPD point revalidation did not contain the expected point and key.');
        }
        sendJson({ pudoItems: [dpdPoint] });
        return;
      }
      carrierErrors.push(req.method + ' ' + requestUrl.pathname);
      sendJson({ errors: ['not_found'] }, 404);
    });
    const carrierPort = await freePort();
    await new Promise((resolve, reject) => {
      carrierServer.once('error', reject);
      carrierServer.listen(carrierPort, '127.0.0.1', resolve);
    });

    const tlsOptions = {
      key: await readFile(keyPath),
      cert: await readFile(certPath),
    };
    smtpServer = createTlsServer(tlsOptions, (socket) => {
      let buffer = '';
      let receivingData = false;
      socket.write('220 local.test ESMTP ready\r\n');
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        while (true) {
          if (receivingData) {
            const end = buffer.indexOf('\r\n.\r\n');
            if (end < 0) return;
            smtpMessages.push(buffer.slice(0, end));
            buffer = buffer.slice(end + 5);
            receivingData = false;
            if (smtpMessages.length === 1) {
              firstSmtpMessageRelease.then(() => socket.write('250 2.0.0 queued locally\r\n'));
            } else {
              socket.write('250 2.0.0 queued locally\r\n');
            }
            continue;
          }
          const lineEnd = buffer.indexOf('\r\n');
          if (lineEnd < 0) return;
          const line = buffer.slice(0, lineEnd);
          buffer = buffer.slice(lineEnd + 2);
          if (line.startsWith('EHLO ')) socket.write('250-local.test\r\n250 AUTH PLAIN\r\n');
          else if (line.startsWith('AUTH PLAIN ')) {
            const decoded = Buffer.from(line.slice('AUTH PLAIN '.length), 'base64').toString('utf8');
            if (decoded !== '\u0000kontakt@rude-gp.pl\u0000' + smtpPassword) socket.write('535 5.7.8 authentication failed\r\n');
            else socket.write('235 2.7.0 authenticated\r\n');
          } else if (line.startsWith('MAIL FROM:')) socket.write('250 2.1.0 sender ok\r\n');
          else if (line.startsWith('RCPT TO:')) socket.write('250 2.1.5 recipient ok\r\n');
          else if (line === 'DATA') {
            receivingData = true;
            socket.write('354 end with dot\r\n');
          } else if (line === 'QUIT') socket.write('221 2.0.0 bye\r\n');
          else socket.write('250 ok\r\n');
        }
      });
    });
    await new Promise((resolve, reject) => {
      smtpServer.once('error', reject);
      smtpServer.listen(smtpPort, 'localhost', resolve);
    });

    const appEnvironment = {
      PATH: process.env.PATH,
      HOME: tempRoot,
      TMPDIR: tempRoot,
      NODE_ENV: 'test',
      NODE_EXTRA_CA_CERTS: certPath,
      TRUSTED_PROXY_IPS: '127.0.0.1',
      PORT: String(appPort),
      PUBLIC_SITE_URL: baseUrl,
      STRIPE_SECRET_KEY: stripeKey,
      TEST_STRIPE_API_BASE_URL: 'http://127.0.0.1:' + stripePort + '/v1',
      STRIPE_WEBHOOK_SECRET: webhookSecret,
      CHECKOUT_ENABLED: 'true',
      LEGAL_INFO_APPROVED: 'true',
      TAX_CONFIGURATION_CONFIRMED: 'true',
      CUSTOMS_EXPORT_CONFIRMED: 'true',
      DATA_HANDLING_CONFIRMED: 'true',
      BACKUP_CONFIGURATION_CONFIRMED: 'true',
      INPOST_GEOWIDGET_TOKEN: 'fixture_geowidget_token',
      INPOST_API_ENV: 'stage',
      INPOST_API_CLIENT_ID: 'fixture_client_id',
      INPOST_API_CLIENT_SECRET: 'fixture_client_secret',
      INPOST_API_SCOPE: 'openid api:points:read',
      DPD_PICKUP_API_KEY: 'fixture_dpd_key',
      TEST_INPOST_API_BASE_URL: 'http://127.0.0.1:' + carrierPort,
      TEST_DPD_PICKUP_API_BASE_URL: 'http://127.0.0.1:' + carrierPort,
      ADMIN_USERNAME: adminUsername,
      ADMIN_PASSWORD: adminPassword,
      ADMIN_TOTP_SECRET: adminTotpSecret,
      SMTP_HOST: 'localhost',
      SMTP_PORT: String(smtpPort),
      SMTP_USERNAME: 'kontakt@rude-gp.pl',
      SMTP_PASSWORD: smtpPassword,
      EMAIL_FROM: 'kontakt@rude-gp.pl',
      EMAIL_FROM_NAME: 'Rude Gift Print test',
      EMAIL_REPLY_TO: 'kontakt@rude-gp.pl',
    };
    let childOutput = '';
    const startApp = () => {
      const app = spawn(process.execPath, ['server.js'], {
        cwd: tempRoot,
        env: appEnvironment,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      app.stdout.setEncoding('utf8').on('data', (chunk) => { childOutput += chunk; });
      app.stderr.setEncoding('utf8').on('data', (chunk) => { childOutput += chunk; });
      app.on('exit', (code, signal) => {
        if (!app.killed) childOutput += '\n[server exited ' + code + ' ' + signal + ']';
      });
      return app;
    };
    const readReadiness = async (errorMessage) => {
      const response = await waitFor(async () => {
        const result = await fetch(baseUrl + '/api/store-info');
        return result.ok ? result : null;
      }, errorMessage);
      return response.json();
    };

    appEnvironment.DATA_HANDLING_CONFIRMED = 'false';
    child = startApp();
    const withoutDataHandling = await readReadiness('Aplikacja nie uruchomiła się bez potwierdzenia retencji.');
    assert.equal(withoutDataHandling.readiness.checkoutReady, false, 'Checkout must remain blocked until retention and data processors are confirmed.');

    await stopChild(child);
    appEnvironment.DATA_HANDLING_CONFIRMED = 'true';
    appEnvironment.CUSTOMS_EXPORT_CONFIRMED = 'false';
    child = startApp();
    const withoutCustoms = await readReadiness('Aplikacja nie uruchomiła się bez potwierdzenia odprawy.');
    assert.equal(withoutCustoms.readiness.checkoutReady, false, 'Checkout must remain blocked until export procedures are confirmed.');

    await stopChild(child);
    appEnvironment.CUSTOMS_EXPORT_CONFIRMED = 'true';
    appEnvironment.BACKUP_CONFIGURATION_CONFIRMED = 'false';
    appEnvironment.INPOST_GEOWIDGET_TOKEN = '';
    appEnvironment.INPOST_API_CLIENT_ID = '';
    appEnvironment.INPOST_API_CLIENT_SECRET = '';
    appEnvironment.DPD_PICKUP_API_KEY = '';
    child = startApp();
    const withoutPickupCredentials = await readReadiness('Aplikacja nie uruchomiła się bez danych API punktów odbioru.');
    assert.equal(withoutPickupCredentials.readiness.checkoutReady, true, 'Missing pickup-point credentials and an unconfirmed backup must not block checkout when courier delivery and persistent storage are available.');
    assert.deepEqual(Object.keys(withoutPickupCredentials.readiness).sort(), ['checkoutReady', 'legalInfoReady']);
    const polandOptionsWithoutPickupKeys = withoutPickupCredentials.delivery.optionsByCountry.PL;
    assert.deepEqual(polandOptionsWithoutPickupKeys.map((option) => option.id), ['dhl-ecommerce']);
    assert.equal(withoutPickupCredentials.readiness.checkoutReady, true, 'DHL checkout must remain available without DPD and InPost credentials.');

    await stopChild(child);
    appEnvironment.INPOST_GEOWIDGET_TOKEN = 'fixture_geowidget_token';
    appEnvironment.INPOST_API_CLIENT_ID = 'fixture_client_id';
    appEnvironment.INPOST_API_CLIENT_SECRET = 'fixture_client_secret';
    appEnvironment.DPD_PICKUP_API_KEY = 'fixture_dpd_key';
    child = startApp();

    const request = (method, route, body, cookie, forwardedFor, extraHeaders = {}) => fetch(baseUrl + route, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json', Origin: baseUrl }),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(forwardedFor ? { 'X-Forwarded-For': forwardedFor } : {}),
        ...extraHeaders,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

    const readiness = await readReadiness('Aplikacja testowa nie uruchomiła się');
    assert.equal(readiness.readiness.checkoutReady, true, JSON.stringify(readiness.readiness));
    assert.deepEqual(Object.keys(readiness.readiness).sort(), ['checkoutReady', 'legalInfoReady']);
    assert.match(readiness.storeInfo.deliveryCountries, /29 kierunków europejskich/);
    assert.doesNotMatch(readiness.storeInfo.deliveryCountries, /DPD|InPost/);
    assert.match(readiness.storeInfo.deliveryMethods, /DHL eCommerce/);
    assert.match(readiness.storeInfo.deliveryMethods, /tymczasowo wyłączone/);
    assert.equal(Object.keys(readiness.delivery.countries).length, 29);
    for (const [country, options] of Object.entries(readiness.delivery.optionsByCountry)) {
      assert.equal(readiness.delivery.countries[country] !== undefined, true);
      assert.deepEqual(options.map((option) => option.id), ['dhl-ecommerce']);
    }
    assert.equal(readiness.delivery.countries.BA, undefined);
    assert.equal(readiness.delivery.countries.NO, undefined);
    assert.equal(readiness.delivery.countries.RS, undefined);
    for (const unsupportedCountry of ['GG', 'IM', 'JE', 'LI', 'UA']) {
      assert.equal(readiness.delivery.countries[unsupportedCountry], undefined);
      assert.deepEqual(readiness.delivery.optionsByCountry[unsupportedCountry], undefined);
    }
    const dhlBulgaria = readiness.delivery.optionsByCountry.BG.find((option) => option.id === 'dhl-ecommerce');
    assert.ok(dhlBulgaria, 'DHL eCommerce must be available in Bulgaria.');
    const cartScriptResponse = await fetch(baseUrl + '/cart.js');
    const cartScript = await cartScriptResponse.text();
    assert.match(cartScript, /w koszyku nie wybierasz konkretnego punktu/);
    const seoProductResponse = await fetch(baseUrl + '/produkt?id=prod_e2e&from=%2Fsklep');
    assert.equal(seoProductResponse.status, 200);
    const seoProductHtml = await seoProductResponse.text();
    assert.match(seoProductHtml, /<title>Spodnie &amp; testowe — Rude Gift Print<\/title>/);
    assert.match(seoProductHtml, /property="og:type" content="product"/);
    assert.match(seoProductHtml, /rel="canonical" href="http:\/\/127\.0\.0\.1:\d+\/produkt\/spodnie-testowe-prod_e2e"/);
    assert.match(seoProductHtml, /og:description" content="Produkt testowy &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(seoProductHtml, /cdn\.example\.test\/spodnie-testowe\.jpg/);
    assert.match(seoProductHtml, /type="application\/ld\+json"/);
    assert.match(seoProductHtml, /"@type":"AggregateOffer"/);
    assert.match(seoProductHtml, /\\u003cscript\\u003ealert\(1\)/);
    assert.doesNotMatch(seoProductHtml, /<script>alert\(1\)/);
    assert.match(seoProductHtml, /id="productInitialData"/);
    assert.doesNotMatch(seoProductHtml, /name="robots" content="noindex, nofollow"/);
    const catalogResponse = await fetch(baseUrl + '/api/products?limit=24');
    const catalogPayload = await expectJson(catalogResponse);
    assert.deepEqual(catalogPayload.products.map((item) => item.id), ['prod_e2e', 'prod_sweater']);
    assert.equal(catalogPayload.products[0].priceActive, true);
    assert.equal(catalogPayload.products[1].category, 'sweaters');
    const sweaterCategoryResponse = await fetch(baseUrl + '/api/products?category=sweaters');
    const sweaterCategoryPayload = await expectJson(sweaterCategoryResponse);
    assert.deepEqual(sweaterCategoryPayload.products.map((item) => item.id), ['prod_sweater']);
    const failedLoginsFromFirstClient = await Promise.all(Array.from({ length: 6 }, () =>
      request('POST', '/api/admin/login', { username: 'wrong', password: 'wrong' }, null, '203.0.113.10')));
    assert.ok(failedLoginsFromFirstClient.every((response) => response.status === 401));
    const failedLoginFromSecondClient = await request(
      'POST', '/api/admin/login', { username: 'wrong', password: 'wrong' }, null, '203.0.113.11',
    );
    assert.equal(failedLoginFromSecondClient.status, 401, 'Trusted forwarded client IPs must have separate rate limits.');
    const rateLimitedLogin = await request(
      'POST', '/api/admin/login', { username: 'wrong', password: 'wrong' }, null, '203.0.113.10',
    );
    assert.equal(rateLimitedLogin.status, 429, 'Repeated login attempts from one forwarded IP must be rate limited.');
    const infoPageResponse = await fetch(baseUrl + '/informacje');
    const infoPage = await infoPageResponse.text();
    assert.equal(infoPageResponse.status, 200);
    assert.match(infoPage, /id="regulamin"/);
    assert.match(infoPage, /id="prywatnosc"/);
    const shopPageResponse = await fetch(baseUrl + '/sklep');
    const shopPage = await shopPageResponse.text();
    assert.match(shopPage, /href="\/informacje#regulamin"/);
    assert.match(shopPage, /href="\/informacje#prywatnosc"/);
    assert.match(shopPage, /Cookies i pamięć przeglądarki/);
    const privacyNoticeResponse = await fetch(baseUrl + '/site.js');
    const privacyNoticeScript = await privacyNoticeResponse.text();
    assert.equal(privacyNoticeResponse.status, 200);
    assert.match(privacyNoticeScript, /data-cookie-acknowledge/);
    assert.match(privacyNoticeScript, /data-cookie-details/);
    assert.doesNotMatch(privacyNoticeScript, /cookieAnalytics|cookieMarketing|data-cookie-accept|Akceptuj wszystkie/);
    const unauthenticatedOrders = await request('GET', '/api/admin/orders');
    assert.equal(unauthenticatedOrders.status, 401);
    const unauthenticatedHomepage = await request('GET', '/api/admin/homepage');
    assert.equal(unauthenticatedHomepage.status, 401);
    const unauthenticatedSupport = await request('GET', '/api/admin/support-requests');
    assert.equal(unauthenticatedSupport.status, 401);
    const dpdSearchResponse = await request('GET', '/api/delivery/dpd-points?country=PL&postalCode=90-001&city=Lodz');
    assert.equal((await expectJson(dpdSearchResponse, 503)).error, 'dpd_pickup_disabled');
    assert.equal(carrierRequests.length, 0, 'Disabled pickup methods must not call carrier APIs.');

    const unacceptedCheckout = await request('POST', '/api/checkout', {
      acceptedPolicies: false,
      deliveryCountry: 'PL',
      deliveryMethodId: 'dhl-ecommerce',
      items: [{ priceId: 'price_e2e', productId: 'prod_e2e', variant: 'M', quantity: 1 }],
    });
    assert.equal((await expectJson(unacceptedCheckout, 400)).error, 'policies_not_accepted');
    const invalidQuantityCheckout = await request('POST', '/api/checkout', {
      acceptedPolicies: true,
      deliveryCountry: 'PL',
      deliveryMethodId: 'dhl-ecommerce',
      items: [{ priceId: 'price_e2e', productId: 'prod_e2e', variant: 'M', quantity: 0 }],
    });
    assert.equal((await expectJson(invalidQuantityCheckout, 400)).error, 'invalid_quantity');
    const missingPickupCheckout = await request('POST', '/api/checkout', {
      acceptedPolicies: true,
      deliveryCountry: 'PL',
      deliveryMethodId: 'inpost-pickup',
      pickupPoint: null,
      items: [{ priceId: 'price_e2e', productId: 'prod_e2e', variant: 'M', quantity: 1 }],
    });
    assert.equal((await expectJson(missingPickupCheckout, 400)).error, 'invalid_delivery_option');
    const disabledDpdPickupCheckout = await request('POST', '/api/checkout', {
      acceptedPolicies: true,
      deliveryCountry: 'PL',
      deliveryMethodId: 'dpd-pickup',
      pickupPoint: { provider: 'dpd', id: 'PUDO_PL_01' },
      items: [{ priceId: 'price_e2e', productId: 'prod_e2e', variant: 'M', quantity: 1 }],
    });
    assert.equal((await expectJson(disabledDpdPickupCheckout, 400)).error, 'invalid_delivery_option');
    const underpricedVariantCheckout = await request('POST', '/api/checkout', {
      acceptedPolicies: true,
      deliveryCountry: 'PL',
      deliveryMethodId: 'dhl-ecommerce',
      items: [{ priceId: 'price_1UluxmR5UEDuXAA6Z3snx464', productId: 'prod_e2e', variant: '3XL', quantity: 1 }],
    });
    assert.equal((await expectJson(underpricedVariantCheckout, 400)).error, 'product_unavailable');
    const invoiceMissingCompanyDetails = await request('POST', '/api/checkout', {
      acceptedPolicies: true,
      invoiceRequested: true,
      invoiceType: 'company',
      invoiceBusinessName: '   ',
      invoiceTaxId: '',
      deliveryCountry: 'PL',
      deliveryMethodId: 'dhl-ecommerce',
      items: [{ priceId: 'price_e2e', productId: 'prod_e2e', variant: 'M', quantity: 1 }],
    });
    assert.equal((await expectJson(invoiceMissingCompanyDetails, 400)).error, 'invalid_invoice_details');
    assert.equal(checkoutCounter, 0, 'Invalid requests must not create Stripe Checkout sessions.');

    const checkoutAttemptKey = 'abcdef0123456789abcdef0123456789';
    const checkoutPayload = {
      acceptedPolicies: true,
      deliveryCountry: 'PL',
      deliveryMethodId: 'dhl-ecommerce',
      pickupPoint: null,
      invoiceRequested: true,
      invoiceType: 'company',
      invoiceBusinessName: 'Rude Test sp. z o.o.',
      invoiceTaxId: '1234567890',
      items: [{ priceId: 'price_e2e', productId: 'prod_e2e', variant: 'M', quantity: 11 }],
    };
    const checkoutResponse = await request('POST', '/api/checkout', checkoutPayload, undefined, undefined, { 'Idempotency-Key': checkoutAttemptKey });
    const checkout = await expectJson(checkoutResponse);
    assert.match(checkout.url, /^https:\/\/checkout\.stripe\.com\//);
    const checkoutRetryResponse = await request('POST', '/api/checkout', checkoutPayload, undefined, undefined, { 'Idempotency-Key': checkoutAttemptKey });
    const checkoutRetry = await expectJson(checkoutRetryResponse);
    assert.equal(checkoutRetry.url, checkout.url, 'Retrying a checkout attempt must reuse the same Stripe session.');
    assert.equal(checkoutCounter, 1, 'A repeated idempotency key must not create a second Stripe session.');
    assert.ok(capturedCheckoutForm, 'Stripe Checkout received no request.');
    assert.equal(capturedCheckoutForm.get('line_items[0][quantity]'), '11', 'Checkout must accept quantities above the old ten-item limit.');
    assert.equal(capturedCheckoutForm.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]'), '2499');
    assert.equal(capturedCheckoutForm.get('phone_number_collection[enabled]'), 'true');
    assert.equal(capturedCheckoutForm.get('mode'), 'payment');
    assert.equal(capturedCheckoutForm.get('customer_creation'), 'always');
    assert.equal(capturedCheckoutForm.get('billing_address_collection'), 'required');
    assert.equal(capturedCheckoutForm.get('name_collection[individual][optional]'), 'false');
    assert.equal(capturedCheckoutForm.get('name_collection[business][optional]'), 'true');
    assert.equal(capturedCheckoutForm.get('tax_id_collection[enabled]'), 'true');
    assert.equal(capturedCheckoutForm.get('invoice_creation[enabled]'), null, 'Requested invoices must not be generated automatically by Stripe.');
    assert.equal(capturedCheckoutForm.get('payment_method_collection'), null, 'Payment mode uses Stripe Checkout’s immediate payment flow by default.');
    assert.equal(capturedMetadata.policies_accepted, 'true');
    assert.equal(capturedMetadata.invoice_type, 'company');
    assert.equal(capturedMetadata.invoice_business_name, 'Rude Test sp. z o.o.');
    assert.equal(capturedMetadata.invoice_tax_id, '1234567890');
    assert.equal(capturedMetadata.item_0_variant, 'M');
    assert.equal(capturedMetadata.pickup_point_id, undefined);
    const dhlCheckoutResponse = await request('POST', '/api/checkout', {
      acceptedPolicies: true,
      deliveryCountry: 'PL',
      deliveryMethodId: 'dhl-ecommerce',
      pickupPoint: null,
      items: [{ priceId: 'price_e2e', productId: 'prod_e2e', variant: 'M', quantity: 1 }],
    });
    const dhlCheckout = await expectJson(dhlCheckoutResponse);
    assert.match(dhlCheckout.url, /^https:\/\/checkout\.stripe\.com\//);
    assert.equal(capturedCheckoutForm.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]'), '2499');
    assert.equal(capturedMetadata.pickup_point_id, undefined);
    assert.equal(capturedCheckoutForms.length, 2);
    assert.equal(carrierRequests.length, 0, 'Courier checkout must not depend on pickup-point API credentials.');

    const eventBody = JSON.stringify({
      id: 'evt_test_e2e1',
      type: 'checkout.session.completed',
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: sessionId } },
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', webhookSecret).update(timestamp + '.' + eventBody).digest('hex');
    const webhook = () => fetch(baseUrl + '/api/stripe/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=' + timestamp + ',v1=' + signature },
      body: eventBody,
    });
    const firstWebhook = await webhook();
    await expectJson(firstWebhook);
    const duplicateWebhook = await webhook();
    await expectJson(duplicateWebhook);

    const successResponse = await fetch(baseUrl + '/api/checkout-session?session_id=' + sessionId);
    const success = await expectJson(successResponse);
    assert.equal(success.paymentStatus, 'paid');
    assert.equal(success.items[0].quantity, 11);
    assert.equal(success.items[0].variant, 'M');
    assert.equal(success.shipping.amountTotal, 2499);
    assert.equal(success.delivery.methodId, 'dhl-ecommerce');
    assert.equal(success.delivery.pickupPoint, null);
    const thankYouPage = await fetch(baseUrl + '/dziekujemy?session_id=' + sessionId);
    assert.equal(thankYouPage.status, 200);
    assert.match(await thankYouPage.text(), /id="successTitle"/);
    const thankYouScript = await fetch(baseUrl + '/success.js');
    assert.equal(thankYouScript.status, 200);
    assert.match(await thankYouScript.text(), /api\/checkout-session/);

    const sessionStatusResponse = await request('GET', '/api/admin/session');
    const sessionStatus = await expectJson(sessionStatusResponse);
    assert.equal(sessionStatus.mfaRequired, true);
    assert.equal(sessionStatus.mfaConfigured, true);
    const currentTime = Date.now();
    const validTotpWindow = new Set([-2, -1, 0, 1, 2].map((step) => currentTotpCode(adminTotpSecret, currentTime + step * 30_000)));
    let incorrectTotpCode = '000000';
    while (validTotpWindow.has(incorrectTotpCode)) {
      incorrectTotpCode = String((Number(incorrectTotpCode) + 1) % 1_000_000).padStart(6, '0');
    }
    const invalidTotpLogin = await request('POST', '/api/admin/login', {
      username: adminUsername, password: adminPassword, otp: incorrectTotpCode,
    });
    assert.equal(invalidTotpLogin.status, 401, 'A valid password without a current MFA code must not create an admin session.');
    const loginResponse = await request('POST', '/api/admin/login', {
      username: adminUsername, password: adminPassword, otp: currentTotpCode(adminTotpSecret),
    });
    await expectJson(loginResponse);
    const cookieHeader = loginResponse.headers.get('set-cookie');
    assert.ok(cookieHeader, 'Admin login did not set a session cookie.');
    const cookie = cookieHeader.split(';', 1)[0];

    let orders = await (await request('GET', '/api/admin/orders', undefined, cookie)).json();
    assert.equal(orders.orders.length, 1, 'A duplicate webhook must not create a second order.');
    assert.equal(orders.orders[0].paymentStatus, 'paid');
    assert.equal(orders.orders[0].fulfillmentStatus, 'new');
    assert.equal(orders.orders[0].items[0].quantity, 11);
    assert.equal(orders.orders[0].items[0].variant, 'M');
    assert.equal(orders.orders[0].invoice.requested, true);
    assert.equal(orders.orders[0].invoice.type, 'company');
    assert.equal(orders.orders[0].invoice.issueStatus, 'manual_pending');
    assert.equal(orders.orders[0].invoice.history[0].source, 'webhook');
    assert.equal(orders.orders[0].invoice.id, '');
    assert.equal(orders.orders[0].invoice.businessName, 'Rude Test sp. z o.o.');
    assert.deepEqual(orders.orders[0].invoice.taxIds, [{ type: 'numer identyfikacji podatkowej', value: '1234567890' }]);

    await waitFor(() => smtpMessages.length === 1, 'First local email did not reach SMTP DATA.');

    const statusResponse = await request('PATCH', '/api/admin/orders/' + sessionId, { status: 'processing' }, cookie);
    const statusChange = await expectJson(statusResponse);
    assert.equal(statusChange.order.fulfillmentStatus, 'processing');
    assert.equal(statusChange.emailQueued, true);

    const invalidInvoiceStatusResponse = await request('PATCH', '/api/admin/orders/' + sessionId, {
      status: 'processing', invoiceIssueStatus: 'automatically_sent',
    }, cookie);
    assert.equal((await expectJson(invalidInvoiceStatusResponse, 400)).error, 'invalid_invoice_status');

    const invoiceSentResponse = await request('PATCH', '/api/admin/orders/' + sessionId, {
      status: 'processing', trackingNumber: '', invoiceIssueStatus: 'sent',
    }, cookie);
    const invoiceSent = await expectJson(invoiceSentResponse);
    assert.equal(invoiceSent.invoiceIssueStatusChanged, true);
    assert.equal(invoiceSent.emailQueued, false, 'A manually sent invoice must not be sent by the store email queue.');
    assert.equal(invoiceSent.order.invoice.issueStatus, 'sent');
    assert.equal(invoiceSent.order.invoice.history.at(-1).source, 'admin');

    const duplicateWebhookAfterInvoiceUpdate = await webhook();
    await expectJson(duplicateWebhookAfterInvoiceUpdate);
    const duplicatePreservedInvoice = await (await request('GET', '/api/admin/orders', undefined, cookie)).json();
    assert.equal(duplicatePreservedInvoice.orders[0].invoice.issueStatus, 'sent', 'A duplicate webhook must preserve the employee invoice status.');

    const image = onePixelPng();
    const homepageUpload = await request('POST', '/api/admin/homepage/images', {
      imageData: `data:image/png;base64,${image.toString('base64')}`,
    }, cookie);
    const uploadedHomepageImage = await expectJson(homepageUpload, 201);
    assert.match(uploadedHomepageImage.image, /^\/media\/[a-f0-9]{32}\.png$/);
    const uploadedImageResponse = await request('GET', uploadedHomepageImage.image);
    assert.equal(uploadedImageResponse.status, 200);
    assert.match(uploadedImageResponse.headers.get('content-type'), /^image\/png/);
    assert.deepEqual(Buffer.from(await uploadedImageResponse.arrayBuffer()), image);

    const orphanImagePath = path.join(tempRoot, 'data', 'homepage-media', `${'a'.repeat(32)}.png`);
    const orphanTimestamp = new Date(Date.now() - 31 * 24 * 60 * 60_000);
    await writeFile(orphanImagePath, image);
    await utimes(orphanImagePath, orphanTimestamp, orphanTimestamp);

    const originalHomepageResponse = await request('GET', '/api/admin/homepage', undefined, cookie);
    const originalHomepage = await expectJson(originalHomepageResponse);
    const homepageSaveResponse = await request('PUT', '/api/admin/homepage', {
      intervalMs: 5000,
      slides: [{
        ...originalHomepage.homepage.slides[0],
        id: 'e2e-home-slide',
        eyebrow: 'RUDE GIFT PRINT / TEST',
        title: 'Slajd testowy zapisany z panelu',
        image: uploadedHomepageImage.image,
        imageAlt: 'Testowe zdjęcie slajdu',
        buttonText: 'Odkryj sklep',
        buttonHref: '/sklep',
      }],
    }, cookie);
    const savedHomepage = await expectJson(homepageSaveResponse);
    assert.equal(savedHomepage.homepage.intervalMs, 5000);
    assert.equal(savedHomepage.homepage.slides[0].title, 'Slajd testowy zapisany z panelu');
    const publicHomepageResponse = await request('GET', '/api/homepage');
    const publicHomepage = await expectJson(publicHomepageResponse);
    assert.equal(publicHomepage.homepage.slides[0].image, uploadedHomepageImage.image);
    await assert.rejects(readFile(orphanImagePath), { code: 'ENOENT' });
    const retainedImageResponse = await request('GET', uploadedHomepageImage.image);
    assert.equal(retainedImageResponse.status, 200);

    const supportResponse = await request('POST', '/api/support-requests', {
      type: 'return',
      name: 'Jan Kowalski',
      email: 'buyer@example.test',
      phone: '+48111222333',
      orderNumber: sessionId,
      productDetails: 'Spodnie testowe, wariant M, 11 szt.',
      message: 'Proszę o rozpoczęcie procedury zwrotu testowego.',
      privacyAcknowledged: true,
      attachments: [{ name: 'zdjecie-test.png', contentType: 'image/png', data: image.toString('base64') }],
    });
    const supportCreated = await expectJson(supportResponse, 201);
    assert.equal(supportCreated.accepted, true);
    assert.equal(supportCreated.confirmationEmailQueued, true);

    const supportListResponse = await request('GET', '/api/admin/support-requests', undefined, cookie);
    const supportList = await expectJson(supportListResponse);
    assert.equal(supportList.requests.length, 1);
    assert.equal(supportList.requests[0].id, supportCreated.requestId);
    assert.equal(supportList.requests[0].attachments.length, 1);
    const attachmentId = supportList.requests[0].attachments[0].id;
    const attachmentPath = '/api/admin/support-requests/' + supportCreated.requestId + '/attachments/' + attachmentId;
    const forbiddenImage = await fetch(baseUrl + attachmentPath);
    assert.equal(forbiddenImage.status, 401, 'Customer attachments must stay private without admin authentication.');
    const imageResponse = await request('GET', attachmentPath, undefined, cookie);
    const imageBytes = Buffer.from(await imageResponse.arrayBuffer());
    assert.equal(imageResponse.status, 200, imageBytes.toString('utf8'));
    assert.equal(imageResponse.headers.get('content-type'), 'image/png');
    assert.deepEqual(imageBytes, image);

    const supportStatusResponse = await request('PATCH', '/api/admin/support-requests/' + supportCreated.requestId, { status: 'in_progress' }, cookie);
    assert.equal((await expectJson(supportStatusResponse)).request.status, 'in_progress');
    releaseFirstSmtpMessage();

    let emailPollingSnapshot = '';
    try {
      await waitFor(async () => {
        const ordersResponse = await request('GET', '/api/admin/orders', undefined, cookie);
        const supportResponse = await request('GET', '/api/admin/support-requests', undefined, cookie);
        const currentOrders = await ordersResponse.json().catch(() => ({}));
        const currentSupport = await supportResponse.json().catch(() => ({}));
        const orderNotifications = currentOrders.orders?.[0]?.emailNotifications || [];
        const supportNotifications = currentSupport.requests?.[0]?.emailNotifications || [];
        const sentOrderEmails = orderNotifications.filter((item) => item.status === 'sent').length;
        const sentSupportEmails = supportNotifications.filter((item) => item.status === 'sent').length;
        emailPollingSnapshot = JSON.stringify({
          orderHttp: ordersResponse.status,
          supportHttp: supportResponse.status,
          orderNotifications,
          supportNotifications,
          smtpMessages: smtpMessages.length,
        });
        return sentOrderEmails >= 2 && sentSupportEmails >= 1 && smtpMessages.length >= 3;
      }, 'Local SMTP did not receive all three transaction emails.', 15000);
    } catch (error) {
      error.message += '\nEmail delivery snapshot: ' + emailPollingSnapshot;
      throw error;
    }

    orders = await (await request('GET', '/api/admin/orders', undefined, cookie)).json();
    const sentOrderEmails = orders.orders[0].emailNotifications.filter((item) => item.status === 'sent');
    assert.equal(sentOrderEmails.length, 2, 'Receipt and status-change emails should each send once despite duplicate webhooks.');
    assert.equal(orders.orders[0].invoice.issueStatus, 'sent');
    const finalSupport = await (await request('GET', '/api/admin/support-requests', undefined, cookie)).json();
    assert.equal(finalSupport.requests[0].status, 'in_progress');
    assert.equal(finalSupport.requests[0].emailNotifications.filter((item) => item.status === 'sent').length, 1);
    assert.ok(smtpMessages.every((message) => message.includes('Content-Type: multipart/alternative')));
    const htmlMessages = smtpMessages.map((message) => {
      const htmlPart = message.match(/Content-Type: text\/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--rgp_[a-f0-9]+--/);
      assert.ok(htmlPart, 'Each customer notification must contain an HTML email part.');
      return Buffer.from(htmlPart[1].replace(/\s/g, ''), 'base64').toString('utf8');
    });
    assert.ok(htmlMessages.every((html) => html.startsWith('<!doctype html>') && html.includes('Rude Gift Print')));
    assert.ok(htmlMessages.some((html) => html.includes('Dziękujemy za zamówienie.')));
    assert.ok(htmlMessages.some((html) => html.includes('Kompletowanie zamówienia')));
    assert.ok(htmlMessages.some((html) => html.includes('Potwierdzamy otrzymanie zgłoszenia.')));

    await stopChild(child);
    child = spawn(process.execPath, ['server.js'], {
      cwd: tempRoot,
      env: appEnvironment,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const restartedStoreInfo = await waitFor(async () => {
      const response = await fetch(baseUrl + '/api/store-info');
      return response.ok ? response.json() : null;
    }, 'Aplikacja nie uruchomiła się ponownie z zachowanymi danymi');
    assert.equal(restartedStoreInfo.readiness.checkoutReady, true);

    const staleSessionResponse = await request('GET', '/api/admin/orders', undefined, cookie);
    assert.equal(staleSessionResponse.status, 401, 'Admin sessions must not survive a process restart.');
    const reloginResponse = await request('POST', '/api/admin/login', {
      username: adminUsername, password: adminPassword, otp: currentTotpCode(adminTotpSecret),
    });
    await expectJson(reloginResponse);
    const restartedCookie = reloginResponse.headers.get('set-cookie').split(';', 1)[0];

    const restartedOrdersResponse = await request('GET', '/api/admin/orders', undefined, restartedCookie);
    const restartedOrders = await expectJson(restartedOrdersResponse);
    assert.equal(restartedOrders.orders.length, 1);
    assert.equal(restartedOrders.orders[0].fulfillmentStatus, 'processing');
    assert.equal(restartedOrders.orders[0].emailNotifications.filter((item) => item.status === 'sent').length, 2);
    const restartedSupportResponse = await request('GET', '/api/admin/support-requests', undefined, restartedCookie);
    const restartedSupport = await expectJson(restartedSupportResponse);
    assert.equal(restartedSupport.requests.length, 1);
    assert.equal(restartedSupport.requests[0].status, 'in_progress');
    const restartedHomepageResponse = await request('GET', '/api/homepage');
    const restartedHomepage = await expectJson(restartedHomepageResponse);
    assert.equal(restartedHomepage.homepage.slides[0].title, 'Slajd testowy zapisany z panelu');
    assert.equal(restartedHomepage.homepage.slides[0].image, uploadedHomepageImage.image);
    const restartedHomepageImageResponse = await request('GET', uploadedHomepageImage.image);
    assert.deepEqual(Buffer.from(await restartedHomepageImageResponse.arrayBuffer()), image);
    const restartedAttachmentResponse = await request('GET', attachmentPath, undefined, restartedCookie);
    assert.deepEqual(Buffer.from(await restartedAttachmentResponse.arrayBuffer()), image);
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(smtpMessages.length, 3, 'A restart must not resend already delivered customer emails.');

    assert.deepEqual(stripeErrors, []);
    assert.deepEqual(carrierErrors, []);
  } catch (error) {
    if (child && !child.killed) {
      error.message += '\nIsolated application output:\n' + await new Promise((resolve) => {
        let output = '';
        child.stdout?.on('data', (chunk) => { output += chunk.toString(); });
        child.stderr?.on('data', (chunk) => { output += chunk.toString(); });
        setTimeout(() => resolve(output), 100);
      });
    }
    throw error;
  } finally {
    releaseFirstSmtpMessage();
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    await closeServer(smtpServer);
    await closeServer(carrierServer);
    await closeServer(stripeServer);
    await rm(tempRoot, { recursive: true, force: true });
  }
});
