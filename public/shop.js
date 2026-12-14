const departments = new Set(['men', 'women', 'kids', 'all']);
const categories = new Set(['pants', 'blouses', 'hoodies', 'sweaters', 'accessories']);
const categoryLabels = { pants: 'Spodnie', blouses: 'Bluzki', hoodies: 'Bluzy', sweaters: 'Swetry', accessories: 'Akcesoria' };

const grid = document.getElementById('catalogGrid');
const catalogLoading = document.getElementById('catalogLoading');
const catalogStatus = document.getElementById('catalogStatus');
const retryCatalogButton = document.getElementById('retryCatalog');
const catalogContactLink = document.getElementById('catalogContact');
const productCount = document.getElementById('productCount');
const loadMoreButton = document.getElementById('loadMore');
const searchForm = document.getElementById('productSearchForm');
const searchInput = document.getElementById('productSearch');
const searchEmpty = document.getElementById('searchEmpty');
const catalogEmpty = document.getElementById('catalogEmpty');
const catalogEmptyTitle = document.getElementById('catalogEmptyTitle');
const catalogEmptyMessage = document.getElementById('catalogEmptyMessage');
const catalogEmptyAllLink = document.getElementById('catalogEmptyAllLink');
let catalogRequestId = 0;
let catalogController = null;

const query = new URLSearchParams(window.location.search);
const initialDepartment = query.get('department');
const initialCategory = query.get('category');
const initialSearch = (query.get('q') || '').trim().slice(0, 80);
const state = {
  department: initialCategory === 'accessories' ? 'all' : (departments.has(initialDepartment) ? initialDepartment : 'all'),
  category: categories.has(initialCategory) ? initialCategory : '',
  searchTerm: initialSearch,
  cursor: null,
  hasMore: false,
  loading: false,
  products: [],
};

searchInput.value = state.searchTerm;

function makeElement(tagName, className, text) {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function formatPrice(amount, currency) {
  if (!Number.isInteger(amount) || !currency) return 'Cena niedostępna';
  try {
    const formatter = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: currency.toUpperCase() });
    const fractionDigits = formatter.resolvedOptions().maximumFractionDigits;
    const majorAmount = amount / (10 ** fractionDigits);
    return formatter.format(majorAmount);
  } catch {
    return 'Cena niedostępna';
  }
}

function updateUrl() {
  const next = new URL(window.location.href);
  next.searchParams.set('department', state.department);
  if (state.category) next.searchParams.set('category', state.category);
  else next.searchParams.delete('category');
  if (state.searchTerm) next.searchParams.set('q', state.searchTerm);
  else next.searchParams.delete('q');
  window.history.replaceState({}, '', next);
}

function updateFilterButtons() {
  document.querySelectorAll('[data-department]').forEach((button) => {
    const active = button.dataset.department === state.department;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-category]').forEach((button) => {
    const active = button.dataset.category === state.category;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function categoryLabel(category) {
  return categoryLabels[category] || 'Odzież';
}

function productPath(product) {
  const slug = String(product?.name || 'produkt').toLocaleLowerCase('pl-PL')
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'produkt';
  return `/produkt/${slug}-${product.id}`;
}

function createProductCard(product) {
  const card = makeElement('article', 'product-card');
  const detailsUrl = new URL(productPath(product), window.location.origin);
  const returnUrl = new URL('/sklep', window.location.origin);
  returnUrl.searchParams.set('department', state.department);
  if (state.category) returnUrl.searchParams.set('category', state.category);
  if (state.searchTerm) returnUrl.searchParams.set('q', state.searchTerm);
  detailsUrl.searchParams.set('from', `${returnUrl.pathname}${returnUrl.search}`);
  const media = makeElement('a', 'product-media');
  media.href = detailsUrl.href;
  media.setAttribute('aria-label', `Zobacz produkt: ${product.name}`);

  if (product.imageUrl) {
    const image = document.createElement('img');
    image.src = product.imageUrl;
    image.alt = '';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => {
      image.remove();
      media.classList.add('is-placeholder');
      media.setAttribute('aria-label', `Brak zdjęcia produktu: ${product.name}`);
    }, { once: true });
    media.append(image);
  } else {
    media.classList.add('is-placeholder');
  }

  const info = makeElement('div', 'product-info');
  const nameLink = makeElement('a', 'product-name-link');
  nameLink.href = detailsUrl.href;
  nameLink.append(makeElement('h3', 'product-name', product.name));
  info.append(nameLink);
  info.append(makeElement('p', 'product-price', product.priceActive ? formatPrice(product.amount, product.currency) : 'Sprawdź warianty'));
  if (product.description) info.append(makeElement('p', 'product-description', product.description));
  info.append(makeElement('p', 'product-category', categoryLabel(product.category)));
  const detailsLink = makeElement('a', 'product-open-link', 'Zobacz szczegóły');
  detailsLink.href = detailsUrl.href;
  detailsLink.setAttribute('aria-label', `Zobacz opis, zdjęcia i warianty: ${product.name}`);
  info.append(detailsLink);

  card.append(media, info);
  return card;
}

function renderProducts(products, append = false) {
  if (!append) grid.replaceChildren();
  const fragment = document.createDocumentFragment();
  products.forEach((product) => fragment.append(createProductCard(product)));
  grid.append(fragment);
  const count = grid.children.length;
  const countLabel = count === 1 ? 'model' : (count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? 'modele' : 'modeli');
  productCount.textContent = count ? `${count} ${countLabel}` : '';
}

async function loadProducts({ append = false } = {}) {
  if (state.loading && append) return;
  if (state.loading && !append) catalogController?.abort();
  const requestId = ++catalogRequestId;
  catalogController = new AbortController();
  state.loading = true;
  loadMoreButton.disabled = true;
  loadMoreButton.textContent = 'Ładowanie…';
  if (!append && catalogLoading) catalogLoading.hidden = false;
  if (!append) {
    const checkoutCancelled = query.get('checkout') === 'cancelled';
    catalogStatus.querySelector('span').textContent = checkoutCancelled
      ? 'Płatność nie została dokończona. Wybrane produkty nadal są w Twojej torbie.'
      : '';
    catalogStatus.hidden = !checkoutCancelled;
    if (catalogContactLink) catalogContactLink.hidden = true;
    searchEmpty.hidden = true;
    catalogEmpty.hidden = true;
  }
  if (!append) grid.replaceChildren();

  const params = new URLSearchParams({
    department: state.department,
    limit: '24',
  });
  if (state.category) params.set('category', state.category);
  if (state.searchTerm) params.set('q', state.searchTerm);
  if (append && state.cursor) params.set('cursor', state.cursor);

  try {
    const response = await fetch(`/api/products?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: catalogController.signal,
    });
    if (requestId !== catalogRequestId) return;
    const payload = await response.json().catch(() => ({}));
    if (requestId !== catalogRequestId) return;
    if (!response.ok) {
      grid.replaceChildren();
      productCount.textContent = '';
      catalogEmpty.hidden = true;
      const catalogNotConfigured = payload.error === 'products_not_configured';
      catalogStatus.querySelector('span').textContent = catalogNotConfigured
        ? 'Oferta jest chwilowo niedostępna. Napisz do nas, jeśli chcesz zapytać o produkty.'
        : response.status === 503
          ? 'Nie możemy teraz wyświetlić oferty. Spróbuj ponownie później albo skontaktuj się z nami.'
          : 'Nie udało się wczytać oferty. Spróbuj ponownie albo skontaktuj się z nami.';
      catalogStatus.hidden = false;
      if (catalogContactLink) catalogContactLink.hidden = false;
      if (retryCatalogButton) retryCatalogButton.hidden = catalogNotConfigured;
      state.hasMore = false;
      state.cursor = null;
      return;
    }

    const products = Array.isArray(payload.products) ? payload.products : [];
    state.products = append ? [...state.products, ...products] : products;
    state.cursor = payload.nextCursor || null;
    state.hasMore = Boolean(payload.hasMore && state.cursor);
    renderProducts(products, append);
    if (!state.products.length) {
      grid.replaceChildren();
      productCount.textContent = '';
      if (state.searchTerm) {
        catalogEmpty.hidden = true;
        searchEmpty.hidden = false;
        searchEmpty.firstChild.textContent = state.hasMore
          ? 'Nie znaleziono jeszcze pasujących produktów w sprawdzonej części katalogu. '
          : 'Nie znaleziono produktów dla tego wyszukiwania. ';
      } else {
        searchEmpty.hidden = true;
        catalogEmpty.hidden = false;
        const entireCatalogSelected = state.department === 'all' && !state.category;
        catalogEmptyTitle.textContent = entireCatalogSelected
          ? 'Nowa kolekcja pojawi się wkrótce.'
          : state.category === 'accessories'
            ? 'Nie znaleźliśmy teraz akcesoriów.'
            : 'Nie znaleźliśmy produktów w tym widoku.';
        catalogEmptyMessage.textContent = entireCatalogSelected
          ? 'Zajrzyj ponownie, aby odkryć najnowsze produkty Rude Gift Print.'
          : 'Wybierz inny dział albo kategorię, aby sprawdzić pozostałą ofertę.';
        if (catalogEmptyAllLink) catalogEmptyAllLink.hidden = entireCatalogSelected;
      }
    } else {
      catalogEmpty.hidden = true;
      searchEmpty.hidden = true;
    }
  } catch (error) {
    if (requestId !== catalogRequestId || error.name === 'AbortError') return;
    if (!append) grid.replaceChildren();
    searchEmpty.hidden = true;
    catalogEmpty.hidden = true;
    productCount.textContent = '';
    catalogStatus.querySelector('span').textContent = 'Nie udało się połączyć ze sklepem. Spróbuj ponownie albo skontaktuj się z nami.';
    catalogStatus.hidden = false;
    if (catalogContactLink) catalogContactLink.hidden = false;
    if (retryCatalogButton) retryCatalogButton.hidden = false;
  } finally {
    if (requestId === catalogRequestId) {
      state.loading = false;
      if (catalogLoading) catalogLoading.hidden = true;
      loadMoreButton.hidden = !state.hasMore;
      loadMoreButton.disabled = false;
      loadMoreButton.textContent = 'Pokaż więcej produktów';
    }
  }
}

document.querySelectorAll('[data-department]').forEach((button) => {
  button.addEventListener('click', () => {
    state.department = button.dataset.department;
    if (state.category === 'accessories') state.category = '';
    state.cursor = null;
    state.products = [];
    updateFilterButtons();
    updateUrl();
    loadProducts();
  });
});

document.querySelectorAll('[data-category]').forEach((button) => {
  button.addEventListener('click', () => {
    state.category = button.dataset.category;
    if (state.category === 'accessories') state.department = 'all';
    state.cursor = null;
    state.products = [];
    updateFilterButtons();
    updateUrl();
    loadProducts();
  });
});

let searchTimer = null;
function applySearch() {
  const nextTerm = searchInput.value.trim().slice(0, 80);
  if (nextTerm === state.searchTerm) return;
  state.searchTerm = nextTerm;
  state.cursor = null;
  state.products = [];
  updateUrl();
  loadProducts();
}

searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  window.clearTimeout(searchTimer);
  applySearch();
  document.getElementById('catalog').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
searchInput.addEventListener('input', () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(applySearch, 350);
});
document.getElementById('clearSearch').addEventListener('click', () => {
  searchInput.value = '';
  applySearch();
  searchInput.focus();
});

loadMoreButton.addEventListener('click', () => loadProducts({ append: true }));
retryCatalogButton.addEventListener('click', () => loadProducts());

updateFilterButtons();
loadProducts();

if (query.get('checkout') === 'cancelled') {
  window.RudeGiftCart?.open();
  query.delete('checkout');
  const next = new URL(window.location.href);
  next.searchParams.delete('checkout');
  window.history.replaceState({}, '', next);
} else if (query.get('cart') === 'open') {
  window.RudeGiftCart?.open();
  const next = new URL(window.location.href);
  next.searchParams.delete('cart');
  window.history.replaceState({}, '', next);
}

async function initializeShopHero() {
  const hero = document.getElementById('shopHero');
  if (!hero) return;
  const response = await fetch('/api/homepage', { headers: { Accept: 'application/json' }, cache: 'no-store' }).catch(() => null);
  if (!response?.ok) return;
  const payload = await response.json().catch(() => ({}));
  const homepage = payload.homepage;
  if (!Array.isArray(homepage?.slides) || homepage.slides.length === 0) return;

  const eyebrow = hero.querySelector('[data-slide-eyebrow]');
  const title = hero.querySelector('[data-slide-title]');
  const description = hero.querySelector('[data-slide-description]');
  const cta = hero.querySelector('[data-slide-cta]');
  const image = hero.querySelector('[data-slide-image]');
  const caption = hero.querySelector('[data-slide-caption]');
  const controls = hero.querySelector('#shopHeroControls');
  const dots = hero.querySelector('[data-slide-dots]');
  const position = hero.querySelector('[data-slide-position]');
  const pauseButton = hero.querySelector('[data-slide-pause]');
  const slides = homepage.slides;
  const intervalMs = Math.min(15000, Math.max(3000, Number(homepage.intervalMs) || 6500));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let activeIndex = 0;
  let paused = reducedMotion;
  let timer = null;

  const updatePauseButton = () => {
    pauseButton.setAttribute('aria-pressed', String(paused));
    pauseButton.textContent = paused ? 'Wznów' : 'Pauza';
  };
  const scheduleNext = () => {
    window.clearTimeout(timer);
    if (slides.length < 2 || paused || document.hidden) return;
    timer = window.setTimeout(() => showSlide(activeIndex + 1), intervalMs);
  };
  const showSlide = (nextIndex) => {
    activeIndex = (nextIndex + slides.length) % slides.length;
    const slide = slides[activeIndex];
    hero.classList.add('is-changing');
    eyebrow.textContent = slide.eyebrow || '';
    title.textContent = slide.title || '';
    description.textContent = slide.description || '';
    description.hidden = !slide.description;
    cta.hidden = !slide.buttonText;
    cta.href = slide.buttonHref || '#catalog';
    cta.replaceChildren();
    cta.append(document.createTextNode(slide.buttonText || ''));
    image.alt = slide.imageAlt || slide.title || '';
    image.src = slide.image;
    caption.textContent = slide.caption || '';
    caption.hidden = !slide.caption;
    position.textContent = `${activeIndex + 1} / ${slides.length}`;
    Array.from(dots.children).forEach((dot, index) => {
      if (index === activeIndex) dot.setAttribute('aria-current', 'true');
      else dot.removeAttribute('aria-current');
    });
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => hero.classList.remove('is-changing')));
    scheduleNext();
  };

  dots.replaceChildren(...slides.map((slide, index) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.setAttribute('aria-label', `Pokaż slajd ${index + 1}: ${slide.title || ''}`);
    dot.addEventListener('click', () => showSlide(index));
    return dot;
  }));
  controls.hidden = slides.length < 2;
  hero.querySelector('[data-slide-prev]').addEventListener('click', () => showSlide(activeIndex - 1));
  hero.querySelector('[data-slide-next]').addEventListener('click', () => showSlide(activeIndex + 1));
  pauseButton.addEventListener('click', () => {
    paused = !paused;
    updatePauseButton();
    scheduleNext();
  });
  hero.addEventListener('keydown', (event) => {
    if (slides.length < 2) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      showSlide(activeIndex + 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      showSlide(activeIndex - 1);
    }
  });
  document.addEventListener('visibilitychange', scheduleNext);
  updatePauseButton();
  showSlide(0);
}

initializeShopHero();
