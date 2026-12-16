(() => {
  const storageKey = 'rude-gift-print-cart-v1';
  const deliveryStorageKey = 'rude-gift-print-delivery-v1';
  const invoiceStorageKey = 'rude-gift-print-invoice-v1';
  const checkoutAttemptStorageKey = 'rude-gift-print-checkout-attempt-v1';
  const maxCheckoutAmountMinor = 99_999_999;
  const backdrop = document.getElementById('cartBackdrop');
  const dialog = document.getElementById('cartDialog');
  const itemsElement = document.getElementById('cartItems');
  const emptyElement = document.getElementById('cartEmpty');
  const countElement = document.getElementById('cartCount');
  const checkoutButton = document.getElementById('checkoutButton');
  const policiesAccepted = document.getElementById('checkoutPoliciesAccepted');
  const policyWrap = document.getElementById('checkoutPolicyWrap');
  const checkoutStatus = document.getElementById('checkoutStatus');
  const subtotalElement = document.getElementById('cartSubtotal');
  const summaryElement = document.getElementById('cartSummary');
  const readinessNote = document.getElementById('cartReadinessNote');
  const deliverySection = document.getElementById('cartDelivery');
  const deliveryCountrySelect = document.getElementById('deliveryCountry');
  const deliveryOptionsElement = document.getElementById('deliveryOptions');
  const deliveryOptionsNote = document.getElementById('deliveryOptionsNote');
  const deliveryPointNotice = document.getElementById('deliveryPointNotice');
  const deliveryPointLabel = document.getElementById('deliveryPointLabel');
  const deliveryChoosePoint = document.getElementById('deliveryChoosePoint');
  const deliveryPointBackdrop = document.getElementById('deliveryPointBackdrop');
  const deliveryPointDialog = document.getElementById('deliveryPointDialog');
  const deliveryPointClose = document.getElementById('deliveryPointClose');
  const deliveryMapStatus = document.getElementById('deliveryMapStatus');
  const deliveryPointMap = document.getElementById('deliveryPointMap');
  const deliveryTotalRow = document.getElementById('cartDeliveryTotalRow');
  const deliveryTotalLabel = document.getElementById('cartDeliveryTotalLabel');
  const deliveryTotalElement = document.getElementById('cartDeliveryTotal');
  const totalRow = document.getElementById('cartTotalRow');
  const totalElement = document.getElementById('cartTotal');
  const invoiceWrap = document.getElementById('invoiceRequestWrap');
  const invoiceCheckbox = document.getElementById('invoiceRequested');
  const invoiceDetails = document.getElementById('invoiceDetails');
  const invoiceCustomerType = document.getElementById('invoiceCustomerType');
  const invoiceCompanyFields = document.getElementById('invoiceCompanyFields');
  const invoiceBusinessName = document.getElementById('invoiceBusinessName');
  const invoiceTaxId = document.getElementById('invoiceTaxId');
  const initialDeliverySelection = readDeliverySelection();
  const state = {
    items: readCart(),
    invoiceRequested: readInvoicePreference(),
    checkoutReady: false,
    delivery: { ...initialDeliverySelection, currency: 'pln', ratesConfirmed: false, ratesNote: '', inpostGeowidgetToken: '', countries: {}, optionsByCountry: {} },
    busy: false,
    notice: '',
    lastFocusedElement: null,
    previousBodyOverflow: '',
    pointPickerFocus: null,
    checkoutAttempt: null,
  };

  function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function productPath(item) {
    const slug = String(item?.name || 'produkt').toLocaleLowerCase('pl-PL')
      .replace(/ł/g, 'l')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'produkt';
    return `/produkt/${slug}-${item.productId}`;
  }

  function validImageUrl(value) {
    if (typeof value !== 'string') return '';
    try {
      const url = new URL(value);
      return url.protocol === 'https:' ? url.href : '';
    } catch {
      return '';
    }
  }

  function readCart() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
      if (!Array.isArray(saved)) return [];
      return saved.filter((item) =>
        item &&
        typeof item.priceId === 'string' && /^price_[A-Za-z0-9]+$/.test(item.priceId) &&
        Number.isSafeInteger(item.quantity) && item.quantity > 0 &&
        typeof item.name === 'string' &&
        typeof item.currency === 'string' && /^[a-z]{3}$/i.test(item.currency),
      ).slice(0, 20).map((item) => ({
        priceId: item.priceId,
        productId: typeof item.productId === 'string' && /^prod_[A-Za-z0-9]+$/.test(item.productId) ? item.productId : '',
        name: item.name.slice(0, 180),
        variant: typeof item.variant === 'string' ? item.variant.slice(0, 60) : '',
        amount: Number.isSafeInteger(item.amount) && item.amount >= 0 ? item.amount : null,
        currency: item.currency.toLowerCase(),
        imageUrl: validImageUrl(item.imageUrl),
        quantity: item.quantity,
      }));
    } catch {
      return [];
    }
  }

  function readDeliverySelection() {
    const defaults = { country: 'PL', methodId: '', pickupPoint: null };
    try {
      const saved = JSON.parse(localStorage.getItem(deliveryStorageKey) || 'null');
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return defaults;
      const country = typeof saved.country === 'string' && /^[A-Z]{2}$/.test(saved.country) ? saved.country : 'PL';
      const methodId = typeof saved.methodId === 'string' && /^[a-z0-9-]{2,50}$/.test(saved.methodId) ? saved.methodId : '';
      const pickup = saved.pickupPoint;
      const expectedProvider = methodId === 'inpost-pickup' ? 'inpost' : methodId === 'dpd-pickup' ? 'dpd' : '';
      let pickupPoint = null;
      if (
        expectedProvider && pickup && typeof pickup === 'object' && !Array.isArray(pickup) &&
        pickup.provider === expectedProvider && pickup.country === country &&
        typeof pickup.id === 'string' && /^[A-Za-z0-9._-]{2,80}$/.test(pickup.id) &&
        ['name', 'address', 'city', 'postalCode'].every((field) =>
          typeof pickup[field] === 'string' && pickup[field].trim() && pickup[field].length <= ({ name: 120, address: 180, city: 100, postalCode: 20 }[field]) && !/[\u0000-\u001f\u007f]/.test(pickup[field]),
        )
      ) {
        pickupPoint = {
          provider: expectedProvider,
          id: pickup.id,
          name: pickup.name.trim(),
          address: pickup.address.trim(),
          city: pickup.city.trim(),
          postalCode: pickup.postalCode.trim(),
          country,
        };
      }
      return { country, methodId, pickupPoint };
    } catch {
      return defaults;
    }
  }

  function readInvoicePreference() {
    try { return localStorage.getItem(invoiceStorageKey) === 'true'; } catch { return false; }
  }

  function saveDeliverySelection() {
    try {
      localStorage.setItem(deliveryStorageKey, JSON.stringify({
        country: state.delivery.country,
        methodId: state.delivery.methodId,
        pickupPoint: state.delivery.pickupPoint,
      }));
    } catch {
      // The checkout remains safe; the customer can choose delivery again if storage is unavailable.
    }
  }

  function saveCart() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state.items));
    } catch {
      state.notice = 'Koszyk działa do końca tej wizyty, ale przeglądarka nie pozwoliła go zapisać.';
    }
    window.dispatchEvent(new Event('rude-gift-cart-change'));
  }

  function formatPrice(amount, currency) {
    if (!Number.isInteger(amount) || !currency) return 'Cena sprawdzana przy płatności';
    try {
      const code = currency.toUpperCase();
      const formatter = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: code });
      const fractionDigits = formatter.resolvedOptions().maximumFractionDigits;
      return formatter.format(amount / (10 ** fractionDigits));
    } catch {
      return `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
    }
  }

  function totalQuantity() {
    return state.items.reduce((total, item) => total + BigInt(item.quantity), 0n).toString();
  }

  function cartSubtotalMinor() {
    let subtotal = 0;
    for (const item of state.items) {
      if (!Number.isSafeInteger(item.amount) || item.amount < 0) return null;
      const lineTotal = item.amount * item.quantity;
      if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(subtotal + lineTotal)) return Infinity;
      subtotal += lineTotal;
    }
    return subtotal;
  }

  function checkoutAmountExceeded(shippingAmount = 0) {
    const subtotal = cartSubtotalMinor();
    return subtotal === Infinity || (Number.isSafeInteger(subtotal) && subtotal + shippingAmount > maxCheckoutAmountMinor);
  }

  function canIncreaseQuantity(item) {
    if (!Number.isSafeInteger(item.quantity) || item.quantity >= Number.MAX_SAFE_INTEGER) return false;
    if (!Number.isSafeInteger(item.amount) || item.amount < 0) return true;
    const delivery = selectedDeliveryOption();
    return !checkoutAmountExceeded(Number.isSafeInteger(delivery?.amount) ? delivery.amount : 0) &&
      !checkoutAmountExceeded((Number.isSafeInteger(delivery?.amount) ? delivery.amount : 0) + item.amount);
  }

  function cartCurrencies() {
    return new Set(state.items.map((item) => item.currency));
  }

  function selectedDeliveryOption() {
    const options = state.delivery.optionsByCountry[state.delivery.country] || [];
    return options.find((option) => option.id === state.delivery.methodId) || null;
  }

  function renderDelivery() {
    if (!deliverySection || !deliveryCountrySelect || !deliveryOptionsElement) return;
    deliverySection.hidden = state.items.length === 0;
    if (!state.items.length) return;

    const countryEntries = Object.entries(state.delivery.countries || {}).sort((left, right) => left[1].localeCompare(right[1], 'pl'));
    if (!countryEntries.length) {
      deliveryCountrySelect.replaceChildren();
      deliveryOptionsElement.replaceChildren(makeElement('p', 'delivery-empty-note', 'Wczytuję kraje i metody dostawy…'));
      return;
    }
    deliveryCountrySelect.replaceChildren();
    countryEntries.forEach(([code, label]) => {
      const option = document.createElement('option');
      option.value = code;
      option.textContent = label;
      deliveryCountrySelect.append(option);
    });
    if (!state.delivery.countries[state.delivery.country] && countryEntries.length) {
      state.delivery.country = countryEntries[0][0];
      state.delivery.methodId = '';
      state.delivery.pickupPoint = null;
      saveDeliverySelection();
    }
    deliveryCountrySelect.value = state.delivery.country;
    if (deliveryOptionsNote) {
      deliveryOptionsNote.textContent = state.delivery.ratesConfirmed
        ? (state.delivery.ratesNote || 'Stała opłata sklepu za zamówienie. Dostępne metody zależą od kraju.')
        : 'Opłata za dostawę jest obecnie niedostępna. Wybierz inną metodę lub skontaktuj się z nami.';
    }

    const options = state.delivery.optionsByCountry[state.delivery.country] || [];
    // Do not show pickup methods that customers cannot actually complete until their point APIs are connected.
    const availableOptions = options.filter((option) => option.kind !== 'pickup' || option.pointSelectionReady);
    const pickupUnavailable = options.some((option) => option.kind === 'pickup' && !option.pointSelectionReady);
    if (deliveryOptionsNote && pickupUnavailable) {
      const pickupNotice = availableOptions.some((option) => option.kind === 'courier')
        ? 'Punkty odbioru dla tego kraju nie są teraz dostępne; możesz wybrać dostawę kurierską.'
        : 'Punkty odbioru dla tego kraju nie są teraz dostępne.';
      deliveryOptionsNote.textContent = state.delivery.ratesConfirmed
        ? `${state.delivery.ratesNote || 'Stała opłata sklepu za zamówienie.'} ${pickupNotice}`
        : pickupNotice;
    }
    if (!availableOptions.some((option) => option.id === state.delivery.methodId)) {
      state.delivery.methodId = '';
      state.delivery.pickupPoint = null;
      saveDeliverySelection();
    }
    deliveryOptionsElement.replaceChildren();
    if (!availableOptions.length) {
      deliveryOptionsElement.append(makeElement('p', 'delivery-empty-note', 'Dostawa do wybranego kraju nie jest obecnie dostępna. Wybierz inny kraj lub skontaktuj się z nami.'));
    }
    availableOptions.forEach((option) => {
      const label = makeElement('label', 'delivery-option');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'deliveryMethod';
      input.value = option.id;
      input.checked = option.id === state.delivery.methodId;
      input.addEventListener('change', () => {
        if (state.delivery.methodId !== option.id) state.delivery.pickupPoint = null;
        state.delivery.methodId = option.id;
        saveDeliverySelection();
        state.notice = '';
        renderCart();
      });
      const copy = makeElement('span', 'delivery-option-copy');
      copy.append(makeElement('strong', '', option.label));
      if (option.kind === 'pickup') {
        copy.append(makeElement('small', '', 'Wybierz konkretny punkt odbioru.'));
      } else if (option.carrier === 'DHL eCommerce' && option.country !== 'PL' && ['BG', 'CY', 'DK', 'EE', 'FI', 'LT', 'LV', 'SE'].includes(option.country)) {
        copy.append(makeElement('small', '', 'DHL kieruje przesyłkę do lokalnego punktu partnera; w koszyku nie wybierasz konkretnego punktu.'));
      }
      if (option.estimatedDelivery) copy.append(makeElement('small', '', `Szacunkowo: ${option.estimatedDelivery}.`));
      label.append(input, copy, makeElement('strong', 'delivery-option-price', formatPrice(option.amount, option.currency)));
      deliveryOptionsElement.append(label);
    });

    const selected = selectedDeliveryOption();
    const selectedPickup = selected?.kind === 'pickup';
    if (deliveryPointNotice) deliveryPointNotice.hidden = !selectedPickup;
    if (deliveryPointLabel && selectedPickup) {
      const point = state.delivery.pickupPoint;
      deliveryPointLabel.textContent = point
        ? `Wybrano ${selected.carrier}: ${[point.id, point.address, point.postalCode, point.city].filter(Boolean).join(' · ')}`
        : `Punkt odbioru ${selected.carrier}`;
    }
    if (deliveryChoosePoint && selectedPickup) {
      const pointPickerReady = selected.pointSelectionReady === true;
      const sameProviderPoint = state.delivery.pickupPoint?.provider === (selected.id === 'inpost-pickup' ? 'inpost' : 'dpd');
      deliveryChoosePoint.disabled = !pointPickerReady;
      deliveryChoosePoint.textContent = pointPickerReady
        ? (sameProviderPoint ? 'Zmień punkt odbioru' : selected.id === 'dpd-pickup' ? 'Znajdź punkt DPD Pickup' : 'Wybierz punkt na mapie InPost')
        : 'Wybór punktu odbioru jest chwilowo niedostępny';
    }
    if (deliveryTotalRow) deliveryTotalRow.hidden = false;
    if (deliveryTotalLabel) deliveryTotalLabel.textContent = selected?.label || 'Dostawa';
    if (deliveryTotalElement) deliveryTotalElement.textContent = selected ? formatPrice(selected.amount, selected.currency) : 'Wybierz metodę';
    if (totalRow) totalRow.hidden = !selected;

    const currencies = cartCurrencies();
    const itemCurrency = currencies.values().next().value || 'pln';
    const subtotal = cartSubtotalMinor();
    if (totalElement) totalElement.textContent = selected && itemCurrency === selected.currency && currencies.size === 1 && state.items.every((item) => Number.isInteger(item.amount))
      ? (checkoutAmountExceeded(selected.amount) ? 'Maksymalna kwota płatności została osiągnięta' : formatPrice(subtotal + selected.amount, selected.currency))
      : 'Kwota przy płatności';
  }

  function renderCart() {
    if (!itemsElement || !countElement || !checkoutButton) return;
    itemsElement.replaceChildren();
    countElement.textContent = String(totalQuantity());
    if (countElement.parentElement) {
      countElement.parentElement.setAttribute('aria-label', `Koszyk, ${totalQuantity()} produktów`);
    }
    emptyElement.hidden = state.items.length > 0;
    if (summaryElement) summaryElement.hidden = state.items.length === 0;
    if (policyWrap) policyWrap.hidden = state.items.length === 0;
    if (invoiceWrap) invoiceWrap.hidden = state.items.length === 0;
    if (invoiceCheckbox) invoiceCheckbox.checked = state.invoiceRequested;
    const invoiceIsCompany = invoiceCustomerType?.value === 'company';
    if (invoiceDetails) invoiceDetails.hidden = !state.invoiceRequested || state.items.length === 0;
    if (invoiceCompanyFields) invoiceCompanyFields.hidden = !state.invoiceRequested || !invoiceIsCompany;
    if (invoiceBusinessName) invoiceBusinessName.required = state.invoiceRequested && invoiceIsCompany;
    if (invoiceTaxId) invoiceTaxId.required = state.invoiceRequested && invoiceIsCompany;
    const invoiceAvailability = document.getElementById('invoiceAvailability');
    if (invoiceAvailability) invoiceAvailability.textContent = '';
    renderDelivery();

    const currencies = cartCurrencies();
    const mixedCurrencies = currencies.size > 1;
    const currency = currencies.values().next().value || 'pln';
    const amountKnown = state.items.every((item) => Number.isInteger(item.amount));
    const subtotal = cartSubtotalMinor();
    if (subtotalElement) {
      subtotalElement.textContent = state.items.length && amountKnown && !mixedCurrencies
        ? (checkoutAmountExceeded() ? 'Maksymalna kwota płatności została osiągnięta' : formatPrice(subtotal, currency))
        : (state.items.length ? 'Sprawdź przy płatności' : formatPrice(0, 'pln'));
    }

    const summaryNote = document.getElementById('cartSummaryNote');
    if (summaryNote) {
      summaryNote.textContent = state.checkoutReady
        ? 'Płatność jest obsługiwana na bezpiecznej stronie Stripe. Pełny koszt zobaczysz przed zapłatą.'
        : 'Twój koszyk pozostaje zapisany. Płatność online jest chwilowo niedostępna.';
    }

    state.items.forEach((item, index) => {
      const row = makeElement('article', 'cart-item');
      if (item.imageUrl) {
        const imageLink = makeElement('a', 'cart-item-image');
        imageLink.href = item.productId ? productPath(item) : '/sklep';
        imageLink.setAttribute('aria-label', `Zobacz produkt: ${item.name}`);
        const image = document.createElement('img');
        image.src = item.imageUrl;
        image.alt = '';
        image.loading = 'lazy';
        image.referrerPolicy = 'no-referrer';
        imageLink.append(image);
        row.append(imageLink);
      }

      const info = makeElement('div', 'cart-item-info');
      const title = makeElement('strong', 'cart-item-name', item.name);
      if (item.productId) {
        const link = makeElement('a', 'cart-item-title-link');
        link.href = productPath(item);
        link.append(title);
        info.append(link);
      } else {
        info.append(title);
      }
      if (item.variant) info.append(makeElement('span', 'cart-item-variant', `Wariant: ${item.variant}`));
      info.append(makeElement('span', 'cart-item-unit-price', `${formatPrice(item.amount, item.currency)} · szt.`));

      const controls = makeElement('div', 'cart-item-actions');
      const decrease = makeElement('button', 'cart-quantity-button', '−');
      decrease.type = 'button';
      decrease.setAttribute('aria-label', `Zmniejsz liczbę: ${item.name}${item.variant ? `, ${item.variant}` : ''}`);
      decrease.addEventListener('click', () => changeQuantity(index, -1));
      const quantity = makeElement('span', 'cart-quantity', String(item.quantity));
      const increase = makeElement('button', 'cart-quantity-button', '+');
      increase.type = 'button';
      increase.setAttribute('aria-label', `Zwiększ liczbę: ${item.name}${item.variant ? `, ${item.variant}` : ''}`);
      increase.disabled = !canIncreaseQuantity(item);
      increase.addEventListener('click', () => changeQuantity(index, 1));
      const remove = makeElement('button', 'remove-item', 'Usuń');
      remove.type = 'button';
      remove.addEventListener('click', () => removeItem(index));
      controls.append(decrease, quantity, increase, remove);

      const lineTotal = makeElement('strong', 'cart-item-total', formatPrice(
        Number.isSafeInteger(item.amount) && Number.isSafeInteger(item.amount * item.quantity) ? item.amount * item.quantity : null,
        item.currency,
      ));
      row.append(info, controls, lineTotal);
      itemsElement.append(row);
    });

    const selectedDelivery = selectedDeliveryOption();
    const deliveryCurrencyMismatch = Boolean(selectedDelivery) && currency !== selectedDelivery.currency;
    const selectedPickupUnavailable = selectedDelivery?.kind === 'pickup' && !selectedDelivery.pointSelectionReady;
    const selectedPickupMissing = selectedDelivery?.kind === 'pickup' && !state.delivery.pickupPoint;
    const amountTooLarge = checkoutAmountExceeded(Number.isSafeInteger(selectedDelivery?.amount) ? selectedDelivery.amount : 0);
    const invoiceDataMissing = state.invoiceRequested && (
      !['individual', 'company'].includes(invoiceCustomerType?.value) ||
      (invoiceIsCompany && (!invoiceBusinessName?.value.trim() || !invoiceTaxId?.value.trim()))
    );
    checkoutButton.disabled = !state.items.length || !state.checkoutReady || mixedCurrencies || deliveryCurrencyMismatch || !selectedDelivery || selectedPickupUnavailable || selectedPickupMissing || amountTooLarge || invoiceDataMissing || !policiesAccepted?.checked || state.busy;
    if (!state.items.length) checkoutButton.textContent = 'Koszyk jest pusty';
    else if (state.busy) checkoutButton.textContent = 'Przygotowuję płatność…';
    else if (!state.checkoutReady) checkoutButton.textContent = 'Zakupy online niedostępne';
    else if (mixedCurrencies) checkoutButton.textContent = 'Użyj jednej waluty';
    else if (deliveryCurrencyMismatch) checkoutButton.textContent = 'Dostawa niedostępna';
    else if (selectedPickupUnavailable) checkoutButton.textContent = 'Wybierz inną dostawę';
    else if (selectedPickupMissing) checkoutButton.textContent = 'Wybierz punkt odbioru';
    else if (!selectedDelivery) checkoutButton.textContent = 'Wybierz metodę dostawy';
    else if (amountTooLarge) checkoutButton.textContent = 'Zmniejsz liczbę sztuk';
    else if (invoiceDataMissing) checkoutButton.textContent = 'Uzupełnij dane do faktury';
    else if (!policiesAccepted?.checked) checkoutButton.textContent = 'Potwierdź regulamin';
    else checkoutButton.textContent = 'Przejdź do płatności';
    checkoutButton.classList.toggle('is-unavailable', state.items.length > 0 && !state.checkoutReady);
    if (readinessNote) {
      readinessNote.replaceChildren();
      if (!state.checkoutReady && state.items.length) {
        readinessNote.append(makeElement('span', '', 'Sprzedaż internetowa jest chwilowo niedostępna. W sprawie produktu napisz do nas: '));
        const contactLink = makeElement('a', '', 'kontakt@rude-gp.pl');
        contactLink.href = 'mailto:kontakt@rude-gp.pl';
        readinessNote.append(contactLink);
      }
      readinessNote.hidden = state.checkoutReady || state.items.length === 0;
    }
    if (mixedCurrencies) {
      checkoutStatus.textContent = 'W jednym zamówieniu połącz produkty w tej samej walucie.';
    } else if (deliveryCurrencyMismatch) {
      checkoutStatus.textContent = 'Nie możemy obecnie obliczyć kosztu dostawy dla tych produktów.';
    } else if (!selectedDelivery && state.items.length) {
      checkoutStatus.textContent = 'Wybierz kraj i metodę dostawy.';
    } else if (selectedPickupUnavailable) {
      checkoutStatus.textContent = 'Wybór punktu odbioru jest chwilowo niedostępny. Wybierz inną metodę dostawy.';
    } else if (selectedPickupMissing) {
      checkoutStatus.textContent = 'Wybierz konkretny punkt odbioru na mapie.';
    } else if (amountTooLarge) {
      checkoutStatus.textContent = 'Łączna kwota zamówienia przekracza maksymalną kwotę transakcji. Zmniejsz liczbę sztuk.';
    } else if (state.notice) {
      checkoutStatus.textContent = state.notice;
    } else if (state.checkoutReady && state.items.length && !policiesAccepted?.checked) {
      checkoutStatus.textContent = 'Przed płatnością potwierdź regulamin oraz zapoznaj się z informacjami o zakupie.';
    } else {
      checkoutStatus.textContent = '';
    }
  }

  function openCart() {
    if (!backdrop || !dialog) return;
    if (backdrop.hidden) {
      state.lastFocusedElement = document.activeElement;
      state.previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    backdrop.hidden = false;
    document.getElementById('cartClose')?.focus();
  }

  function loadInpostScript() {
    return new Promise((resolve, reject) => {
      const existing = document.getElementById('inpostGeowidgetScript');
      if (customElements.get('inpost-geowidget') || existing?.dataset.loaded === 'true' || ['loaded', 'complete'].includes(existing?.readyState)) {
        resolve();
        return;
      }
      const script = existing || document.createElement('script');
      const timeout = window.setTimeout(() => reject(new Error('Mapa InPost nie odpowiedziała. Spróbuj ponownie za chwilę.')), 15000);
      script.addEventListener('load', () => {
        window.clearTimeout(timeout);
        script.dataset.loaded = 'true';
        resolve();
      }, { once: true });
      script.addEventListener('error', () => {
        window.clearTimeout(timeout);
        reject(new Error('Nie udało się załadować mapy InPost.'));
      }, { once: true });
      if (!existing) {
        script.id = 'inpostGeowidgetScript';
        script.src = 'https://geowidget.inpost-group.com/inpost-geowidget.js';
        script.async = true;
        document.head.append(script);
      }
    });
  }

  function handleInpostPoint(point) {
    const details = point?.address_details || {};
    const country = String(point?.country || state.delivery.country).toUpperCase();
    const address = point?.address?.line1 || [details.street, details.building_number].filter(Boolean).join(' ');
    const city = typeof details.city === 'string' ? details.city : '';
    const postalCode = typeof details.post_code === 'string' ? details.post_code : '';
    const pointId = typeof point?.name === 'string' ? point.name.trim() : '';
    if (country !== state.delivery.country || !/^[A-Za-z0-9._-]{2,80}$/.test(pointId) || !address || !city || !postalCode) {
      if (deliveryMapStatus) deliveryMapStatus.textContent = 'Nie udało się odczytać danych wybranego punktu. Wybierz go ponownie.';
      return;
    }
    state.delivery.pickupPoint = {
      provider: 'inpost',
      id: pointId,
      name: pointId,
      address: address.slice(0, 180),
      city: city.slice(0, 100),
      postalCode: postalCode.slice(0, 20),
      country,
    };
    saveDeliverySelection();
    state.notice = `Wybrano punkt InPost ${pointId}.`;
    closeDeliveryPointPicker();
    renderCart();
  }

  function selectDpdPoint(point) {
    if (!point || point.country !== state.delivery.country) {
      if (deliveryMapStatus) deliveryMapStatus.textContent = 'Ten punkt nie pasuje do wybranego kraju dostawy.';
      return;
    }
    state.delivery.pickupPoint = {
      provider: 'dpd',
      id: String(point.id || ''),
      name: String(point.name || point.id || ''),
      address: String(point.address || ''),
      city: String(point.city || ''),
      postalCode: String(point.postalCode || ''),
      country: state.delivery.country,
    };
    saveDeliverySelection();
    state.notice = `Wybrano punkt DPD Pickup ${state.delivery.pickupPoint.id}.`;
    closeDeliveryPointPicker();
    renderCart();
  }

  function renderDpdPickupPicker() {
    if (!deliveryPointMap) return;
    if (deliveryMapStatus) deliveryMapStatus.textContent = 'Podaj kod pocztowy i miasto, aby wyszukać aktywne punkty DPD Pickup.';
    const panel = makeElement('div', 'dpd-pickup-panel');
    const form = makeElement('form', 'dpd-pickup-search');
    const postalLabel = makeElement('label', 'dpd-pickup-field');
    postalLabel.append(makeElement('span', '', 'Kod pocztowy'));
    const postalInput = document.createElement('input');
    postalInput.type = 'text';
    postalInput.name = 'postalCode';
    postalInput.autocomplete = 'postal-code';
    postalInput.maxLength = 16;
    postalInput.required = true;
    postalInput.placeholder = 'np. 95-054';
    postalLabel.append(postalInput);

    const cityLabel = makeElement('label', 'dpd-pickup-field');
    cityLabel.append(makeElement('span', '', 'Miasto'));
    const cityInput = document.createElement('input');
    cityInput.type = 'text';
    cityInput.name = 'city';
    cityInput.autocomplete = 'address-level2';
    cityInput.maxLength = 70;
    cityInput.required = true;
    cityInput.placeholder = 'np. Wola Zaradzyńska';
    cityLabel.append(cityInput);

    const submit = makeElement('button', 'button button-dark dpd-pickup-submit', 'Szukaj punktów');
    submit.type = 'submit';
    form.append(postalLabel, cityLabel, submit);
    const results = makeElement('div', 'dpd-pickup-results');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const query = new URLSearchParams({
        country: state.delivery.country,
        postalCode: postalInput.value.trim(),
        city: cityInput.value.trim(),
      });
      submit.disabled = true;
      results.replaceChildren();
      if (deliveryMapStatus) deliveryMapStatus.textContent = 'Szukam dostępnych punktów DPD Pickup…';
      try {
        const response = await fetch(`/api/delivery/dpd-points?${query.toString()}`, {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.message || 'Nie udało się pobrać punktów DPD Pickup.');
        const points = Array.isArray(payload.points) ? payload.points : [];
        if (!points.length) {
          if (deliveryMapStatus) deliveryMapStatus.textContent = 'Nie znaleziono aktywnych punktów. Sprawdź kod pocztowy i miasto.';
          return;
        }
        if (deliveryMapStatus) deliveryMapStatus.textContent = `Znaleziono ${points.length} dostępnych punktów. Wybierz jeden, aby zapisać go w zamówieniu.`;
        points.forEach((point) => {
          const option = makeElement('button', 'dpd-pickup-result');
          option.type = 'button';
          const heading = makeElement('strong', '', point.name || point.id);
          const address = makeElement('span', '', [point.address, point.postalCode, point.city].filter(Boolean).join(', '));
          option.append(heading, address);
          if (point.partner) option.append(makeElement('small', '', point.partner));
          option.addEventListener('click', () => selectDpdPoint(point));
          results.append(option);
        });
      } catch (error) {
        if (deliveryMapStatus) deliveryMapStatus.textContent = error.message || 'Nie udało się pobrać punktów DPD Pickup.';
      } finally {
        submit.disabled = false;
      }
    });
    panel.append(form, results);
    deliveryPointMap.replaceChildren(panel);
    postalInput.focus();
  }

  async function openDeliveryPointPicker() {
    const selected = selectedDeliveryOption();
    if (!selected || selected.kind !== 'pickup' || selected.pointSelectionReady !== true || !deliveryPointBackdrop || !deliveryPointMap || !deliveryPointDialog) return;
    state.pointPickerFocus = document.activeElement;
    deliveryPointBackdrop.hidden = false;
    deliveryPointMap.replaceChildren();
    const dialogTitle = document.getElementById('deliveryPointDialogTitle');
    if (dialogTitle) dialogTitle.textContent = selected.id === 'dpd-pickup' ? 'Znajdź punkt DPD Pickup' : 'Wybierz punkt InPost';
    deliveryPointClose?.focus();
    if (selected.id === 'dpd-pickup') {
      renderDpdPickupPicker();
      return;
    }
    if (!state.delivery.inpostGeowidgetToken) {
      if (deliveryMapStatus) deliveryMapStatus.textContent = 'Mapa punktów jest chwilowo niedostępna. Wybierz inną metodę dostawy lub spróbuj ponownie później.';
      return;
    }
    if (deliveryMapStatus) deliveryMapStatus.textContent = 'Ładowanie mapy InPost…';
    try {
      if (!document.getElementById('inpostGeowidgetStyles')) {
        const stylesheet = document.createElement('link');
        stylesheet.id = 'inpostGeowidgetStyles';
        stylesheet.rel = 'stylesheet';
        stylesheet.href = 'https://geowidget.inpost-group.com/inpost-geowidget.css';
        document.head.append(stylesheet);
      }
      await loadInpostScript();
      if (!customElements.get('inpost-geowidget')) {
        let definitionTimeout;
        try {
          await Promise.race([
            customElements.whenDefined('inpost-geowidget'),
            new Promise((_, reject) => {
              definitionTimeout = window.setTimeout(() => reject(new Error('Nie udało się otworzyć mapy punktów. Spróbuj ponownie później lub wybierz inną metodę dostawy.')), 12000);
            }),
          ]);
        } finally {
          window.clearTimeout(definitionTimeout);
        }
      }
      const widget = document.createElement('inpost-geowidget');
      widget.id = 'rudeGiftInpostGeowidget';
      widget.setAttribute('token', state.delivery.inpostGeowidgetToken);
      widget.setAttribute('config', 'parcelCollect');
      widget.setAttribute('language', 'pl');
      widget.setAttribute('country', state.delivery.country);
      widget.setAttribute('onpoint', 'rudeGiftInpostPointSelected');
      window.rudeGiftInpostPointSelected = handleInpostPoint;
      deliveryPointMap.replaceChildren(widget);
      if (deliveryMapStatus) deliveryMapStatus.textContent = 'Wybierz punkt na mapie. Dostępność zależy od kraju i przewoźnika.';
    } catch (error) {
      if (deliveryMapStatus) deliveryMapStatus.textContent = error.message || 'Nie udało się uruchomić mapy InPost.';
    }
  }

  function closeDeliveryPointPicker() {
    if (!deliveryPointBackdrop || deliveryPointBackdrop.hidden) return;
    deliveryPointBackdrop.hidden = true;
    if (state.pointPickerFocus instanceof HTMLElement) state.pointPickerFocus.focus();
  }

  function closeCart() {
    if (!backdrop || backdrop.hidden) return;
    closeDeliveryPointPicker();
    backdrop.hidden = true;
    document.body.style.overflow = state.previousBodyOverflow;
    if (state.lastFocusedElement instanceof HTMLElement) state.lastFocusedElement.focus();
  }

  function changeQuantity(index, delta) {
    const item = state.items[index];
    if (!item) return;
    const nextQuantity = item.quantity + delta;
    let changed = true;
    if (nextQuantity < 1) state.items.splice(index, 1);
    else if (!Number.isSafeInteger(nextQuantity)) {
      state.notice = 'Nie można zwiększyć liczby sztuk bardziej.';
      changed = false;
    } else if (delta > 0 && !canIncreaseQuantity(item)) {
      state.notice = 'Łączna kwota zamówienia przekroczyłaby maksymalną kwotę transakcji.';
      changed = false;
    } else item.quantity = nextQuantity;
    if (changed) state.notice = '';
    saveCart();
    renderCart();
  }

  function removeItem(index) {
    state.items.splice(index, 1);
    state.notice = '';
    saveCart();
    renderCart();
  }

  function addItem(product, selectedVariant = {}) {
    if (!product || typeof product.priceId !== 'string' || !/^price_[A-Za-z0-9]+$/.test(product.priceId)) {
      state.notice = 'Cena tego produktu jest chwilowo niedostępna.';
      openCart();
      renderCart();
      return false;
    }
    const variant = typeof selectedVariant.label === 'string' ? selectedVariant.label : '';
    const currency = typeof selectedVariant.currency === 'string' ? selectedVariant.currency.toLowerCase() : '';
    const amount = selectedVariant.amount;
    if (!/^[a-z]{3}$/.test(currency) || !Number.isSafeInteger(amount) || amount < 0) {
      state.notice = 'Nie udało się odczytać aktualnej ceny wariantu.';
      openCart();
      renderCart();
      return false;
    }

    const existing = state.items.find((item) => item.priceId === product.priceId && item.variant === variant);
    if (existing) {
      if (!canIncreaseQuantity(existing)) {
        state.notice = 'Nie można dodać kolejnej sztuki — koszyk osiągnął maksymalną kwotę płatności.';
        openCart();
        renderCart();
        return false;
      }
      existing.quantity += 1;
      existing.amount = amount;
    } else {
      if (state.items.length >= 20) {
        state.notice = 'Koszyk może zawierać maksymalnie 20 różnych wariantów.';
        openCart();
        renderCart();
        return false;
      }
      if (checkoutAmountExceeded(Number.isSafeInteger(selectedDeliveryOption()?.amount) ? selectedDeliveryOption().amount : 0) ||
          (Number.isSafeInteger(cartSubtotalMinor()) && cartSubtotalMinor() + amount > maxCheckoutAmountMinor - (Number.isSafeInteger(selectedDeliveryOption()?.amount) ? selectedDeliveryOption().amount : 0))) {
        state.notice = 'Nie można dodać produktu — koszyk osiągnął maksymalną kwotę płatności.';
        openCart();
        renderCart();
        return false;
      }
      state.items.push({
        priceId: product.priceId,
        productId: typeof product.productId === 'string' ? product.productId : '',
        name: typeof product.name === 'string' ? product.name : 'Produkt',
        variant,
        amount,
        currency,
        imageUrl: validImageUrl(product.imageUrl),
        quantity: 1,
      });
    }
    state.notice = 'Dodano produkt do koszyka.';
    saveCart();
    renderCart();
    openCart();
    return true;
  }

  async function loadReadiness() {
    try {
      const response = await fetch('/api/store-info', { headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (!response.ok) return;
      const payload = await response.json();
      state.checkoutReady = Boolean(payload.readiness?.checkoutReady);
      state.delivery = {
        country: state.delivery.country,
        methodId: state.delivery.methodId,
        currency: typeof payload.delivery?.currency === 'string' ? payload.delivery.currency : 'pln',
        ratesConfirmed: payload.delivery?.ratesConfirmed === true,
        ratesNote: typeof payload.delivery?.ratesNote === 'string' ? payload.delivery.ratesNote : '',
        inpostGeowidgetToken: typeof payload.delivery?.inpostGeowidgetToken === 'string' ? payload.delivery.inpostGeowidgetToken : '',
        pickupPoint: state.delivery.pickupPoint || null,
        countries: payload.delivery?.countries && typeof payload.delivery.countries === 'object' ? payload.delivery.countries : {},
        optionsByCountry: payload.delivery?.optionsByCountry && typeof payload.delivery.optionsByCountry === 'object' ? payload.delivery.optionsByCountry : {},
      };
    } catch {
      state.checkoutReady = false;
    }
    renderCart();
  }

  function checkoutAttemptFor(payload) {
    const fingerprint = JSON.stringify(payload);
    const now = Date.now();
    let stored = state.checkoutAttempt;
    try {
      const parsed = JSON.parse(sessionStorage.getItem(checkoutAttemptStorageKey) || 'null');
      if (parsed && typeof parsed === 'object') stored = parsed;
    } catch {}
    if (stored && stored.fingerprint === fingerprint && /^[a-f0-9]{32}$/i.test(stored.key || '') &&
        Number.isFinite(stored.createdAt) && now >= stored.createdAt && now - stored.createdAt < 24 * 60 * 60_000) {
      state.checkoutAttempt = stored;
      return stored.key;
    }
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    const attempt = {
      fingerprint,
      key: Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''),
      createdAt: now,
    };
    state.checkoutAttempt = attempt;
    try { sessionStorage.setItem(checkoutAttemptStorageKey, JSON.stringify(attempt)); } catch {}
    return attempt.key;
  }

  function clearCheckoutAttempt(key) {
    if (state.checkoutAttempt?.key === key) state.checkoutAttempt = null;
    try {
      const stored = JSON.parse(sessionStorage.getItem(checkoutAttemptStorageKey) || 'null');
      if (!key || stored?.key === key) sessionStorage.removeItem(checkoutAttemptStorageKey);
    } catch {}
  }

  async function beginCheckout() {
    if (checkoutButton?.disabled) return;
    if (!policiesAccepted?.checked) {
      state.notice = 'Zaznacz potwierdzenie regulaminu i informacji o zakupie, aby przejść do płatności.';
      renderCart();
      policiesAccepted?.focus();
      return;
    }
    state.busy = true;
    state.notice = 'Przygotowuję bezpieczną płatność…';
    renderCart();
    const checkoutPayload = {
      acceptedPolicies: policiesAccepted.checked,
      invoiceRequested: state.invoiceRequested,
      invoiceType: state.invoiceRequested ? invoiceCustomerType?.value : undefined,
      invoiceBusinessName: state.invoiceRequested && invoiceCustomerType?.value === 'company' ? invoiceBusinessName?.value.trim() : undefined,
      invoiceTaxId: state.invoiceRequested && invoiceCustomerType?.value === 'company' ? invoiceTaxId?.value.trim() : undefined,
      deliveryCountry: state.delivery.country,
      deliveryMethodId: state.delivery.methodId,
      pickupPoint: state.delivery.pickupPoint || null,
      items: state.items.map((item) => ({
        priceId: item.priceId,
        productId: item.productId,
        variant: item.variant,
        quantity: item.quantity,
      })),
    };
    const idempotencyKey = checkoutAttemptFor(checkoutPayload);
    let preserveAttempt = true;
    try {
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(checkoutPayload),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload.url !== 'string') {
        preserveAttempt = response.status >= 500;
        throw new Error(payload.message || 'Nie udało się rozpocząć płatności. Spróbuj ponownie.');
      }
      preserveAttempt = false;
      clearCheckoutAttempt(idempotencyKey);
      window.location.assign(payload.url);
    } catch (error) {
      if (!preserveAttempt) clearCheckoutAttempt(idempotencyKey);
      state.notice = error.message || 'Nie udało się rozpocząć płatności. Spróbuj ponownie.';
      state.busy = false;
      renderCart();
    }
  }

  document.getElementById('cartOpen')?.addEventListener('click', openCart);
  invoiceCheckbox?.addEventListener('change', () => {
    state.invoiceRequested = invoiceCheckbox.checked;
    try { localStorage.setItem(invoiceStorageKey, String(state.invoiceRequested)); } catch {}
    if (!state.invoiceRequested) {
      if (invoiceCustomerType) invoiceCustomerType.value = 'individual';
      if (invoiceBusinessName) invoiceBusinessName.value = '';
      if (invoiceTaxId) invoiceTaxId.value = '';
    }
    state.notice = '';
    renderCart();
  });
  invoiceCustomerType?.addEventListener('change', () => {
    if (invoiceCustomerType.value !== 'company') {
      if (invoiceBusinessName) invoiceBusinessName.value = '';
      if (invoiceTaxId) invoiceTaxId.value = '';
    }
    state.notice = '';
    renderCart();
  });
  [invoiceBusinessName, invoiceTaxId].forEach((input) => input?.addEventListener('input', () => {
    state.notice = '';
    renderCart();
  }));
  document.getElementById('cartClose')?.addEventListener('click', closeCart);
  document.getElementById('cartContinue')?.addEventListener('click', closeCart);
  document.getElementById('cartEmptyShopLink')?.addEventListener('click', closeCart);
  backdrop?.addEventListener('click', (event) => {
    if (event.target === backdrop) closeCart();
  });
  checkoutButton?.addEventListener('click', beginCheckout);
  deliveryChoosePoint?.addEventListener('click', openDeliveryPointPicker);
  deliveryPointClose?.addEventListener('click', closeDeliveryPointPicker);
  deliveryPointBackdrop?.addEventListener('click', (event) => {
    if (event.target === deliveryPointBackdrop) closeDeliveryPointPicker();
  });
  deliveryCountrySelect?.addEventListener('change', () => {
    state.delivery.country = deliveryCountrySelect.value;
    state.delivery.methodId = '';
    state.delivery.pickupPoint = null;
    saveDeliverySelection();
    state.notice = '';
    renderCart();
  });
  policiesAccepted?.addEventListener('change', () => {
    state.notice = '';
    renderCart();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && deliveryPointBackdrop && !deliveryPointBackdrop.hidden) {
      closeDeliveryPointPicker();
      return;
    }
    if (event.key === 'Escape' && backdrop && !backdrop.hidden) {
      closeCart();
      return;
    }
    if (event.key !== 'Tab' || !backdrop || backdrop.hidden || !dialog) return;
    if (deliveryPointBackdrop && !deliveryPointBackdrop.hidden && deliveryPointDialog) {
      const mapFocusable = Array.from(deliveryPointDialog.querySelectorAll('button:not(:disabled), [tabindex]:not([tabindex="-1"])'))
        .filter((element) => !element.hasAttribute('hidden'));
      if (!mapFocusable.length) return;
      const first = mapFocusable[0];
      const last = mapFocusable[mapFocusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !deliveryPointDialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !deliveryPointDialog.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
      return;
    }
    const focusable = Array.from(dialog.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])'))
      .filter((element) => !element.hasAttribute('hidden'));
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  window.addEventListener('storage', (event) => {
    if (event.key === storageKey) {
      state.items = readCart();
      renderCart();
    }
  });

  window.RudeGiftCart = Object.freeze({
    addItem,
    open: openCart,
    close: closeCart,
    clear() {
      state.items = [];
      state.notice = '';
      saveCart();
      renderCart();
    },
    count: totalQuantity,
  });

  renderCart();
  loadReadiness();
})();
