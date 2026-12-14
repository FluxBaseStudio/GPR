const productDetail = document.getElementById('productDetail');
const productLoadState = document.getElementById('productLoadState');
const productStateTitle = document.getElementById('productStateTitle');
const productStateMessage = document.getElementById('productStateMessage');
const productLoadContact = document.getElementById('productLoadContact');
const productRetryButton = document.getElementById('productRetry');
const productMainImage = document.getElementById('productMainImage');
const productThumbnails = document.getElementById('productThumbnails');
const galleryControls = document.getElementById('productGalleryControls');
const galleryCount = document.getElementById('galleryCount');
const productVariantPicker = document.getElementById('productVariantPicker');
const productVariantSelect = document.getElementById('productVariant');
const productAddButton = document.getElementById('productAddButton');
const productAddStatus = document.getElementById('productAddStatus');
const productSizeGuide = document.getElementById('productSizeGuide');
const copyProductStatus = document.getElementById('copyProductStatus');
const query = new URLSearchParams(window.location.search);
const prettyProductMatch = window.location.pathname.match(/^\/produkt\/[a-z0-9-]+-(prod_[A-Za-z0-9]+)$/);
const productId = prettyProductMatch?.[1] || query.get('id') || '';
let product = null;
let variants = [];
let selectedVariant = null;
let activeImages = [];
let activeImageIndex = 0;

const categoryLabels = {
  pants: 'Spodnie',
  blouses: 'Bluzki',
  hoodies: 'Bluzy',
  sweaters: 'Swetry',
  accessories: 'Akcesoria',
};
const detailLabels = {
  material: 'Materiał',
  fit: 'Krój',
  care: 'Pielęgnacja',
  size_guide: 'Informacja o rozmiarze',
  origin: 'Pochodzenie',
};
const standardSizeOrder = ['S', 'M', 'L', 'XL', '2XL', '3XL'];
const sizeSelectionCategories = new Set(['pants', 'blouses', 'hoodies', 'sweaters']);
const selectableClothingSizes = new Set(['S', 'M', 'L', 'XL', '2XL', '3XL']);
let requiresSizeSelection = false;
let purchaseAvailability = 'checking';

function productPath(product) {
  const slug = String(product?.name || 'produkt').toLocaleLowerCase('pl-PL')
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'produkt';
  return `/produkt/${slug}-${product.id}`;
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function formatPrice(amount, currency) {
  if (!Number.isInteger(amount) || !currency) return 'Cena niedostępna';
  try {
    const code = currency.toUpperCase();
    const formatter = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: code });
    const fractionDigits = formatter.resolvedOptions().maximumFractionDigits;
    return formatter.format(amount / (10 ** fractionDigits));
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

function setReturnLink() {
  const candidate = query.get('from') || '';
  const safeReturn = candidate.startsWith('/sklep') && !candidate.startsWith('//')
    ? candidate
    : '/sklep';
  const returnUrl = new URL(safeReturn, window.location.origin);
  returnUrl.hash = 'catalog';
  document.getElementById('productBackLink').href = `${returnUrl.pathname}${returnUrl.search}${returnUrl.hash}`;
}

function selectImage(index) {
  if (!activeImages.length) return;
  activeImageIndex = (index + activeImages.length) % activeImages.length;
  const selectedImageUrl = activeImages[activeImageIndex];
  const image = document.createElement('img');
  image.src = selectedImageUrl;
  image.alt = `${product.name} — zdjęcie ${activeImageIndex + 1}`;
  image.loading = activeImageIndex === 0 ? 'eager' : 'lazy';
  image.referrerPolicy = 'no-referrer';
  image.addEventListener('error', () => {
    removeGalleryImage(selectedImageUrl);
  }, { once: true });
  productMainImage.classList.remove('is-placeholder');
  productMainImage.replaceChildren(image);
  galleryCount.textContent = `${activeImageIndex + 1} / ${activeImages.length}`;
  productThumbnails.querySelectorAll('button').forEach((button, index) => {
    const active = index === activeImageIndex;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function renderGallery(images) {
  activeImages = Array.isArray(images) ? images.filter((url) => typeof url === 'string' && /^https:\/\//i.test(url)).slice(0, 8) : [];
  activeImageIndex = 0;
  productThumbnails.replaceChildren();
  productMainImage.replaceChildren();
  if (!activeImages.length) {
    productMainImage.classList.add('is-placeholder');
    productMainImage.append(makeElement('span', '', 'Zdjęcie produktu jest chwilowo niedostępne.'));
    galleryControls.hidden = true;
    productThumbnails.hidden = true;
    return;
  }

  productThumbnails.hidden = activeImages.length < 2;
  galleryControls.hidden = activeImages.length < 2;
  activeImages.forEach((url, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'product-thumbnail';
    button.setAttribute('aria-label', `Pokaż zdjęcie ${index + 1} z ${activeImages.length}`);
    button.setAttribute('aria-pressed', 'false');
    const image = document.createElement('img');
    image.src = url;
    image.alt = '';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => removeGalleryImage(url), { once: true });
    button.append(image);
    button.addEventListener('click', () => selectImage(index));
    productThumbnails.append(button);
  });
  selectImage(0);
}

function removeGalleryImage(url) {
  const remainingImages = activeImages.filter((imageUrl) => imageUrl !== url);
  if (remainingImages.length === activeImages.length) return;
  renderGallery(remainingImages);
}

function renderSelectedVariant() {
  if (!selectedVariant && requiresSizeSelection && variants.length) {
    const amounts = variants.map((variant) => variant.amount).filter(Number.isInteger);
    const currencies = new Set(variants.map((variant) => variant.currency));
    const priceText = amounts.length && currencies.size === 1
      ? [...new Set(amounts)].sort((first, second) => first - second).map((amount) => formatPrice(amount, variants[0].currency)).join('–')
      : 'Wybierz rozmiar';
    document.getElementById('productPrice').textContent = priceText;
    productAddButton.disabled = true;
    productAddButton.textContent = 'Wybierz rozmiar';
    return;
  }
  if (!product || !selectedVariant) {
    productAddButton.disabled = true;
    document.getElementById('productPrice').textContent = requiresSizeSelection ? 'Rozmiary w przygotowaniu' : 'Cena niedostępna';
    productAddButton.textContent = requiresSizeSelection ? 'Rozmiary niedostępne' : 'Produkt niedostępny';
    return;
  }
  document.getElementById('productPrice').textContent = formatPrice(selectedVariant.amount, selectedVariant.currency);
  productAddButton.disabled = purchaseAvailability !== 'ready';
  productAddButton.textContent = purchaseAvailability === 'ready'
    ? 'Dodaj do koszyka'
    : purchaseAvailability === 'checking' ? 'Sprawdzam dostępność…' : 'Zakupy chwilowo niedostępne';
}

function renderVariantPicker() {
  variants = (Array.isArray(product.variants) ? product.variants : []).filter((variant) =>
    typeof variant.priceId === 'string' && /^price_[A-Za-z0-9]+$/.test(variant.priceId) &&
    Number.isInteger(variant.amount) && typeof variant.currency === 'string',
  );
  const sizeRank = new Map(standardSizeOrder.map((size, index) => [size, index]));
  requiresSizeSelection = sizeSelectionCategories.has(product.category);
  if (requiresSizeSelection) {
    variants = variants.filter((variant) => selectableClothingSizes.has(String(variant.label || '').trim().toUpperCase()));
  }
  if (variants.length > 1 && variants.every((variant) => sizeRank.has(String(variant.label || '').trim().toUpperCase()))) {
    variants.sort((first, second) => sizeRank.get(first.label.trim().toUpperCase()) - sizeRank.get(second.label.trim().toUpperCase()));
  }
  selectedVariant = requiresSizeSelection ? null : (variants.find((variant) => variant.isDefault) || variants[0] || null);
  productVariantSelect.replaceChildren();
  const labeledVariants = variants.filter((variant) => typeof variant.label === 'string' && variant.label.trim());
  const hasChoice = requiresSizeSelection || labeledVariants.length > 0;
  const variantHint = document.getElementById('productVariantHint');
  const variantLabel = productVariantPicker.querySelector('label');
  productVariantSelect.required = requiresSizeSelection;
  if (variantLabel) variantLabel.textContent = requiresSizeSelection ? 'Wybierz rozmiar' : 'Wybierz wariant';

  if (hasChoice) {
    productVariantPicker.hidden = false;
    if (requiresSizeSelection && variants.length) {
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = 'Wybierz rozmiar';
      placeholder.selected = true;
      productVariantSelect.append(placeholder);
      if (variantHint) variantHint.textContent = 'Wybierz dostępny rozmiar. Cena zaktualizuje się po wyborze.';
    }
    variants.forEach((variant, index) => {
      const label = variant.label || `Wariant ${index + 1}`;
      const option = document.createElement('option');
      option.value = variant.priceId;
      option.textContent = `${label} · ${formatPrice(variant.amount, variant.currency)}`;
      productVariantSelect.append(option);
    });
    productVariantSelect.value = selectedVariant?.priceId || '';
    productVariantSelect.disabled = requiresSizeSelection && variants.length === 0;
    if (requiresSizeSelection && !variants.length) {
      const unavailable = document.createElement('option');
      unavailable.value = '';
      unavailable.textContent = 'Rozmiary są chwilowo niedostępne';
      unavailable.selected = true;
      productVariantSelect.append(unavailable);
      if (variantHint) variantHint.textContent = 'Ten produkt nie ma jeszcze skonfigurowanych rozmiarów. Skontaktuj się z nami, aby sprawdzić dostępność.';
      productAddStatus.textContent = 'Nie dodamy produktu do koszyka bez wybranego rozmiaru.';
    }
  } else {
    productVariantPicker.hidden = true;
    productVariantSelect.disabled = false;
    if (variantHint) variantHint.textContent = 'Wybierz dostępny rozmiar lub wariant przed dodaniem produktu do koszyka.';
  }
  renderSelectedVariant();
}

function renderSpecs(details) {
  const specs = document.getElementById('productSpecs');
  specs.replaceChildren();
  Object.entries(detailLabels).forEach(([key, label]) => {
    const value = details?.[key];
    if (typeof value !== 'string' || !value.trim()) return;
    specs.append(makeElement('dt', '', label), makeElement('dd', '', value));
  });
  specs.hidden = specs.children.length === 0;
}

function renderSizeGuide(guide) {
  if (!productSizeGuide) return;
  const image = document.getElementById('productSizeGuideImage');
  if (!guide || typeof guide.image !== 'string' || !guide.image.startsWith('/size-guide-media/')) {
    productSizeGuide.hidden = true;
    image.removeAttribute('src');
    return;
  }
  image.src = guide.image;
  image.alt = `Tabela rozmiarów — ${categoryLabels[product.category] || 'produkt'}`;
  productSizeGuide.hidden = false;
}

function renderProduct(payload) {
  product = payload;
  product.name = typeof product.name === 'string' ? product.name : 'Produkt Rude Gift Print';
  document.title = `${product.name} — Rude Gift Print`;
  const descriptionMeta = document.querySelector('meta[name="description"]');
  if (descriptionMeta) {
    const description = String(product.description || 'Sprawdź szczegóły produktu w sklepie Rude Gift Print.').replace(/\s+/g, ' ').trim();
    descriptionMeta.setAttribute('content', description.slice(0, 160));
  }
  document.getElementById('productTitle').textContent = product.name;
  productAddStatus.textContent = '';
  document.getElementById('productCategory').textContent = (categoryLabels[product.category] || 'PRODUKT').toUpperCase();
  document.getElementById('productDescription').textContent = product.description || 'Informacje o tym produkcie są chwilowo niedostępne.';
  renderGallery(product.images);
  renderVariantPicker();
  renderSpecs(product.details);
  renderSizeGuide(product.sizeGuide);
  const copyableUrl = `${window.location.origin}${productPath(product)}`;
  if (window.location.pathname !== productPath(product)) {
    const returnTo = new URLSearchParams(window.location.search).get('from');
    const suffix = returnTo ? `?from=${encodeURIComponent(returnTo)}` : '';
    window.history.replaceState(null, '', `${productPath(product)}${suffix}`);
  }
  document.getElementById('copyProductLink').dataset.productUrl = copyableUrl;
  productDetail.hidden = false;
  productLoadState.hidden = true;
}

async function loadProduct() {
  if (!/^prod_[A-Za-z0-9]+$/.test(productId)) {
    productStateTitle.textContent = 'Nie znaleziono produktu.';
    productStateMessage.textContent = 'Wróć do sklepu i wybierz produkt z aktualnej oferty.';
    productRetryButton.hidden = true;
    return;
  }
  const initialData = document.getElementById('productInitialData');
  if (initialData) {
    try {
      const initialProduct = JSON.parse(initialData.textContent || '{}');
      if (initialProduct.id === productId && Array.isArray(initialProduct.variants)) {
        renderProduct(initialProduct);
        return;
      }
    } catch {
      // Fall through to the product API if server-rendered page data is invalid.
    }
  }
  productDetail.hidden = true;
  productLoadState.hidden = false;
  productRetryButton.hidden = true;
  if (productLoadContact) productLoadContact.hidden = true;
  productStateTitle.textContent = 'Ładuję szczegóły produktu.';
  productStateMessage.textContent = 'Pobieram opis, zdjęcia i dostępne warianty.';
  try {
    const response = await fetch(`/api/products/${encodeURIComponent(productId)}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.product) {
      productStateTitle.textContent = response.status === 404 ? 'Ten produkt nie jest już dostępny.' : 'Nie udało się załadować produktu.';
      productStateMessage.textContent = response.status === 404
        ? 'Sprawdź aktualną ofertę w sklepie.'
        : 'Katalog jest chwilowo niedostępny. Spróbuj ponownie później albo skontaktuj się z nami.';
      if (productLoadContact) productLoadContact.hidden = response.status === 404;
      productRetryButton.hidden = response.status === 404;
      return;
    }
    renderProduct(payload.product);
  } catch {
    productStateTitle.textContent = 'Nie udało się połączyć ze sklepem.';
    productStateMessage.textContent = 'Sprawdź połączenie i spróbuj ponownie.';
    if (productLoadContact) productLoadContact.hidden = false;
    productRetryButton.hidden = false;
  }
}

async function loadPurchaseAvailability() {
  const note = document.getElementById('productPaymentNote');
  if (!note) return;
  const setNote = (message, addContactLink = false) => {
    note.replaceChildren(document.createTextNode(message));
    if (addContactLink) {
      const link = document.createElement('a');
      link.href = 'mailto:kontakt@rude-gp.pl';
      link.textContent = 'Napisz do nas.';
      note.append(document.createTextNode(' '), link);
    }
  };
  try {
    const response = await fetch('/api/store-info', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!response.ok) throw new Error('store status unavailable');
    const payload = await response.json();
    if (payload.readiness?.checkoutReady) {
      purchaseAvailability = 'ready';
      setNote('Płatność jest obsługiwana na bezpiecznej stronie Stripe. Pełny koszt dostawy zobaczysz przed zapłatą.');
    } else {
      purchaseAvailability = 'unavailable';
      setNote('Sprzedaż internetowa jest chwilowo niedostępna. W sprawie tego produktu skontaktuj się z nami.', true);
    }
  } catch {
    purchaseAvailability = 'unavailable';
    setNote('Nie możemy teraz potwierdzić dostępności zakupów online. Spróbuj później lub napisz do nas.', true);
  }
  renderSelectedVariant();
}

productVariantSelect.addEventListener('change', () => {
  selectedVariant = variants.find((variant) => variant.priceId === productVariantSelect.value) || null;
  productAddStatus.textContent = '';
  renderSelectedVariant();
});

productAddButton.addEventListener('click', () => {
  if (!product || !selectedVariant || !window.RudeGiftCart) return;
  const added = window.RudeGiftCart.addItem({
    productId: product.id,
    priceId: selectedVariant.priceId,
    name: product.name,
    imageUrl: product.images?.[0] || '',
  }, {
    label: selectedVariant.label || '',
    amount: selectedVariant.amount,
    currency: selectedVariant.currency,
  });
  if (added) productAddStatus.textContent = 'Produkt dodano do koszyka.';
});

window.addEventListener('rude-gift-cart-change', () => {
  if (productAddStatus.textContent === 'Produkt dodano do koszyka.') productAddStatus.textContent = '';
});

document.getElementById('galleryPrevious').addEventListener('click', () => selectImage(activeImageIndex - 1));
document.getElementById('galleryNext').addEventListener('click', () => selectImage(activeImageIndex + 1));
productRetryButton.addEventListener('click', loadProduct);
document.getElementById('copyProductLink').addEventListener('click', async (event) => {
  const link = event.currentTarget.dataset.productUrl || window.location.href;
  try {
    await navigator.clipboard.writeText(link);
    copyProductStatus.textContent = 'Link skopiowany.';
  } catch {
    copyProductStatus.textContent = 'Skopiuj adres strony z paska przeglądarki.';
  }
});

setReturnLink();
loadProduct();
loadPurchaseAvailability();
