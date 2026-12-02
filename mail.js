import { randomBytes } from 'node:crypto';
import tls from 'node:tls';
import { renderOrderEmail, renderSupportReceiptEmail } from './email-templates.js';

function smtpSettings(storeInfo) {
  const host = (process.env.SMTP_HOST || '').trim();
  const port = Number.parseInt(process.env.SMTP_PORT || '465', 10);
  const username = (process.env.SMTP_USERNAME || storeInfo.email || '').trim();
  const password = process.env.SMTP_PASSWORD || '';
  const fromAddress = (process.env.EMAIL_FROM || storeInfo.email || username).trim();
  const fromName = (process.env.EMAIL_FROM_NAME || storeInfo.brandName || 'Rude Gift Print').trim();
  const replyTo = (process.env.EMAIL_REPLY_TO || storeInfo.email || fromAddress).trim();
  const emailPattern = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
  const hostIsValid = host.length <= 253 && /^[A-Za-z0-9.-]+$/.test(host) && !host.startsWith('.') && !host.endsWith('.');
  const testPortIsAllowed = process.env.NODE_ENV === 'test' && Number.isInteger(port) && port > 1023 && port <= 65535;
  return {
    host,
    port,
    username,
    password,
    fromAddress,
    fromName,
    replyTo,
    ready: hostIsValid && (port === 465 || testPortIsAllowed) && Boolean(password) && emailPattern.test(username) && emailPattern.test(fromAddress) && username.toLowerCase() === fromAddress.toLowerCase() && emailPattern.test(replyTo),
  };
}

export function smtpReady(storeInfo) {
  return smtpSettings(storeInfo).ready;
}

function makeResponseReader(socket) {
  let buffer = '';
  let lines = [];
  const queued = [];
  const waiting = [];
  let fatalError = null;

  const fail = (error) => {
    fatalError = error;
    while (waiting.length) waiting.shift().reject(error);
  };

  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let splitAt = buffer.indexOf('\r\n');
    while (splitAt >= 0) {
      const line = buffer.slice(0, splitAt);
      buffer = buffer.slice(splitAt + 2);
      lines.push(line);
      if (/^\d{3} /.test(line)) {
        const response = { code: Number(line.slice(0, 3)), lines };
        lines = [];
        if (waiting.length) waiting.shift().resolve(response);
        else queued.push(response);
      }
      splitAt = buffer.indexOf('\r\n');
    }
  });
  socket.on('error', (error) => fail(error));
  socket.on('close', () => {
    if (waiting.length) fail(new Error('Połączenie pocztowe zostało zamknięte.'));
  });

  return () => {
    if (queued.length) return Promise.resolve(queued.shift());
    if (fatalError) return Promise.reject(fatalError);
    return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
  };
}

function checkedResponse(response, acceptedCodes) {
  if (!acceptedCodes.includes(response.code)) {
    throw new Error(`Serwer SMTP odrzucił polecenie (kod ${response.code}).`);
  }
  return response;
}

function base64Lines(value) {
  return Buffer.from(value, 'utf8').toString('base64').match(/.{1,76}/g)?.join('\r\n') || '';
}

function encodedHeader(value) {
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

function buildMimeMessage({ fromAddress, fromName, replyTo, recipient, subject, text, html }) {
  const boundary = `rgp_${randomBytes(18).toString('hex')}`;
  const domain = fromAddress.split('@')[1] || 'localhost';
  const plainText = base64Lines(text);
  const htmlText = base64Lines(html);
  const lines = [
    `From: ${encodedHeader(fromName)} <${fromAddress}>`,
    `To: <${recipient}>`,
    `Reply-To: <${replyTo}>`,
    `Subject: ${encodedHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomBytes(14).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    plainText,
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    htmlText,
    `--${boundary}--`,
    '',
  ];
  return `${lines.join('\r\n').replace(/(^|\r\n)\./g, '$1..')}\r\n.\r\n`;
}

async function sendSmtp(settings, recipient, message) {
  const socket = tls.connect({ host: settings.host, port: settings.port, servername: settings.host, rejectUnauthorized: true });
  socket.setTimeout(20_000, () => socket.destroy(new Error('Przekroczono czas połączenia z pocztą.')));
  const readResponse = makeResponseReader(socket);
  try {
    await new Promise((resolve, reject) => {
      socket.once('secureConnect', resolve);
      socket.once('error', reject);
    });
    checkedResponse(await readResponse(), [220]);

    const command = async (value, accepted) => {
      const responsePromise = readResponse();
      socket.write(`${value}\r\n`);
      return checkedResponse(await responsePromise, accepted);
    };

    const ehlo = await command('EHLO rude-gift-print', [250]);
    const capabilities = ehlo.lines.join(' ').toUpperCase();
    if (/AUTH(?:=|\s)[^\r\n]*\bPLAIN\b/.test(capabilities)) {
      const auth = Buffer.from(`\u0000${settings.username}\u0000${settings.password}`, 'utf8').toString('base64');
      const response = await command(`AUTH PLAIN ${auth}`, [235, 334]);
      if (response.code === 334) await command(auth, [235]);
    } else if (/AUTH(?:=|\s)[^\r\n]*\bLOGIN\b/.test(capabilities)) {
      await command('AUTH LOGIN', [334]);
      await command(Buffer.from(settings.username).toString('base64'), [334]);
      await command(Buffer.from(settings.password).toString('base64'), [235]);
    } else {
      throw new Error('Serwer SMTP nie zgłosił obsługiwanej metody uwierzytelniania.');
    }

    await command(`MAIL FROM:<${settings.fromAddress}>`, [250]);
    await command(`RCPT TO:<${recipient}>`, [250, 251]);
    await command('DATA', [354]);
    const dataResponse = readResponse();
    socket.write(message);
    checkedResponse(await dataResponse, [250]);
    const quitResponse = readResponse();
    socket.write('QUIT\r\n');
    await quitResponse.catch(() => {});
  } finally {
    socket.end();
  }
}

export async function sendOrderEmail(order, kind, storeInfo, siteUrl) {
  const settings = smtpSettings(storeInfo);
  if (!settings.ready) throw new Error('Brak konfiguracji SMTP.');
  const recipient = String(order?.customer?.email || '').trim();
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(recipient)) {
    throw new Error('Zamówienie nie zawiera prawidłowego adresu e-mail.');
  }
  const rendered = renderOrderEmail(kind, order, storeInfo, siteUrl);
  const message = buildMimeMessage({ ...settings, recipient, ...rendered });
  await sendSmtp(settings, recipient, message);
}

export async function sendSupportReceiptEmail(supportRequest, storeInfo, siteUrl) {
  const settings = smtpSettings(storeInfo);
  if (!settings.ready) throw new Error('Brak konfiguracji SMTP.');
  const recipient = String(supportRequest?.email || '').trim();
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(recipient)) {
    throw new Error('Zgłoszenie nie zawiera prawidłowego adresu e-mail.');
  }
  const rendered = renderSupportReceiptEmail(supportRequest, storeInfo, siteUrl);
  const message = buildMimeMessage({ ...settings, recipient, ...rendered });
  await sendSmtp(settings, recipient, message);
}
