const privacyNoticeKey = 'rude-gift-print-privacy-notice-v2';
const privacyNoticeVersion = 2;
const privacyNoticeLifetime = 180 * 24 * 60 * 60 * 1000;

async function loadStoreInfo() {
  try {
    const response = await fetch('/api/store-info', { headers: { Accept: 'application/json' } });
    if (!response.ok) return;
    const payload = await response.json();
    const info = payload.storeInfo || {};
    const checkoutAvailabilityNotice = document.getElementById('checkoutAvailabilityNotice');
    const isPlaceholder = (value) => typeof value !== 'string' || !value.trim();
    const brandName = isPlaceholder(info.brandName) ? 'Rude Gift Print' : info.brandName;
    const companyName = isPlaceholder(info.companyName) ? '' : info.companyName;

    document.querySelectorAll('[data-brand-name]').forEach((node) => {
      node.textContent = brandName;
      node.setAttribute('aria-label', brandName);
    });
    document.querySelectorAll('[data-company-name]').forEach((node) => {
      node.textContent = companyName;
      node.hidden = !companyName;
    });
    const titleSuffix = document.querySelector('title')?.dataset.titleSuffix;
    if (titleSuffix) document.title = `${brandName} — ${titleSuffix}`;
    document.querySelectorAll('[data-info]').forEach((node) => {
      const field = node.getAttribute('data-info');
      const value = info[field];
      if (field === 'corporateGroupDisclosure' && (typeof value !== 'string' || !value.trim())) {
        node.textContent = 'Rude sp. z o.o. nie należy do formalnej grupy spółek.';
      } else if (typeof value === 'string') {
        node.textContent = value;
      }
    });

    const legalInfoReady = Boolean(payload.readiness?.legalInfoReady);
    if (checkoutAvailabilityNotice) {
      const checkoutReady = payload.readiness?.checkoutReady === true;
      checkoutAvailabilityNotice.hidden = checkoutReady;
      if (!checkoutReady) {
        checkoutAvailabilityNotice.replaceChildren(
          document.createTextNode('Zamówienia online są obecnie wstrzymane. W sprawach zakupów, zwrotów lub reklamacji skontaktuj się z nami: '),
        );
        const email = document.createElement('a');
        email.href = `mailto:${info.email || 'kontakt@rude-gp.pl'}`;
        email.textContent = info.email || 'kontakt@rude-gp.pl';
        const separator = document.createTextNode(' lub ');
        const phone = document.createElement('a');
        phone.href = `tel:${String(info.phone || '42 207 0250').replace(/[^+\d]/g, '')}`;
        phone.textContent = info.phone || '42 207 0250';
        checkoutAvailabilityNotice.append(email, separator, phone, document.createTextNode('.'));
      }
    }
    const robotsMeta = document.querySelector('meta[name="robots"]');
    if (robotsMeta) robotsMeta.content = legalInfoReady ? 'index, follow' : 'noindex, nofollow';
    const supportForm = document.getElementById('supportRequestForm');
    const supportPending = document.querySelector('[data-support-pending]');
    if (supportForm) supportForm.hidden = false;
    if (supportPending) supportPending.hidden = true;
    document.querySelectorAll('[data-info-row]').forEach((row) => {
      const readyOnly = row.hasAttribute('data-info-ready-only');
      const fields = Array.from(row.querySelectorAll('[data-info]'));
      row.hidden = readyOnly
        ? !legalInfoReady
        : fields.some((field) => isPlaceholder(field.textContent));
    });
  } catch {
    const checkoutAvailabilityNotice = document.getElementById('checkoutAvailabilityNotice');
    if (checkoutAvailabilityNotice) {
      checkoutAvailabilityNotice.textContent = 'Nie możemy teraz potwierdzić dostępności zakupów online. Spróbuj ponownie za chwilę.';
      checkoutAvailabilityNotice.hidden = false;
    }
    const supportPending = document.querySelector('[data-support-pending]');
    if (supportPending) supportPending.hidden = true;
  }
}

function readPrivacyNotice() {
  try {
    const notice = JSON.parse(localStorage.getItem(privacyNoticeKey) || 'null');
    if (
      notice?.version === privacyNoticeVersion &&
      notice.acknowledged === true &&
      Number.isFinite(notice.savedAt) &&
      Date.now() - notice.savedAt < privacyNoticeLifetime
    ) return notice;
  } catch {
    // The notice remains usable when local storage is unavailable.
  }
  return null;
}

function acknowledgePrivacyNotice() {
  const notice = {
    version: privacyNoticeVersion,
    acknowledged: true,
    savedAt: Date.now(),
  };
  try {
    localStorage.setItem(privacyNoticeKey, JSON.stringify(notice));
  } catch {
    // Dismissing the notice applies for this visit when storage is unavailable.
  }
  document.getElementById('privacyNotice')?.remove();
  document.getElementById('cookieSettingsBackdrop')?.setAttribute('hidden', '');
}

function buildCookieInterface() {
  const banner = document.createElement('section');
  banner.className = 'cookie-banner';
  banner.id = 'privacyNotice';
  banner.setAttribute('role', 'region');
  banner.setAttribute('aria-labelledby', 'privacyNoticeTitle');
  banner.innerHTML = `
    <div class="cookie-banner-copy">
      <p class="cookie-kicker">TWOJA PRYWATNOŚĆ</p>
      <h2 id="privacyNoticeTitle">Informacja o cookies i pamięci przeglądarki.</h2>
      <p>Sklep zapisuje koszyk i wybór dostawy. Nie używamy analityki ani reklam. Zdjęcia i mapa punktów mogą łączyć się z zewnętrznymi serwerami.</p>
    </div>
    <div class="cookie-actions">
      <button class="cookie-button cookie-button-quiet" type="button" data-cookie-details>Szczegóły</button>
      <button class="cookie-button cookie-button-primary" type="button" data-cookie-acknowledge>Rozumiem</button>
    </div>`;

  const backdrop = document.createElement('div');
  backdrop.className = 'cookie-settings-backdrop';
  backdrop.id = 'cookieSettingsBackdrop';
  backdrop.hidden = true;
  backdrop.innerHTML = `
    <section class="cookie-settings" role="dialog" aria-modal="true" aria-labelledby="cookieSettingsTitle" aria-describedby="cookieSettingsIntro">
      <div class="cookie-settings-heading">
        <div><p class="cookie-kicker">RUDE GIFT PRINT</p><h2 id="cookieSettingsTitle">Cookies i pamięć przeglądarki</h2></div>
        <button class="cookie-close" type="button" aria-label="Zamknij informacje" data-cookie-close>×</button>
      </div>
      <p class="cookie-settings-intro" id="cookieSettingsIntro">Poniżej opisujemy, co zapisuje sklep i z jakimi zewnętrznymi usługami może połączyć się przeglądarka.</p>
      <div class="cookie-option cookie-option-locked">
        <div><strong>Pamięć niezbędna</strong><p>Koszyk, wybrany kraj i metoda dostawy oraz zapamiętanie zamknięcia tej informacji.</p></div>
        <span class="cookie-locked-label">Używana</span>
      </div>
      <div class="cookie-option">
        <div><strong>Usługi zewnętrzne</strong><p>Zdjęcia mogą być pobierane z Unsplash lub hostów wskazanych w Stripe. Po otwarciu wyboru punktu przeglądarka pobiera mapę z serwerów InPost. Te połączenia mogą przekazać dostawcy adres IP i techniczne dane żądania.</p></div>
      </div>
      <p class="cookie-settings-note">W obecnej wersji sklepu nie ma aktywnych narzędzi analitycznych ani reklamowych. Płatność odbywa się na stronie Stripe.</p>
      <div class="cookie-settings-actions">
        <button class="cookie-button cookie-button-primary" type="button" data-cookie-acknowledge>Rozumiem</button>
      </div>
      <a class="cookie-policy-link" href="/informacje#prywatnosc">Informacje o prywatności i cookies</a>
    </section>`;

  document.body.append(banner, backdrop);

  const saved = readPrivacyNotice();
  if (saved) banner.remove();

  let focusBeforeSettings = null;
  const openSettings = () => {
    focusBeforeSettings = document.activeElement;
    backdrop.hidden = false;
    backdrop.querySelector('[data-cookie-close]').focus();
  };
  const closeSettings = () => {
    backdrop.hidden = true;
    if (focusBeforeSettings instanceof HTMLElement) focusBeforeSettings.focus();
  };
  const finishNotice = () => {
    const returnFocus = focusBeforeSettings instanceof HTMLElement ? focusBeforeSettings : document.activeElement;
    acknowledgePrivacyNotice();
    if (returnFocus instanceof HTMLElement && returnFocus.isConnected) returnFocus.focus();
    else document.querySelector('.store-brand, .wordmark')?.focus();
  };

  banner.querySelector('[data-cookie-details]').addEventListener('click', openSettings);
  banner.querySelector('[data-cookie-acknowledge]').addEventListener('click', finishNotice);
  backdrop.querySelector('[data-cookie-close]').addEventListener('click', closeSettings);
  backdrop.querySelector('[data-cookie-acknowledge]').addEventListener('click', finishNotice);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeSettings();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !backdrop.hidden) closeSettings();
  });
  backdrop.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || backdrop.hidden) return;
    const focusable = Array.from(backdrop.querySelectorAll('button:not(:disabled), input:not(:disabled), a[href]'))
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
  document.querySelectorAll('[data-open-cookie-info]').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      openSettings();
    });
  });
}

loadStoreInfo();
buildCookieInterface();
