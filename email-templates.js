const fulfillmentLabels = {
  new: 'Opłacone · nowe',
  processing: 'Kompletowanie zamówienia',
  packed: 'Zamówienie spakowane',
  shipped: 'Zamówienie wysłane',
  delivered: 'Zamówienie dostarczone',
  cancelled: 'Zamówienie anulowane',
};
const trackingPages = {
  'dhl-ecommerce': 'https://www.dhl.com/pl-pl/home/tracking.html',
  'dpd-courier': 'https://tracktrace.dpd.com.pl/',
  'dpd-pickup': 'https://tracktrace.dpd.com.pl/',
  'inpost-pickup': 'https://inpost.pl/sledzenie-przesylek',
  'inpost-courier': 'https://inpost.pl/sledzenie-przesylek',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function formatPrice(amount, currency = 'pln') {
  if (!Number.isInteger(amount)) return 'Kwota niedostępna';
  try {
    const code = String(currency).toUpperCase();
    const formatter = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: code });
    const fractionDigits = formatter.resolvedOptions().maximumFractionDigits;
    return formatter.format(amount / (10 ** fractionDigits));
  } catch {
    return `${(amount / 100).toFixed(2)} ${String(currency).toUpperCase()}`;
  }
}

function addressText(order) {
  const address = order.shippingAddress || {};
  return [
    address.line1,
    address.line2,
    [address.postalCode, address.city].filter(Boolean).join(' '),
    address.state,
    address.country,
  ].filter(Boolean).join(', ');
}

function renderItems(order) {
  return (Array.isArray(order.items) ? order.items : []).map((item) => `
    <tr>
      <td style="padding:14px 0;border-top:1px solid #e8e5de;color:#24231f;font-size:14px;line-height:1.5;">
        <strong>${escapeHtml(item.name || 'Produkt')}</strong>${item.variant ? `<br><span style="color:#77736b;font-size:12px;">Wariant: ${escapeHtml(item.variant)}</span>` : ''}
      </td>
      <td align="center" style="padding:14px 8px;border-top:1px solid #e8e5de;color:#77736b;font-size:13px;white-space:nowrap;">× ${Number.isInteger(item.quantity) ? item.quantity : 1}</td>
      <td align="right" style="padding:14px 0;border-top:1px solid #e8e5de;color:#24231f;font-size:13px;white-space:nowrap;">${escapeHtml(formatPrice(item.amountTotal, item.currency || order.currency))}</td>
    </tr>`).join('');
}

export function renderOrderEmail(kind, order, storeInfo = {}, siteUrl = '') {
  const brand = escapeHtml(storeInfo.brandName || 'Rude Gift Print');
  const orderId = escapeHtml(order.id || '');
  const customerName = String(order.customer?.name || '');
  const label = fulfillmentLabels[order.fulfillmentStatus] || 'Aktualizacja zamówienia';
  const isConfirmation = kind === 'order_received';
  const isTrackingUpdate = kind === 'tracking_updated';
  const title = isConfirmation
    ? 'Dziękujemy za zamówienie.'
    : isTrackingUpdate ? 'Numer przesyłki jest gotowy.' : label;
  const intro = isConfirmation
    ? 'Płatność została potwierdzona. Przygotowujemy zamówienie do realizacji.'
    : isTrackingUpdate
      ? 'Dodaliśmy numer śledzenia do Twojego wysłanego zamówienia.'
      : order.fulfillmentStatus === 'cancelled'
      ? 'Zamówienie oznaczono jako anulowane. Ta wiadomość nie potwierdza zwrotu płatności. W sprawie zwrotu skorzystaj z formularza zwrotów i reklamacji.'
      : `Status Twojego zamówienia został zmieniony na: ${label}.`;
  const greeting = customerName ? `Cześć ${customerName},` : 'Dzień dobry,';
  const shipping = order.shipping || {};
  const delivery = order.delivery || {};
  const trackingNumber = typeof order.trackingNumber === 'string' ? order.trackingNumber.trim() : '';
  const trackingPage = trackingPages[delivery.methodId] || '';
  const trackingText = trackingNumber
    ? [`Numer przesyłki: ${trackingNumber}`, trackingPage ? `Śledź przesyłkę: ${trackingPage}` : ''].filter(Boolean)
    : [];
  const trackingHtml = trackingNumber
    ? `<div style="margin-top:16px;padding:17px 18px;border:1px solid #e8e5de;background:#fff;"><p style="margin:0 0 7px;color:#8b766a;font-size:10px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;">Numer przesyłki</p><p style="margin:0;color:#24231f;font-size:15px;font-weight:700;letter-spacing:.3px;overflow-wrap:anywhere;">${escapeHtml(trackingNumber)}</p>${trackingPage ? `<p style="margin:12px 0 0;font-size:12px;"><a href="${escapeHtml(trackingPage)}" style="color:#a9513b;font-weight:700;">Śledź przesyłkę u przewoźnika</a></p>` : ''}</div>`
    : '';
  const shippingRow = Number.isInteger(shipping.amountTotal) && shipping.amountTotal > 0
    ? `<tr><td colspan="2" style="padding:13px 0;border-top:1px solid #e8e5de;color:#77736b;font-size:13px;">${escapeHtml(delivery.methodName || shipping.name || 'Dostawa')}</td><td align="right" style="padding:13px 0;border-top:1px solid #e8e5de;color:#24231f;font-size:13px;white-space:nowrap;">${escapeHtml(formatPrice(shipping.amountTotal, shipping.currency || order.currency))}</td></tr>`
    : '';
  const destination = addressText(order);
  const pickupPoint = delivery.pickupPoint || null;
  const destinationDetails = [
    destination ? `Adres dostawy: ${destination}` : '',
    pickupPoint ? `Punkt odbioru ${pickupPoint.id || ''}: ${[pickupPoint.name, pickupPoint.address].filter(Boolean).join(', ')}` : '',
  ].filter(Boolean);
  const destinationHtml = destination
    ? `<div style="margin-top:24px;padding:17px 18px;background:#f5f3ee;"><p style="margin:0 0 7px;color:#8b766a;font-size:10px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;">${pickupPoint ? 'Dostawa i punkt odbioru' : 'Adres dostawy'}</p><p style="margin:0;color:#49463f;font-size:13px;line-height:1.7;">${destinationDetails.map(escapeHtml).join('<br>')}</p></div>`
    : '';
  const supportEmail = escapeHtml(storeInfo.email || '');
  const supportPhone = escapeHtml(storeInfo.phone || '');
  const supportDetails = [
    supportEmail ? `<a href="mailto:${supportEmail}" style="color:#a9513b;">${supportEmail}</a>` : '',
    supportPhone,
  ].filter(Boolean).join(' · ');
  const supportLink = siteUrl ? `${escapeHtml(siteUrl.replace(/\/$/, ''))}/informacje#zwroty-reklamacje` : '';
  const subject = isConfirmation
    ? `Potwierdzenie zamówienia ${order.id || ''}`
    : isTrackingUpdate ? `Numer przesyłki · zamówienie ${order.id || ''}` : `${label} · zamówienie ${order.id || ''}`;
  const text = [
    greeting,
    title,
    intro,
    `Numer zamówienia: ${order.id || ''}`,
    '',
    ...(Array.isArray(order.items) ? order.items.map((item) => `${item.quantity || 1} × ${item.name || 'Produkt'}${item.variant ? ` (${item.variant})` : ''} — ${formatPrice(item.amountTotal, item.currency || order.currency)}`) : []),
    shipping.amountTotal > 0 ? `${delivery.methodName || shipping.name || 'Dostawa'} — ${formatPrice(shipping.amountTotal, shipping.currency || order.currency)}` : '',
    `Razem: ${formatPrice(order.amountTotal, order.currency)}`,
    ...trackingText,
    ...destinationDetails,
    '',
    supportDetails ? `Kontakt: ${supportDetails.replace(/<[^>]+>/g, '')}` : '',
    supportLink ? `Zwroty i reklamacje: ${supportLink}` : '',
    `${storeInfo.companyName || storeInfo.brandName || 'Rude Gift Print'}`,
  ].filter((line) => line !== undefined).join('\n');

  const html = `<!doctype html>
<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#f5f3ee;color:#24231f;font-family:Arial,Helvetica,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(intro)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f3ee;padding:30px 12px;"><tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#fff;">
      <tr><td style="padding:28px 34px;background:#282923;color:#fff;">
        <p style="margin:0;font-family:Georgia,serif;font-size:22px;font-weight:700;letter-spacing:-.5px;">${brand}</p>
        <p style="margin:7px 0 0;color:#d1cec5;font-size:9px;font-weight:700;letter-spacing:2px;text-transform:uppercase;">Twoje zamówienie · ${orderId}</p>
      </td></tr>
      <tr><td style="padding:36px 34px 18px;">
        <p style="margin:0 0 12px;color:#a9513b;font-size:10px;font-weight:700;letter-spacing:1.7px;text-transform:uppercase;">${isConfirmation ? 'Potwierdzenie zakupu' : isTrackingUpdate ? 'Informacja o wysyłce' : 'Aktualizacja statusu'}</p>
        <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:36px;font-weight:400;line-height:1.12;letter-spacing:-1px;">${escapeHtml(title)}</h1>
        <p style="margin:19px 0 0;color:#68645d;font-size:14px;line-height:1.75;">${escapeHtml(greeting)}<br>${escapeHtml(intro)}</p>
      </td></tr>
      <tr><td style="padding:12px 34px 0;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><thead><tr>
          <th align="left" style="padding:0 0 10px;color:#8b766a;font-size:9px;letter-spacing:1.5px;text-transform:uppercase;">Produkt</th>
          <th align="center" style="padding:0 8px 10px;color:#8b766a;font-size:9px;letter-spacing:1px;text-transform:uppercase;">Ilość</th>
          <th align="right" style="padding:0 0 10px;color:#8b766a;font-size:9px;letter-spacing:1px;text-transform:uppercase;">Wartość</th>
        </tr></thead><tbody>${renderItems(order)}${shippingRow}</tbody></table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:5px;border-top:1px solid #d8d5ce;"><tr>
          <td style="padding:17px 0;color:#49463f;font-size:13px;font-weight:700;">Razem</td>
          <td align="right" style="padding:17px 0;color:#24231f;font-family:Georgia,serif;font-size:21px;">${escapeHtml(formatPrice(order.amountTotal, order.currency))}</td>
        </tr></table>
        ${destinationHtml}
        ${trackingHtml}
      </td></tr>
      <tr><td style="padding:28px 34px 32px;">
        <p style="margin:0;color:#77736b;font-size:12px;line-height:1.7;">W razie pytań skontaktuj się z nami${supportDetails ? `: ${supportDetails}` : '.'}</p>
        ${supportLink ? `<p style="margin:11px 0 0;font-size:12px;line-height:1.7;"><a href="${supportLink}" style="color:#a9513b;">Zwroty i reklamacje</a></p>` : ''}
      </td></tr>
      <tr><td style="padding:18px 34px;background:#eeece7;color:#77736b;font-size:10px;line-height:1.6;">
        <strong style="color:#49463f;">${escapeHtml(storeInfo.companyName || brand)}</strong><br>${escapeHtml(storeInfo.registeredAddress || '')}<br>${supportDetails}
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
  return { subject, text, html };
}

export function renderSupportReceiptEmail(supportRequest, storeInfo = {}, siteUrl = '') {
  const brand = escapeHtml(storeInfo.brandName || 'Rude Gift Print');
  const typeLabel = supportRequest?.type === 'return' ? 'wniosek o odstąpienie od umowy' : 'reklamacja';
  const requestId = String(supportRequest?.id || '');
  const orderNumber = String(supportRequest?.orderNumber || '');
  const customerName = String(supportRequest?.name || '');
  const createdAtValue = Date.parse(supportRequest?.createdAt || '');
  const createdAt = Number.isFinite(createdAtValue)
    ? new Intl.DateTimeFormat('pl-PL', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Warsaw' }).format(createdAtValue)
    : '';
  const greeting = customerName ? `Dzień dobry ${customerName},` : 'Dzień dobry,';
  const title = 'Potwierdzamy otrzymanie zgłoszenia.';
  const intro = `Otrzymaliśmy ${typeLabel} i przekazaliśmy je do obsługi.`;
  const supportLink = siteUrl
    ? `${escapeHtml(String(siteUrl).replace(/\/$/, ''))}/informacje#zwroty-reklamacje`
    : '';
  const email = escapeHtml(storeInfo.email || '');
  const phone = escapeHtml(storeInfo.phone || '');
  const contact = [
    email ? `<a href="mailto:${email}" style="color:#a9513b;">${email}</a>` : '',
    phone,
  ].filter(Boolean).join(' · ');
  const subject = `Potwierdzenie otrzymania zgłoszenia ${supportRequest?.id || ''}`;
  const text = [
    greeting,
    '',
    title,
    intro,
    `Numer zgłoszenia: ${supportRequest?.id || ''}`,
    `Numer zamówienia: ${supportRequest?.orderNumber || ''}`,
    createdAt ? `Data otrzymania: ${createdAt}` : '',
    '',
    'Ta wiadomość potwierdza otrzymanie zgłoszenia. Informację o dalszym rozpatrzeniu przekażemy osobno.',
    '',
    'Rude sp. z o.o.',
    storeInfo.registeredAddress || '',
    storeInfo.email ? `Kontakt: ${storeInfo.email}` : '',
    storeInfo.phone ? `Telefon: ${storeInfo.phone}` : '',
    supportLink ? `Informacje o zwrotach i reklamacjach: ${String(siteUrl).replace(/\/$/, '')}/informacje#zwroty-reklamacje` : '',
  ].filter(Boolean).join('\n');
  const html = `<!doctype html>
<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#f5f3ee;color:#24231f;font-family:Arial,Helvetica,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(intro)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f3ee;padding:30px 12px;"><tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;">
      <tr><td style="padding:28px 34px;background:#282923;color:#fff;">
        <p style="margin:0;font-family:Georgia,serif;font-size:22px;font-weight:700;letter-spacing:-.5px;">${brand}</p>
        <p style="margin:7px 0 0;color:#d1cec5;font-size:9px;font-weight:700;letter-spacing:2px;text-transform:uppercase;">Potwierdzenie zgłoszenia · ${escapeHtml(requestId)}</p>
      </td></tr>
      <tr><td style="padding:36px 34px 12px;">
        <p style="margin:0 0 12px;color:#a9513b;font-size:10px;font-weight:700;letter-spacing:1.7px;text-transform:uppercase;">${escapeHtml(supportRequest?.type === 'return' ? 'Zwroty' : 'Reklamacje')}</p>
        <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:32px;font-weight:400;line-height:1.15;letter-spacing:-.8px;">${escapeHtml(title)}</h1>
        <p style="margin:19px 0 0;color:#68645d;font-size:14px;line-height:1.75;">${escapeHtml(greeting)}<br>${escapeHtml(intro)}</p>
      </td></tr>
      <tr><td style="padding:12px 34px 24px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f3ee;">
          <tr><td style="padding:13px 16px;color:#77736b;font-size:12px;">Numer zgłoszenia</td><td align="right" style="padding:13px 16px;color:#24231f;font-size:12px;font-weight:700;">${escapeHtml(requestId)}</td></tr>
          <tr><td style="padding:13px 16px;border-top:1px solid #e1ded7;color:#77736b;font-size:12px;">Numer zamówienia</td><td align="right" style="padding:13px 16px;border-top:1px solid #e1ded7;color:#24231f;font-size:12px;font-weight:700;">${escapeHtml(orderNumber)}</td></tr>
          ${createdAt ? `<tr><td style="padding:13px 16px;border-top:1px solid #e1ded7;color:#77736b;font-size:12px;">Data otrzymania</td><td align="right" style="padding:13px 16px;border-top:1px solid #e1ded7;color:#24231f;font-size:12px;">${escapeHtml(createdAt)}</td></tr>` : ''}
        </table>
        <p style="margin:20px 0 0;color:#68645d;font-size:12px;line-height:1.7;">Ta wiadomość potwierdza otrzymanie zgłoszenia. Informację o dalszym rozpatrzeniu przekażemy osobno.</p>
        ${supportLink ? `<p style="margin:18px 0 0;font-size:12px;"><a href="${supportLink}" style="color:#a9513b;">Informacje o zwrotach i reklamacjach</a></p>` : ''}
      </td></tr>
      <tr><td style="padding:18px 34px;background:#eeece7;color:#77736b;font-size:10px;line-height:1.7;">
        <strong style="color:#49463f;">${escapeHtml(storeInfo.companyName || 'Rude sp. z o.o.')}</strong><br>${escapeHtml(storeInfo.registeredAddress || '')}<br>${contact}
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
  return { subject, text, html };
}
