const loginPanel = document.getElementById('adminLogin');
const setupPanel = document.getElementById('adminSetup');
const dashboard = document.getElementById('adminDashboard');
const loginForm = document.getElementById('adminLoginForm');
const loginError = document.getElementById('loginError');
const adminMfaField = document.getElementById('adminMfaField');
const adminOtpInput = document.getElementById('adminOtp');
const ordersList = document.getElementById('ordersList');
const ordersEmpty = document.getElementById('ordersEmpty');
const adminNotice = document.getElementById('adminNotice');
const orderSearch = document.getElementById('orderSearch');
const orderStatusFilter = document.getElementById('orderStatusFilter');
const ordersView = document.getElementById('ordersView');
const homepageView = document.getElementById('homepageView');
const supportView = document.getElementById('supportView');
const sizeGuideView = document.getElementById('sizeGuideView');
const retentionView = document.getElementById('retentionView');
const homepageSlidesContainer = document.getElementById('homepageSlides');
const homepageStatus = document.getElementById('homepageStatus');
const saveHomepageButton = document.getElementById('saveHomepage');
const addHomepageSlideButton = document.getElementById('addHomepageSlide');
const sizeGuideDepartment = document.getElementById('sizeGuideDepartment');
const sizeGuideCategory = document.getElementById('sizeGuideCategory');
const sizeGuideEditor = document.getElementById('sizeGuideEditor');
const sizeGuideStatus = document.getElementById('sizeGuideStatus');
const saveSizeGuideButton = document.getElementById('saveSizeGuide');
const retentionSummary = document.getElementById('retentionSummary');
const retentionPolicies = document.getElementById('retentionPolicies');
const retentionActionStatus = document.getElementById('retentionActionStatus');
const runRetentionButton = document.getElementById('runRetentionNow');
let orders = [];
let supportRequests = [];
let secureLoginAvailable = true;
let ordersLoading = false;
let supportRequestsLoading = false;
let homepageSlides = [];
let homepageLoaded = false;
let homepageLoading = false;
let homepageSaving = false;
let sizeGuides = {};
let sizeGuidesLoaded = false;
let sizeGuidesLoading = false;
let sizeGuideSaving = false;
let retentionLoading = false;
const pendingHomepageImages = new Map();
const homepagePreviewUrls = new Map();
const pendingSizeGuideImages = new Map();
const sizeGuidePreviewUrls = new Map();

const fulfillmentLabels = {
  waiting: 'Oczekuje na płatność',
  new: 'Nowe',
  processing: 'Kompletowanie',
  packed: 'Spakowane',
  shipped: 'Wysłane',
  delivered: 'Dostarczone',
  cancelled: 'Anulowane',
};
const trackingPages = {
  'dhl-ecommerce': 'https://www.dhl.com/pl-pl/home/tracking.html',
  'dpd-courier': 'https://tracktrace.dpd.com.pl/',
  'dpd-pickup': 'https://tracktrace.dpd.com.pl/',
  'inpost-pickup': 'https://inpost.pl/sledzenie-przesylek',
  'inpost-courier': 'https://inpost.pl/sledzenie-przesylek',
};
const paymentLabels = {
  paid: 'Opłacone',
  no_payment_required: 'Opłacone',
  unpaid: 'Nieopłacone',
  failed: 'Płatność nieudana',
  expired: 'Sesja wygasła',
};
const invoiceIssueLabels = {
  awaiting_payment: 'Oczekuje na płatność',
  manual_pending: 'Do ręcznego wystawienia i wysłania',
  issued: 'Wystawiona, oczekuje na wysłanie',
  sent: 'Wystawiona i wysłana przez pracownika',
};

function setPanel({ setup = false, login = false, app = false } = {}) {
  setupPanel.hidden = !setup;
  loginPanel.hidden = !login;
  dashboard.hidden = !app;
}

function makeElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setAdminView(viewName) {
  const showHomepage = viewName === 'homepage';
  const showSupport = viewName === 'support';
  const showSizeGuides = viewName === 'size-guides';
  const showRetention = viewName === 'retention';
  ordersView.hidden = showHomepage || showSupport || showSizeGuides || showRetention;
  homepageView.hidden = !showHomepage;
  supportView.hidden = !showSupport;
  sizeGuideView.hidden = !showSizeGuides;
  retentionView.hidden = !showRetention;
  document.querySelectorAll('[data-admin-view]').forEach((button) => {
    button.setAttribute('aria-current', button.dataset.adminView === viewName ? 'page' : 'false');
  });
  if (showHomepage) loadHomepageEditor();
  if (showSupport) loadSupportRequests();
  if (showSizeGuides) loadAdminSizeGuides();
  if (showRetention) loadAdminRetention();
}

const sizeGuideDepartmentLabels = { men: 'Męskie', women: 'Damskie', kids: 'Dziecięce' };
const sizeGuideCategoryLabels = { pants: 'Spodnie', blouses: 'Bluzki', hoodies: 'Bluzy' };

function clearSizeGuidePreview(key) {
  const previewUrl = sizeGuidePreviewUrls.get(key);
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  sizeGuidePreviewUrls.delete(key);
}

function renderSizeGuideEditor() {
  if (!sizeGuideEditor) return;
  const key = `${sizeGuideDepartment.value}.${sizeGuideCategory.value}`;
  const guide = sizeGuides[key];
  if (!guide) {
    sizeGuideEditor.replaceChildren(makeElement('p', 'admin-data-note', 'Nie udało się odczytać tej kategorii. Odśwież panel.'));
    return;
  }
  const pending = pendingSizeGuideImages.get(key);
  const imageUrl = pending?.remove ? '' : (pending?.previewUrl || pending?.uploadedImage || guide.image || '');
  const preview = makeElement('div', 'admin-size-guide-preview');
  if (imageUrl) {
    const image = document.createElement('img');
    image.src = imageUrl;
    image.alt = `Podgląd tabeli rozmiarów — ${sizeGuideDepartmentLabels[guide.department]} / ${sizeGuideCategoryLabels[guide.category]}`;
    image.loading = 'lazy';
    preview.append(image);
  } else {
    preview.append(makeElement('p', '', pending?.remove ? 'Grafika zostanie usunięta po zapisaniu.' : 'Nie dodano jeszcze grafiki do tej grupy.'));
  }

  const uploadLabel = makeElement('label', 'admin-size-guide-upload', 'Wgraj grafikę tabeli rozmiarów');
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/jpeg,image/png,image/webp';
  fileInput.setAttribute('aria-label', 'Wybierz grafikę tabeli rozmiarów');
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      sizeGuideStatus.textContent = 'Wybierz plik JPG, PNG lub WebP.';
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      sizeGuideStatus.textContent = 'Grafika może mieć maksymalnie 3 MB.';
      return;
    }
    clearSizeGuidePreview(key);
    const previewUrl = URL.createObjectURL(file);
    sizeGuidePreviewUrls.set(key, previewUrl);
    pendingSizeGuideImages.set(key, { file, previewUrl, uploadedImage: '' });
    sizeGuideStatus.textContent = 'Grafika wybrana. Zapisz, aby dodać ją do produktów.';
    renderSizeGuideEditor();
  });
  uploadLabel.append(fileInput);

  const removeButton = makeElement('button', 'admin-size-guide-remove', pending?.remove ? 'Anuluj usunięcie' : (pending?.file ? 'Anuluj zmianę' : 'Usuń grafikę'));
  removeButton.type = 'button';
  removeButton.hidden = !imageUrl && !pending?.remove;
  removeButton.addEventListener('click', () => {
    if (pending?.remove) {
      pendingSizeGuideImages.delete(key);
      sizeGuideStatus.textContent = 'Anulowano usunięcie grafiki.';
    } else if (pending?.file) {
      clearSizeGuidePreview(key);
      pendingSizeGuideImages.delete(key);
      sizeGuideStatus.textContent = 'Anulowano zmianę grafiki.';
    } else {
      pendingSizeGuideImages.set(key, { remove: true });
      sizeGuideStatus.textContent = 'Grafika zostanie usunięta po zapisaniu.';
    }
    renderSizeGuideEditor();
  });
  sizeGuideEditor.replaceChildren(preview, uploadLabel, removeButton);
  saveSizeGuideButton.disabled = sizeGuideSaving || !pending;
}

async function loadAdminSizeGuides() {
  if (sizeGuidesLoaded || sizeGuidesLoading) return;
  sizeGuidesLoading = true;
  sizeGuideStatus.textContent = 'Wczytuję grafiki…';
  try {
    const response = await fetch('/api/admin/size-guides', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) { setPanel({ login: true }); return; }
    if (!response.ok || !payload.guides) throw new Error(payload.message || 'Nie udało się wczytać grafik rozmiarów.');
    sizeGuides = payload.guides;
    sizeGuidesLoaded = true;
    renderSizeGuideEditor();
    sizeGuideStatus.textContent = 'Wybierz dział i kategorię, dodaj grafikę i zapisz.';
  } catch (error) {
    sizeGuideStatus.textContent = error.message || 'Nie udało się wczytać grafik.';
  } finally {
    sizeGuidesLoading = false;
  }
}

async function uploadSizeGuideImage(file) {
  const response = await fetch('/api/admin/size-guides/images', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ imageData: await readHomepageImage(file) }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || typeof payload.image !== 'string') throw new Error(payload.message || 'Nie udało się wgrać grafiki.');
  return payload.image;
}

async function saveAdminSizeGuide() {
  const key = `${sizeGuideDepartment.value}.${sizeGuideCategory.value}`;
  const pending = pendingSizeGuideImages.get(key);
  if (sizeGuideSaving || !pending) return;
  sizeGuideSaving = true;
  saveSizeGuideButton.disabled = true;
  sizeGuideStatus.textContent = 'Zapisuję grafikę…';
  try {
    const currentGuide = sizeGuides[key] || { department: sizeGuideDepartment.value, category: sizeGuideCategory.value, image: '' };
    let image = currentGuide.image || '';
    if (pending.remove) {
      image = '';
    } else if (pending.file) {
      pending.uploadedImage ||= await uploadSizeGuideImage(pending.file);
      image = pending.uploadedImage;
    }
    const response = await fetch('/api/admin/size-guides', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ department: sizeGuideDepartment.value, category: sizeGuideCategory.value, image }),
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 401) { setPanel({ login: true }); return; }
    if (!response.ok || !result.guide) throw new Error(result.message || 'Nie udało się zapisać grafiki.');
    sizeGuides[key] = result.guide;
    clearSizeGuidePreview(key);
    pendingSizeGuideImages.delete(key);
    sizeGuideStatus.textContent = image ? 'Zapisano. Grafika pojawi się na stronach produktów w tej grupie.' : 'Usunięto grafikę z tej grupy produktów.';
  } catch (error) {
    sizeGuideStatus.textContent = error.message || 'Nie udało się zapisać grafiki.';
  } finally {
    sizeGuideSaving = false;
    renderSizeGuideEditor();
  }
}

function renderRetentionStatus(payload) {
  const counts = payload.counts || {};
  retentionSummary.replaceChildren(
    makeElement('strong', '', `Baza: ${payload.database || 'SQLite'}`),
    makeElement('span', '', `Zamówienia: ${counts.orders || 0}`),
    makeElement('span', '', `Zwroty i reklamacje: ${counts.support_requests || 0}`),
    makeElement('span', '', `Wiadomości: ${counts.email_outbox || 0}`),
    makeElement('span', '', `Następne automatyczne czyszczenie: ${formatDate(payload.nextRun)}`),
  );
  const rows = Object.entries(payload.policies || {}).map(([key, description]) => {
    const label = ({ orders: 'Zamówienia i płatności', support: 'Zwroty, reklamacje i zdjęcia', emailHistory: 'Historia kolejki e-mail' })[key] || key;
    const row = makeElement('div', 'admin-retention-policy');
    row.append(makeElement('strong', '', label), makeElement('span', '', description));
    return row;
  });
  retentionPolicies.replaceChildren(...rows);
  const last = payload.lastRun;
  retentionActionStatus.textContent = last
    ? `Ostatnie czyszczenie: ${formatDate(last.at)} · usunięto ${last.deletedOrders || 0} zamówień, ${last.deletedSupportRequests || 0} zgłoszeń, ${last.deletedAttachments || 0} zdjęć i ${last.deletedEmailHistory || 0} wpisów kolejki.`
    : 'Automatyczne czyszczenie uruchomi się codziennie.';
}

async function loadAdminRetention() {
  if (retentionLoading) return;
  retentionLoading = true;
  retentionSummary.textContent = 'Sprawdzam bazę danych…';
  try {
    const response = await fetch('/api/admin/retention', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) { setPanel({ login: true }); return; }
    if (!response.ok) throw new Error(payload.message || 'Nie udało się odczytać ustawień retencji.');
    renderRetentionStatus(payload);
  } catch (error) {
    retentionSummary.textContent = error.message || 'Nie udało się odczytać bazy danych.';
  } finally {
    retentionLoading = false;
  }
}

async function runAdminRetention() {
  if (runRetentionButton.disabled || !window.confirm('Usunąć teraz wyłącznie rekordy, których przyjęty okres przechowywania już upłynął?')) return;
  runRetentionButton.disabled = true;
  retentionActionStatus.textContent = 'Sprawdzam terminy i czyszczę wygasłe dane…';
  try {
    const response = await fetch('/api/admin/retention/run', { method: 'POST', headers: { Accept: 'application/json' } });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) { setPanel({ login: true }); return; }
    if (!response.ok) throw new Error(payload.message || 'Nie udało się uruchomić czyszczenia.');
    await loadAdminRetention();
  } catch (error) {
    retentionActionStatus.textContent = error.message || 'Nie udało się uruchomić czyszczenia.';
  } finally {
    runRetentionButton.disabled = false;
  }
}

function clearHomepagePreview(slideId) {
  const previewUrl = homepagePreviewUrls.get(slideId);
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  homepagePreviewUrls.delete(slideId);
}

function createHomepageField(slide, index, field, labelText, options = {}) {
  const fieldLabel = makeElement('label', `admin-home-field${options.className ? ` ${options.className}` : ''}`);
  fieldLabel.append(makeElement('span', '', labelText));
  const input = document.createElement(options.multiline ? 'textarea' : 'input');
  if (!options.multiline) input.type = options.type || 'text';
  input.value = slide[field] || '';
  if (options.maxLength) input.maxLength = options.maxLength;
  if (options.placeholder) input.placeholder = options.placeholder;
  input.addEventListener('input', () => {
    const current = homepageSlides[index];
    if (!current) return;
    current[field] = input.value;
    if (field === 'image') {
      pendingHomepageImages.delete(current.id);
      clearHomepagePreview(current.id);
      const preview = fieldLabel.closest('.admin-home-slide')?.querySelector('.admin-home-image-preview');
      if (preview) {
        preview.src = current.image;
        preview.hidden = !current.image;
      }
    }
    if (field === 'imageAlt') {
      const preview = fieldLabel.closest('.admin-home-slide')?.querySelector('.admin-home-image-preview');
      if (preview) preview.alt = current.imageAlt || current.title || '';
    }
    if (field === 'title') {
      const heading = fieldLabel.closest('.admin-home-slide')?.querySelector('.admin-home-slide-label strong');
      if (heading) heading.textContent = current.title || 'Nowy slajd';
    }
  });
  fieldLabel.append(input);
  return fieldLabel;
}

function createHomepageSlideCard(slide, index) {
  const card = makeElement('article', 'admin-home-slide');
  const heading = makeElement('div', 'admin-home-slide-heading');
  const label = makeElement('div', 'admin-home-slide-label');
  label.append(makeElement('p', 'admin-order-kicker', `SLAJD ${String(index + 1).padStart(2, '0')}`));
  label.append(makeElement('strong', '', slide.title || 'Nowy slajd'));
  const controls = makeElement('div', 'admin-home-slide-controls');
  const moveUp = makeElement('button', '', '↑');
  moveUp.type = 'button';
  moveUp.setAttribute('aria-label', `Przenieś slajd ${index + 1} wyżej`);
  moveUp.disabled = index === 0;
  moveUp.addEventListener('click', () => moveHomepageSlide(index, index - 1));
  const moveDown = makeElement('button', '', '↓');
  moveDown.type = 'button';
  moveDown.setAttribute('aria-label', `Przenieś slajd ${index + 1} niżej`);
  moveDown.disabled = index === homepageSlides.length - 1;
  moveDown.addEventListener('click', () => moveHomepageSlide(index, index + 1));
  const remove = makeElement('button', 'admin-home-remove', 'Usuń');
  remove.type = 'button';
  remove.disabled = homepageSlides.length <= 1;
  remove.addEventListener('click', () => removeHomepageSlide(slide.id));
  controls.append(moveUp, moveDown, remove);
  heading.append(label, controls);

  const fields = makeElement('div', 'admin-home-fields');
  fields.append(
    createHomepageField(slide, index, 'eyebrow', 'Nadtytuł', { maxLength: 70, placeholder: 'RUDE GIFT PRINT / KOLEKCJA' }),
    createHomepageField(slide, index, 'title', 'Nagłówek', { maxLength: 120, placeholder: 'Bestsellery z charakterem' }),
    createHomepageField(slide, index, 'description', 'Krótki opis', { multiline: true, maxLength: 420, className: 'is-wide', placeholder: 'Jedno lub dwa zdania, które zachęcą do poznania oferty.' }),
  );

  const imageArea = makeElement('div', 'admin-home-image-area');
  const imagePreview = document.createElement('img');
  imagePreview.className = 'admin-home-image-preview';
  imagePreview.src = homepagePreviewUrls.get(slide.id) || slide.image || '';
  imagePreview.alt = slide.imageAlt || slide.title || '';
  imagePreview.hidden = !(homepagePreviewUrls.get(slide.id) || slide.image);
  imagePreview.addEventListener('error', () => { imagePreview.hidden = true; });
  const imageFields = makeElement('div', 'admin-home-image-fields');
  const fileLabel = makeElement('label', 'admin-home-field');
  fileLabel.append(makeElement('span', '', 'Wgraj zdjęcie'));
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/jpeg,image/png,image/webp';
  fileInput.setAttribute('aria-label', `Wybierz zdjęcie do slajdu ${index + 1}`);
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      homepageStatus.textContent = 'Zdjęcie musi mieć maksymalnie 3 MB.';
      fileInput.value = '';
      return;
    }
    clearHomepagePreview(slide.id);
    pendingHomepageImages.set(slide.id, file);
    const previewUrl = URL.createObjectURL(file);
    homepagePreviewUrls.set(slide.id, previewUrl);
    imagePreview.src = previewUrl;
    imagePreview.hidden = false;
    homepageStatus.textContent = 'Nowe zdjęcie pojawi się w sklepie po zapisaniu slajdów.';
  });
  fileLabel.append(fileInput);
  imageFields.append(
    fileLabel,
    createHomepageField(slide, index, 'image', 'Adres zdjęcia (opcjonalnie)', { maxLength: 2048, placeholder: 'https://… lub zdjęcie wgrane powyżej' }),
    createHomepageField(slide, index, 'imageAlt', 'Opis zdjęcia', { maxLength: 180, placeholder: 'Krótki opis dla czytników ekranu' }),
  );
  imageArea.append(imagePreview, imageFields);

  const moreFields = makeElement('div', 'admin-home-fields admin-home-fields-last');
  moreFields.append(
    createHomepageField(slide, index, 'caption', 'Podpis na zdjęciu', { maxLength: 100, placeholder: 'NOWA KOLEKCJA' }),
    createHomepageField(slide, index, 'buttonText', 'Tekst przycisku', { maxLength: 48, placeholder: 'Poznaj kolekcję' }),
    createHomepageField(slide, index, 'buttonHref', 'Link przycisku', { maxLength: 250, placeholder: '/sklep lub #catalog' }),
  );
  card.append(heading, fields, imageArea, moreFields);
  return card;
}

function renderHomepageSlides() {
  homepageSlidesContainer.replaceChildren(...homepageSlides.map(createHomepageSlideCard));
  addHomepageSlideButton.disabled = homepageSlides.length >= 8 || homepageSaving;
  saveHomepageButton.disabled = homepageSaving;
}

function moveHomepageSlide(from, to) {
  if (to < 0 || to >= homepageSlides.length) return;
  const [slide] = homepageSlides.splice(from, 1);
  homepageSlides.splice(to, 0, slide);
  renderHomepageSlides();
  homepageStatus.textContent = 'Zmieniono kolejność. Zapisz, aby zastosować ją w sklepie.';
}

function removeHomepageSlide(slideId) {
  if (homepageSlides.length <= 1) return;
  homepageSlides = homepageSlides.filter((slide) => slide.id !== slideId);
  pendingHomepageImages.delete(slideId);
  clearHomepagePreview(slideId);
  renderHomepageSlides();
  homepageStatus.textContent = 'Usunięto slajd. Zapisz, aby zastosować zmiany w sklepie.';
}

async function loadHomepageEditor() {
  if (homepageLoaded || homepageLoading) return;
  homepageLoading = true;
  homepageStatus.textContent = 'Wczytuję slajdy…';
  try {
    const response = await fetch('/api/admin/homepage', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) {
      setPanel({ login: true });
      return;
    }
    if (!response.ok) throw new Error(payload.message || 'Nie udało się wczytać slajdów.');
    homepageSlides = Array.isArray(payload.homepage?.slides) ? payload.homepage.slides : [];
    document.getElementById('homepageInterval').value = String(payload.homepage?.intervalMs || 6500);
    homepageLoaded = true;
    renderHomepageSlides();
    homepageStatus.textContent = 'Możesz edytować slajdy.';
  } catch (error) {
    homepageStatus.textContent = error.message || 'Nie udało się wczytać slajdów.';
  } finally {
    homepageLoading = false;
  }
}

function readHomepageImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Nie udało się odczytać wybranego zdjęcia.'));
    reader.readAsDataURL(file);
  });
}

async function uploadHomepageImage(file) {
  const response = await fetch('/api/admin/homepage/images', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ imageData: await readHomepageImage(file) }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || 'Nie udało się wgrać zdjęcia.');
  return payload.image;
}

async function saveHomepage() {
  if (homepageSaving) return;
  homepageSaving = true;
  homepageStatus.textContent = 'Zapisuję slajdy…';
  renderHomepageSlides();
  try {
    for (const slide of homepageSlides) {
      const file = pendingHomepageImages.get(slide.id);
      if (file) {
        slide.image = await uploadHomepageImage(file);
        pendingHomepageImages.delete(slide.id);
        clearHomepagePreview(slide.id);
      }
      if (!slide.title.trim() || !slide.image.trim()) {
        throw new Error('Każdy slajd musi mieć nagłówek i zdjęcie.');
      }
    }
    const response = await fetch('/api/admin/homepage', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        intervalMs: Number(document.getElementById('homepageInterval').value),
        slides: homepageSlides,
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || 'Nie udało się zapisać slajdów.');
    homepageSlides = payload.homepage.slides;
    homepageStatus.textContent = 'Zapisano. Nowe slajdy są już widoczne w sklepie.';
    renderHomepageSlides();
  } catch (error) {
    homepageStatus.textContent = error.message || 'Nie udało się zapisać slajdów.';
  } finally {
    homepageSaving = false;
    renderHomepageSlides();
  }
}

function formatMoney(amount, currency = 'pln') {
  if (!Number.isInteger(amount)) return 'Kwota niedostępna';
  try {
    const code = currency.toUpperCase();
    const fractionDigits = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits;
    return new Intl.NumberFormat('pl-PL', { style: 'currency', currency: code }).format(amount / (10 ** fractionDigits));
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

function formatDate(dateString) {
  const date = new Date(dateString);
  if (!Number.isFinite(date.getTime())) return 'Data niedostępna';
  return new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function isPaid(order) {
  return ['paid', 'no_payment_required'].includes(order.paymentStatus);
}

function renderStats() {
  const count = (status) => orders.filter((order) => order.fulfillmentStatus === status).length;
  document.getElementById('statNew').textContent = String(count('new'));
  document.getElementById('statProcessing').textContent = String(count('processing') + count('packed'));
  document.getElementById('statShipped').textContent = String(count('shipped') + count('delivered'));
  document.getElementById('statWaiting').textContent = String(orders.filter((order) => !isPaid(order)).length);
}

function makeAddress(order) {
  const address = order.shippingAddress || {};
  const lines = [
    address.line1,
    address.line2,
    [address.postalCode, address.city].filter(Boolean).join(' '),
    address.state,
    address.country,
  ].filter(Boolean);
  return lines.length ? lines.join(', ') : 'Brak adresu dostawy w sesji Stripe';
}

function createOrderCard(order) {
  const card = makeElement('article', 'admin-order-card');
  const paid = isPaid(order);
  const header = makeElement('div', 'admin-order-head');
  const identity = makeElement('div', 'admin-order-identity');
  identity.append(makeElement('p', 'admin-order-kicker', `ZAMÓWIENIE · ${formatDate(order.createdAt)}`));
  identity.append(makeElement('h3', '', order.id));
  const badges = makeElement('div', 'admin-order-badges');
  badges.append(makeElement('span', `admin-badge ${paid ? 'is-paid' : 'is-pending'}`, paymentLabels[order.paymentStatus] || order.paymentStatus || 'Status płatności nieznany'));
  badges.append(makeElement('span', `admin-badge admin-fulfillment-badge is-${order.fulfillmentStatus || 'waiting'}`, fulfillmentLabels[order.fulfillmentStatus] || 'Nowe'));
  header.append(identity, badges);

  const details = makeElement('div', 'admin-order-details');
  const customerBlock = makeElement('section', 'admin-order-block');
  customerBlock.append(makeElement('p', 'admin-block-label', 'KLIENT'));
  customerBlock.append(makeElement('strong', '', order.customer?.name || 'Brak nazwiska'));
  const email = makeElement('a', 'admin-customer-email', order.customer?.email || 'Brak adresu e-mail');
  if (order.customer?.email) email.href = `mailto:${order.customer.email}`;
  else email.removeAttribute('href');
  customerBlock.append(email);
  if (order.customer?.phone) customerBlock.append(makeElement('span', 'admin-customer-phone', order.customer.phone));
  const lastEmail = Array.isArray(order.emailNotifications) ? order.emailNotifications[0] : null;
  if (lastEmail) {
    const emailLabels = { sent: 'Wysłano', pending: 'Oczekuje na wysyłkę', retry: 'Ponowimy wysyłkę', failed: 'Nie udało się wysłać' };
    const emailNotice = makeElement('small', `admin-email-notice is-${lastEmail.status || 'pending'}`, `E-mail: ${emailLabels[lastEmail.status] || 'oczekuje'}`);
    if (lastEmail.sentAt) emailNotice.title = `Wysłano ${formatDate(lastEmail.sentAt)}`;
    if (lastEmail.lastError) emailNotice.title = lastEmail.lastError;
    customerBlock.append(emailNotice);
  }
  customerBlock.append(makeElement('p', 'admin-address', makeAddress(order)));
  if (order.policyAcceptance?.acceptedAt) {
    const acceptanceVersion = order.policyAcceptance.version ? ` · wersja ${order.policyAcceptance.version}` : '';
    customerBlock.append(makeElement('small', 'admin-policy-acceptance', `Regulamin i informacje o zakupie: zaakceptowane ${formatDate(order.policyAcceptance.acceptedAt)}${acceptanceVersion}`));
  } else {
    customerBlock.append(makeElement('small', 'admin-policy-acceptance is-missing', 'Brak zapisu akceptacji dokumentów dla tego zamówienia.'));
  }
  if (order.invoice?.requested) {
    const invoiceDetails = [
      order.invoice.type === 'company' ? 'Nabywca: firma' : order.invoice.type === 'individual' ? 'Nabywca: osoba prywatna' : '',
      order.invoice.businessName ? `Firma: ${order.invoice.businessName}` : '',
      ...(Array.isArray(order.invoice.taxIds) ? order.invoice.taxIds.map((taxId) => `${taxId.type}: ${taxId.value}`) : []),
      order.invoice.id ? `Numer Stripe: ${order.invoice.id}` : '',
    ].filter(Boolean).join(' · ');
    const invoiceStatus = invoiceIssueLabels[order.invoice.issueStatus] || (paid ? invoiceIssueLabels.manual_pending : invoiceIssueLabels.awaiting_payment);
    customerBlock.append(makeElement('small', 'admin-invoice-details', `Faktura: ${invoiceStatus}${invoiceDetails ? ` · ${invoiceDetails}` : ''}`));
    customerBlock.append(makeElement('small', 'admin-invoice-details', 'Fakturę wystawia i wysyła pracownik poza sklepem.'));
    const billingAddress = makeAddress({ shippingAddress: order.billingAddress });
    if (billingAddress !== 'Brak adresu dostawy w sesji Stripe') {
      customerBlock.append(makeElement('small', 'admin-invoice-details', `Adres do faktury: ${billingAddress}`));
    }
  }

  const itemBlock = makeElement('section', 'admin-order-block admin-order-items-block');
  itemBlock.append(makeElement('p', 'admin-block-label', 'POZYCJE'));
  const itemList = makeElement('ul', 'admin-item-list');
  (Array.isArray(order.items) ? order.items : []).forEach((item) => {
    const row = makeElement('li', 'admin-item-row');
    const description = makeElement('span', 'admin-item-name');
    description.append(makeElement('strong', '', item.name || 'Produkt'));
    if (item.variant) description.append(makeElement('small', 'admin-item-variant', `Wariant: ${item.variant}`));
    const qty = makeElement('span', 'admin-item-quantity', `× ${item.quantity || 1}`);
    const price = makeElement('span', 'admin-item-price', formatMoney(item.amountTotal, item.currency || order.currency));
    row.append(description, qty, price);
    itemList.append(row);
  });
  if (!itemList.children.length) itemList.append(makeElement('li', 'admin-item-row', 'Brak szczegółów pozycji'));
  itemBlock.append(itemList);

  const totalBlock = makeElement('section', 'admin-order-total-block');
  if (Number.isInteger(order.shipping?.amountTotal) && order.shipping.amountTotal > 0) {
    const shippingRow = makeElement('div', 'admin-order-shipping-line');
    shippingRow.append(makeElement('span', '', order.delivery?.methodName || order.shipping.name || 'Dostawa'));
    shippingRow.append(makeElement('strong', '', formatMoney(order.shipping.amountTotal, order.shipping.currency || order.currency)));
    totalBlock.append(shippingRow);
  }
  if (order.delivery?.pickupPoint) {
    const pickup = order.delivery.pickupPoint;
    totalBlock.append(makeElement('small', 'admin-order-pickup-point', `Punkt odbioru: ${[pickup.id, pickup.name, pickup.address].filter(Boolean).join(' · ')}`));
  }
  if (order.trackingNumber) {
    const tracking = makeElement('div', 'admin-order-tracking');
    tracking.append(makeElement('small', '', 'Numer przesyłki'));
    tracking.append(makeElement('strong', '', order.trackingNumber));
    const trackingPage = trackingPages[order.delivery?.methodId];
    if (trackingPage) {
      const trackingLink = makeElement('a', '', 'Otwórz śledzenie');
      trackingLink.href = trackingPage;
      trackingLink.target = '_blank';
      trackingLink.rel = 'noopener noreferrer';
      tracking.append(trackingLink);
    }
    totalBlock.append(tracking);
  }
  const totalRow = makeElement('div', 'admin-order-total-row');
  totalRow.append(makeElement('span', '', 'Razem'));
  totalRow.append(makeElement('strong', '', formatMoney(order.amountTotal, order.currency)));
  totalBlock.append(totalRow);
  details.append(customerBlock, itemBlock, totalBlock);

  const controls = makeElement('form', 'admin-order-controls');
  const statusLabel = makeElement('label', '', 'Status realizacji');
  const statusSelect = document.createElement('select');
  statusSelect.setAttribute('aria-label', `Status realizacji zamówienia ${order.id}`);
  if (order.fulfillmentStatus === 'waiting') {
    const waitingOption = document.createElement('option');
    waitingOption.value = 'waiting';
    waitingOption.textContent = fulfillmentLabels.waiting;
    waitingOption.disabled = true;
    statusSelect.append(waitingOption);
  }
  ['new', 'processing', 'packed', 'shipped', 'delivered', 'cancelled'].forEach((status) => {
    const option = document.createElement('option');
    option.value = status;
    option.textContent = fulfillmentLabels[status];
    statusSelect.append(option);
  });
  statusSelect.value = order.fulfillmentStatus === 'waiting' ? 'waiting' : (order.fulfillmentStatus || 'new');
  statusSelect.disabled = !paid;
  statusLabel.append(statusSelect);
  let invoiceStatusSelect = null;
  if (order.invoice?.requested) {
    const invoiceStatusLabel = makeElement('label', 'admin-invoice-status-field', 'Status faktury');
    invoiceStatusSelect = document.createElement('select');
    invoiceStatusSelect.setAttribute('aria-label', `Status faktury zamówienia ${order.id}`);
    const currentInvoiceStatus = order.invoice.issueStatus || (paid ? 'manual_pending' : 'awaiting_payment');
    const invoiceStatuses = paid ? ['manual_pending', 'issued', 'sent'] : ['awaiting_payment'];
    invoiceStatuses.forEach((invoiceStatus) => {
      const option = document.createElement('option');
      option.value = invoiceStatus;
      option.textContent = invoiceIssueLabels[invoiceStatus];
      invoiceStatusSelect.append(option);
    });
    invoiceStatusSelect.value = invoiceStatuses.includes(currentInvoiceStatus) ? currentInvoiceStatus : invoiceStatuses[0];
    invoiceStatusSelect.disabled = !paid;
    invoiceStatusLabel.append(invoiceStatusSelect);
    controls.append(invoiceStatusLabel);
  }
  const trackingLabel = makeElement('label', 'admin-tracking-field', 'Numer przesyłki');
  const trackingInput = document.createElement('input');
  trackingInput.type = 'text';
  trackingInput.maxLength = 80;
  trackingInput.autocomplete = 'off';
  trackingInput.spellcheck = false;
  trackingInput.placeholder = 'Wpisz numer z etykiety';
  trackingInput.value = typeof order.trackingNumber === 'string' ? order.trackingNumber : '';
  trackingInput.setAttribute('aria-label', `Numer przesyłki zamówienia ${order.id}`);
  trackingInput.disabled = !paid;
  trackingLabel.append(trackingInput);
  const cancellationNote = makeElement('p', 'admin-cancel-note', 'Status „Anulowane” nie zwraca płatności. Zwrot trzeba obsłużyć oddzielnie w Stripe.');
  cancellationNote.hidden = statusSelect.value !== 'cancelled';
  statusSelect.addEventListener('change', () => {
    cancellationNote.hidden = statusSelect.value !== 'cancelled';
  });
  const saveButton = makeElement('button', 'admin-save-status', 'Zapisz zmiany');
  saveButton.type = 'submit';
  saveButton.disabled = !paid;
  controls.append(statusLabel, trackingLabel, cancellationNote, saveButton);
  controls.addEventListener('submit', (event) => {
    event.preventDefault();
    saveOrderStatus(order.id, statusSelect.value, trackingInput.value, invoiceStatusSelect?.value, saveButton);
  });

  const history = Array.isArray(order.fulfillmentHistory) ? order.fulfillmentHistory : [];
  if (history.length) {
    const timeline = makeElement('ol', 'admin-order-timeline');
    history.slice(-6).forEach((entry) => {
      const item = makeElement('li', '', `${fulfillmentLabels[entry.status] || entry.status} · ${formatDate(entry.changedAt)}`);
      timeline.append(item);
    });
    card.append(header, details, timeline, controls);
  } else {
    card.append(header, details, controls);
  }
  return card;
}

function applyOrderFilters() {
  renderStats();
  const search = orderSearch.value.trim().toLocaleLowerCase('pl-PL');
  const status = orderStatusFilter.value;
  const filtered = orders.filter((order) => {
    if (status === 'waiting' && isPaid(order)) return false;
    if (status && status !== 'waiting' && order.fulfillmentStatus !== status) return false;
    const searchable = `${order.id} ${order.customer?.name || ''} ${order.customer?.email || ''}`.toLocaleLowerCase('pl-PL');
    return !search || searchable.includes(search);
  });
  ordersList.replaceChildren(...filtered.map(createOrderCard));
  ordersEmpty.hidden = filtered.length > 0;
  document.getElementById('orderCount').textContent = filtered.length === 1 ? '1 zamówienie' : `${filtered.length} zamówień`;
}

async function loadOrders({ silent = false } = {}) {
  if (ordersLoading) return;
  ordersLoading = true;
  if (!silent) {
    adminNotice.hidden = true;
    document.getElementById('orderCount').textContent = 'Ładuję zamówienia…';
  }
  try {
    const response = await fetch('/api/admin/orders', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) {
      setPanel({ login: true });
      return;
    }
    if (!response.ok) throw new Error(payload.message || 'Nie udało się pobrać zamówień.');
    const incomingOrders = Array.isArray(payload.orders) ? payload.orders : [];
    const knownIds = new Set(orders.map((order) => order.id));
    const newCount = silent ? incomingOrders.filter((order) => !knownIds.has(order.id)).length : 0;
    orders = incomingOrders;
    applyOrderFilters();
    if (payload.limited) {
      adminNotice.textContent = 'Pokazujemy ostatnie 200 zamówień.';
      adminNotice.hidden = false;
    } else if (newCount > 0) {
      adminNotice.textContent = newCount === 1 ? 'Otrzymano nowe zamówienie.' : `Otrzymano ${newCount} nowe zamówienia.`;
      adminNotice.hidden = false;
    }
  } catch (error) {
    adminNotice.textContent = error.message || 'Nie udało się połączyć z panelem.';
    adminNotice.hidden = false;
    document.getElementById('orderCount').textContent = '';
  } finally {
    ordersLoading = false;
  }
}

async function saveOrderStatus(orderId, status, trackingNumber, invoiceIssueStatus, button) {
  button.disabled = true;
  try {
    const update = { status, trackingNumber };
    if (invoiceIssueStatus) update.invoiceIssueStatus = invoiceIssueStatus;
    const response = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(update),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || 'Nie udało się zapisać statusu.');
    orders = orders.map((order) => order.id === orderId ? {
      ...payload.order,
      emailNotifications: payload.emailQueued ? [{ kind: payload.emailKind || 'status_changed', status: 'pending' }] : order.emailNotifications,
    } : order);
    applyOrderFilters();
    const notices = [];
    if (payload.invoiceIssueStatusChanged) notices.push('Zapisano status faktury; dokument wysyła pracownik poza sklepem.');
    if (payload.emailQueued) {
      notices.push(payload.emailKind === 'tracking_updated'
        ? 'E-mail o numerze przesyłki czeka na wysyłkę.'
        : 'E-mail o etapie zamówienia czeka na wysyłkę.');
    }
    adminNotice.textContent = notices.join(' ')
      || (payload.trackingNumberChanged ? 'Zapisano numer przesyłki.' : 'Zapisano status zamówienia.');
    adminNotice.hidden = false;
  } catch (error) {
    adminNotice.textContent = error.message || 'Nie udało się zapisać statusu.';
    adminNotice.hidden = false;
    button.disabled = false;
  }
}

function createSupportRequestCard(request) {
  const card = makeElement('article', 'admin-support-card');
  const heading = makeElement('div', 'admin-support-head');
  const summary = makeElement('div');
  const typeLabel = request.type === 'complaint' ? 'REKLAMACJA' : 'ZWROT';
  summary.append(makeElement('p', 'admin-order-kicker', `${typeLabel} · ${formatDate(request.createdAt)}`));
  summary.append(makeElement('h3', '', request.orderNumber || 'Zgłoszenie'));
  const status = makeElement('span', `admin-badge admin-support-badge is-${request.status}`, request.status === 'in_progress' ? 'W obsłudze' : (request.status === 'resolved' ? 'Zamknięte' : 'Nowe'));
  heading.append(summary, status);

  const customer = makeElement('div', 'admin-support-customer');
  customer.append(makeElement('strong', '', request.name || 'Klient'));
  if (request.email) {
    const email = makeElement('a', 'admin-customer-email', request.email);
    email.href = `mailto:${request.email}`;
    customer.append(email);
  }
  if (request.phone) {
    const phone = makeElement('a', 'admin-customer-phone', request.phone);
    phone.href = `tel:${request.phone.replace(/[^0-9+]/g, '')}`;
    customer.append(phone);
  }
  const lastEmail = Array.isArray(request.emailNotifications) ? request.emailNotifications[0] : null;
  if (lastEmail) {
    const emailLabels = { sent: 'Wysłano', pending: 'Oczekuje na wysyłkę', retry: 'Ponowimy wysyłkę', failed: 'Nie udało się wysłać' };
    const emailNotice = makeElement('small', `admin-email-notice is-${lastEmail.status || 'pending'}`, `Potwierdzenie e-mail: ${emailLabels[lastEmail.status] || 'oczekuje'}`);
    if (lastEmail.sentAt) emailNotice.title = `Wysłano ${formatDate(lastEmail.sentAt)}`;
    if (lastEmail.lastError) emailNotice.title = lastEmail.lastError;
    customer.append(emailNotice);
  }
  const productDetails = request.productDetails
    ? makeElement('p', 'admin-support-product', `Produkt, wariant i liczba sztuk: ${request.productDetails}`)
    : null;
  const message = makeElement('p', 'admin-support-message', request.message || 'Brak treści zgłoszenia.');
  const attachments = Array.isArray(request.attachments) ? request.attachments : [];
  let attachmentGallery = null;
  if (attachments.length) {
    attachmentGallery = makeElement('div', 'admin-support-attachments');
    attachmentGallery.append(makeElement('p', 'admin-block-label', `ZAŁĄCZONE ZDJĘCIA · ${attachments.length}`));
    const images = makeElement('div', 'admin-support-images');
    attachments.forEach((attachment) => {
      if (!/^att_[a-f0-9]{16}$/.test(attachment.id || '')) return;
      const path = `/api/admin/support-requests/${encodeURIComponent(request.id)}/attachments/${encodeURIComponent(attachment.id)}`;
      const link = makeElement('a', 'admin-support-image-link');
      link.href = path;
      link.target = '_blank';
      link.rel = 'noopener';
      link.setAttribute('aria-label', `Otwórz zdjęcie ${attachment.name || ''}`);
      const image = document.createElement('img');
      image.src = path;
      image.alt = attachment.name || 'Zdjęcie do zgłoszenia';
      image.loading = 'lazy';
      link.append(image);
      images.append(link);
    });
    attachmentGallery.append(images);
  }

  const controls = makeElement('form', 'admin-support-controls');
  const label = makeElement('label', '', 'Status zgłoszenia');
  const select = document.createElement('select');
  select.setAttribute('aria-label', `Status zgłoszenia ${request.id}`);
  [['new', 'Nowe'], ['in_progress', 'W obsłudze'], ['resolved', 'Zamknięte']].forEach(([value, text]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    select.append(option);
  });
  select.value = request.status || 'new';
  label.append(select);
  const save = makeElement('button', 'admin-save-status', 'Zapisz');
  save.type = 'submit';
  controls.append(label, save);
  controls.addEventListener('submit', (event) => {
    event.preventDefault();
    saveSupportRequestStatus(request.id, select.value, save);
  });
  card.append(heading, customer);
  if (productDetails) card.append(productDetails);
  card.append(message);
  if (attachmentGallery) card.append(attachmentGallery);
  card.append(controls);
  return card;
}

async function loadSupportRequests({ silent = false } = {}) {
  if (supportRequestsLoading) return;
  supportRequestsLoading = true;
  if (!silent) {
    const count = document.getElementById('supportRequestCount');
    if (count) count.textContent = 'Ładuję zgłoszenia…';
  }
  try {
    const response = await fetch('/api/admin/support-requests', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) {
      setPanel({ login: true });
      return;
    }
    if (!response.ok) throw new Error(payload.message || 'Nie udało się pobrać zgłoszeń.');
    supportRequests = Array.isArray(payload.requests) ? payload.requests : [];
    const list = document.getElementById('supportRequestsList');
    const empty = document.getElementById('supportRequestsEmpty');
    list.replaceChildren(...supportRequests.map(createSupportRequestCard));
    empty.hidden = supportRequests.length > 0;
    document.getElementById('supportRequestCount').textContent = supportRequests.length === 1
      ? '1 zgłoszenie'
      : `${supportRequests.length} zgłoszeń`;
    if (payload.limited) adminNotice.textContent = 'Pokazujemy ostatnie 500 zgłoszeń.';
    if (payload.limited) adminNotice.hidden = false;
  } catch (error) {
    adminNotice.textContent = error.message || 'Nie udało się połączyć ze zgłoszeniami.';
    adminNotice.hidden = false;
  } finally {
    supportRequestsLoading = false;
  }
}

async function saveSupportRequestStatus(requestId, status, button) {
  button.disabled = true;
  try {
    const response = await fetch(`/api/admin/support-requests/${encodeURIComponent(requestId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ status }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || 'Nie udało się zapisać statusu.');
    supportRequests = supportRequests.map((request) => request.id === requestId
      ? { ...payload.request, emailNotifications: request.emailNotifications }
      : request);
    document.getElementById('supportRequestsList').replaceChildren(...supportRequests.map(createSupportRequestCard));
    adminNotice.textContent = 'Zapisano status zgłoszenia.';
    adminNotice.hidden = false;
  } catch (error) {
    adminNotice.textContent = error.message || 'Nie udało się zapisać statusu.';
    adminNotice.hidden = false;
    button.disabled = false;
  }
}

async function checkAdminSession() {
  try {
    const response = await fetch('/api/admin/session', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const payload = await response.json();
    if (!payload.configured) {
      setPanel({ setup: true });
      return;
    }
    adminMfaField.hidden = !payload.mfaRequired;
    adminOtpInput.required = Boolean(payload.mfaRequired);
    secureLoginAvailable = Boolean(payload.secureConnection);
    const loginButton = loginForm.querySelector('button[type="submit"]');
    loginButton.disabled = !secureLoginAvailable;
    if (!secureLoginAvailable) {
      setPanel({ login: true });
      loginError.textContent = 'Logowanie do panelu wymaga HTTPS. Skonfiguruj bezpieczną domenę sklepu.';
      loginError.hidden = false;
      return;
    }
    if (!payload.authenticated) {
      setPanel({ login: true });
      return;
    }
    setPanel({ app: true });
    await Promise.all([loadOrders(), loadSupportRequests(), loadHomepageEditor(), loadAdminSizeGuides(), loadAdminRetention()]);
  } catch {
    setPanel({ login: true });
    loginError.textContent = 'Nie udało się połączyć z panelem.';
    loginError.hidden = false;
  }
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!secureLoginAvailable) return;
  loginError.hidden = true;
  const submit = loginForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const response = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        username: document.getElementById('adminUsername').value,
        password: document.getElementById('adminPassword').value,
        otp: adminOtpInput.value,
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || 'Logowanie się nie powiodło.');
    setPanel({ app: true });
    await Promise.all([loadOrders(), loadSupportRequests(), loadHomepageEditor(), loadAdminSizeGuides(), loadAdminRetention()]);
  } catch (error) {
    loginError.textContent = error.message || 'Logowanie się nie powiodło.';
    loginError.hidden = false;
  } finally {
    document.getElementById('adminPassword').value = '';
    adminOtpInput.value = '';
    submit.disabled = !secureLoginAvailable;
  }
});

document.getElementById('adminLogout').addEventListener('click', async () => {
  await fetch('/api/admin/logout', { method: 'POST', headers: { Accept: 'application/json' } }).catch(() => {});
  orders = [];
  supportRequests = [];
  homepageLoaded = false;
  homepageSlides = [];
  pendingHomepageImages.clear();
  homepagePreviewUrls.forEach((previewUrl) => URL.revokeObjectURL(previewUrl));
  homepagePreviewUrls.clear();
  sizeGuides = {};
  sizeGuidesLoaded = false;
  pendingSizeGuideImages.clear();
  sizeGuidePreviewUrls.forEach((previewUrl) => URL.revokeObjectURL(previewUrl));
  sizeGuidePreviewUrls.clear();
  setPanel({ login: true });
});
document.getElementById('refreshOrders').addEventListener('click', loadOrders);
document.getElementById('refreshSupportRequests').addEventListener('click', loadSupportRequests);
sizeGuideDepartment.addEventListener('change', renderSizeGuideEditor);
sizeGuideCategory.addEventListener('change', renderSizeGuideEditor);
saveSizeGuideButton.addEventListener('click', saveAdminSizeGuide);
runRetentionButton.addEventListener('click', runAdminRetention);
document.querySelectorAll('[data-admin-view]').forEach((button) => {
  button.addEventListener('click', () => setAdminView(button.dataset.adminView));
});
addHomepageSlideButton.addEventListener('click', () => {
  if (homepageSlides.length >= 8 || homepageSaving) return;
  const id = `slide-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  homepageSlides.push({
    id,
    eyebrow: 'RUDE GIFT PRINT / KOLEKCJA',
    title: 'Nowy slajd',
    description: '',
    caption: '',
    image: '',
    imageAlt: '',
    buttonText: 'Odkryj sklep',
    buttonHref: '#catalog',
  });
  renderHomepageSlides();
  homepageStatus.textContent = 'Dodaj zdjęcie i uzupełnij treść nowego slajdu.';
  homepageSlidesContainer.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'center' });
});
saveHomepageButton.addEventListener('click', saveHomepage);
orderSearch.addEventListener('input', applyOrderFilters);
orderStatusFilter.addEventListener('change', applyOrderFilters);
window.setInterval(() => {
  if (!dashboard.hidden && !document.hidden) {
    loadOrders({ silent: true });
    if (!supportView.hidden) loadSupportRequests({ silent: true });
    if (!retentionView.hidden) loadAdminRetention();
  }
}, 30_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !dashboard.hidden) {
    loadOrders({ silent: true });
    if (!supportView.hidden) loadSupportRequests({ silent: true });
    if (!retentionView.hidden) loadAdminRetention();
  }
});

checkAdminSession();
