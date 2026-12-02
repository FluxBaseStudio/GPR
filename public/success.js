const successTitle = document.getElementById('successTitle');
const successMessage = document.getElementById('successMessage');
const successOrder = document.getElementById('successOrder');
const successItems = document.getElementById('successItems');
const successTotal = document.getElementById('successTotal');
const successShipping = document.getElementById('successShipping');
const successShippingLabel = document.getElementById('successShippingLabel');
const successShippingAmount = document.getElementById('successShippingAmount');
const successShippingDetails = document.getElementById('successShippingDetails');
const retryButton = document.getElementById('retryPaymentStatus');
const sessionId = new URLSearchParams(window.location.search).get('session_id') || '';
const maxAutomaticChecks = 7;
let automaticChecks = 0;
let checking = false;

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function formatPrice(amount, currency = 'pln') {
  if (!Number.isInteger(amount)) return 'Kwota niedostępna';
  try {
    const code = currency.toUpperCase();
    const formatter = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: code });
    const fractionDigits = formatter.resolvedOptions().maximumFractionDigits;
    return formatter.format(amount / (10 ** fractionDigits));
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

function renderItems(items, amountTotal, currency, shipping, delivery) {
  if (!Array.isArray(items) || !items.length) return;
  successItems.replaceChildren();
  items.forEach((item) => {
    const row = makeElement('li', 'success-order-item');
    const description = makeElement('span', 'success-order-item-name');
    description.append(makeElement('strong', '', item.name || 'Produkt'));
    if (item.variant) description.append(makeElement('small', '', `Wariant: ${item.variant}`));
    const quantity = makeElement('span', 'success-order-item-quantity', `× ${item.quantity || 1}`);
    const total = makeElement('strong', 'success-order-item-price', formatPrice(item.amountTotal, item.currency || currency));
    row.append(description, quantity, total);
    successItems.append(row);
  });
  if (Number.isInteger(shipping?.amountTotal) && shipping.amountTotal > 0) {
    successShippingLabel.textContent = delivery?.methodName || shipping.name || 'Dostawa';
    successShippingAmount.textContent = formatPrice(shipping.amountTotal, shipping.currency || currency);
    successShipping.hidden = false;
    if (successShippingDetails) {
      const point = delivery?.pickupPoint;
      successShippingDetails.textContent = point
        ? `Punkt odbioru ${[point.id, point.name, point.address].filter(Boolean).join(' · ')}`
        : '';
      successShippingDetails.hidden = !point;
    }
  } else {
    successShipping.hidden = true;
    if (successShippingDetails) successShippingDetails.hidden = true;
  }
  successTotal.textContent = formatPrice(amountTotal, currency);
  successOrder.hidden = false;
}

function showPending(message, canRetry = false) {
  successTitle.textContent = 'Płatność jest potwierdzana.';
  successMessage.textContent = message;
  retryButton.hidden = !canRetry;
}

async function checkStatus(manual = false) {
  if (!sessionId) {
    successTitle.textContent = 'Nie znaleziono zamówienia.';
    successMessage.textContent = 'Wróć do sklepu, aby sprawdzić swoją torbę.';
    retryButton.hidden = true;
    return;
  }
  if (checking) return;
  checking = true;
  retryButton.disabled = true;
  if (manual) showPending('Pobieram najnowszy status płatności.');

  try {
    const response = await fetch(`/api/checkout-session?session_id=${encodeURIComponent(sessionId)}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || 'Nie udało się teraz sprawdzić statusu płatności.');
    renderItems(payload.items, payload.amountTotal, payload.currency, payload.shipping, payload.delivery);

    if (payload.paymentStatus === 'paid' || payload.paymentStatus === 'no_payment_required') {
      try {
        localStorage.removeItem('rude-gift-print-cart-v1');
      } catch {
        // Clearing the local basket does not affect the confirmed payment.
      }
      successTitle.textContent = 'Dziękujemy za zamówienie.';
      successMessage.textContent = 'Płatność została potwierdzona. Poniżej znajdziesz podsumowanie zakupu.';
      retryButton.hidden = true;
      return;
    }

    if (payload.status === 'expired') {
      successTitle.textContent = 'Sesja płatności wygasła.';
      successMessage.textContent = 'Zamówienie nie zostało opłacone. Produkty pozostają w Twojej torbie.';
      retryButton.hidden = true;
      document.getElementById('successShopLink').href = '/sklep?department=all&cart=open';
      return;
    }

    automaticChecks += 1;
    if (automaticChecks <= maxAutomaticChecks) {
      showPending('Czekamy na potwierdzenie płatności. Sprawdzę jej status ponownie za chwilę.');
      window.setTimeout(() => checkStatus(false), 1800);
    } else {
      showPending('Płatność może być jeszcze przetwarzana. Torba została zachowana, a status możesz sprawdzić ponownie.', true);
    }
  } catch {
    automaticChecks += 1;
    if (automaticChecks <= 2) {
      showPending('Nie udało się pobrać statusu. Spróbuję ponownie za chwilę.');
      window.setTimeout(() => checkStatus(false), 1800);
    } else {
      successTitle.textContent = 'Nie udało się sprawdzić płatności.';
      successMessage.textContent = 'Twoja torba została zachowana. Spróbuj ponownie za chwilę.';
      retryButton.hidden = false;
    }
  } finally {
    checking = false;
    retryButton.disabled = false;
  }
}

retryButton.addEventListener('click', () => {
  automaticChecks = 0;
  checkStatus(true);
});

checkStatus();
