# Rude Gift Print

Responsywny sklep internetowy Rude Gift Print. Adres główny otwiera od razu cały katalog, z wyszukiwaniem, działami Wszystko / Męskie / Damskie / Dla dzieci, kategoriami Spodnie / Bluzki / Bluzy / Swetry / Akcesoria, koszykiem i płatnością Stripe Checkout.

Katalog nie zawiera produktów demonstracyjnych ani wpisanych na stałe. Karty, ceny, opisy i zdjęcia pojawiają się wyłącznie dla aktywnych produktów pobranych ze Stripe. Wyszukiwanie i filtry działają na danych katalogu Stripe. Na stronie wstępnej użyto zdjęcia pracowni, a nie wizualizacji produktu.

## Uruchomienie lokalne

Wymagany wspierany Node.js LTS: co najmniej 22.16, 24 lub 26. Lokalnie dane zapisuje wbudowany moduł `node:sqlite`; wdrożenie Vercel używa Neon Postgres i Vercel Blob.

1. Skopiuj `.env.example` do ignorowanego przez Git `.env.local`.
2. Ustaw testowy `STRIPE_SECRET_KEY` i, jeśli testujesz webhook, `STRIPE_WEBHOOK_SECRET`.
3. Uzupełnij `config/store-info.json`.
4. Uruchom `npm start` i otwórz `http://localhost:3000`.

Test pełnego przepływu uruchom poleceniem `npm test`. Test kopiuje aplikację do katalogu tymczasowego i używa lokalnych atrap Stripe, przewoźników i SMTP; sprawdza konfigurację MFA, odrzucenie nieprawidłowego kodu, ukrycie tymczasowo wyłączonych punktów odbioru, działanie dostaw kurierskich bez kluczy punktów, stawki dostawy, natychmiastowo płatny Checkout z ręczną obsługą faktury, podpis i ponowienie webhooka, zapis zamówienia, etapy realizacji, maile HTML, zgłoszenie zwrotu ze zdjęciem oraz odtworzenie danych po restarcie bez ponownego wysłania wiadomości. Nie obciąża prawdziwych usług ani nie wysyła wiadomości poza komputer.

## Panel zamówień

Panel znajduje się pod adresem `/admin`. Ustaw własne `ADMIN_USERNAME` i `ADMIN_PASSWORD` (co najmniej 10 znaków); projekt nie ma domyślnego hasła. Na produkcji wymagany jest też losowy sekret `ADMIN_TOTP_SECRET` w Base32, dodany do aplikacji uwierzytelniającej jako kod czasowy. Jeśli sekret zostanie ustawiony lokalnie, logowanie również wymaga kodu MFA. Sesja administratora wygasa po 8 godzinach, logowanie jest ograniczane po kilku nieudanych próbach, a produkcyjne logowanie wymaga HTTPS. Checkout pozostaje zablokowany, dopóki konto administratora i MFA nie są skonfigurowane.

Po zalogowaniu panel pokazuje checklistę uruchomienia: sprawdza połączenie Stripe, obecność przynajmniej jednego produktu widocznego w sklepie, webhook, dostawy, SMTP, dokumenty, VAT, odprawę dla kierunków poza unijnym obszarem celnym, retencję i dostawców danych, produkcyjne HTTPS, MFA administratora oraz stan kopii zapasowej i testu odtworzenia. Lista pokazuje stan konfiguracji i pomaga wskazać brakujące elementy; pełny zakup testowy w odrębnym środowisku testowym Stripe nadal jest zalecany. Brak kopii nie blokuje checkoutu, ale pozostaje ryzykiem operacyjnym. Dane prawne są gotowe dopiero po uzupełnieniu treści i ustawieniu `LEGAL_INFO_APPROVED=true` po ich zatwierdzeniu.

`.env.local` jest ładowany przed `.env`. Lokalny serwer domyślnie pomija klucze Stripe trybu live (`sk_live_` i `rk_live_`); ich lokalne użycie wymaga jawnego `ALLOW_LIVE_STRIPE_KEY_IN_DEVELOPMENT=true`. Lokalny checkout live pozostaje zablokowany przez brak publicznej domeny HTTPS i pozostałe warunki gotowości. Na hostingu produkcyjnym sekrety ustaw w bezpiecznej konfiguracji środowiska.

Lokalnie zamówienia, formularze zwrotów i reklamacji, kolejka e-mail oraz ustawienia slajdów i tabel rozmiarów są przechowywane w SQLite `data/store.sqlite`, a pliki w prywatnych podkatalogach `data/`. Na Vercel te dane trafiają do Neon Postgres, a zdjęcia do prywatnego Vercel Blob; zdjęcia zgłoszeń są udostępniane wyłącznie po sprawdzeniu sesji administratora. Bez podłączonej bazy ścieżki wymagające zapisu zwracają kontrolowany komunikat 503, a checkout pozostaje wyłączony — aplikacja nie zapisuje danych w tymczasowym `/tmp`.

Automatyczna retencja uruchamia się przy starcie i raz dziennie lokalnie; na Vercel uruchamia ją zadanie Cron zdefiniowane w `vercel.json` i chronione przez `CRON_SECRET`. Zamówienia są usuwane 1 stycznia po upływie sześciu lat od końca roku transakcji; otwarte sprawy wstrzymują usunięcie powiązanego zamówienia. Zamknięte zgłoszenia i załączniki są usuwane po sześciu latach, otwarte pozostają do rozstrzygnięcia, a zakończone wpisy kolejki e-mail po 90 dniach. Panel administratora pokazuje liczby rekordów i ostatnie czyszczenie; administrator może też uruchomić je ręcznie. Niezależną kopię Neon i Blob oraz próbę odtworzenia skonfiguruj przed zwiększeniem skali sprzedaży; brak tego potwierdzenia nie jest technicznym warunkiem checkoutu.

Zdjęcia wgrane do slajdów strony głównej na Vercel trafiają do prywatnego Blob i są serwowane przez witrynę. Lokalnie pozostają w `data/`; po zapisaniu slajdów aplikacja usuwa lokalne zdjęcia nieużywane od co najmniej 30 dni.

## Wdrożenie na Vercel

`vercel.json` kieruje żądania do Node.js Function, a funkcja dołącza pliki `public/` i `config/`. Vercel nie zapewnia trwałego zapisu w systemie plików ani stale działającego procesu. Dlatego produkcja wymaga podłączonego Neon Postgres i prywatnego Vercel Blob; nie używaj `/tmp` do zamówień, zgłoszeń ani plików.

1. W projekcie Vercel utwórz lub podłącz bazę Neon Postgres. Ustaw `DATABASE_URL` na pooled connection string (kod przyjmuje też `POSTGRES_URL`). Aplikacja tworzy tabele podczas uruchomienia.
2. Utwórz i podłącz **prywatny** Vercel Blob. Ta sama prywatna przestrzeń przechowuje zdjęcia slajdów, tabel rozmiarów i załączniki reklamacji. Sklep pośredniczy w ich odczycie; załączniki reklamacji wymagają zalogowania administratora.
3. W Vercel dodaj sekrety `ADMIN_SESSION_SECRET` (losowy, min. 32 znaki) i `CRON_SECRET`, oprócz pozostałych wymaganych danych z `.env.example`. Nie zapisuj ich w repozytorium. Sesja admina jest podpisywana, więc działa między różnymi instancjami funkcji.
4. Upewnij się, że `PUBLIC_SITE_URL` wskazuje domenę HTTPS sklepu. W Stripe ustaw webhook na `https://TWOJA-DOMENA/api/stripe/webhook` i wpisz sekret `STRIPE_WEBHOOK_SECRET` do środowiska produkcyjnego Vercel.
5. Codzienna retencja uruchamia się przez Cron o 03:00 UTC. Ustaw `CRON_SECRET` jako zmienną produkcyjną, żeby endpoint retencji akceptował tylko wywołanie z poprawnym tokenem.
6. Skonfiguruj kopie Neon i Blob, sprawdź ich odtworzenie i wykonaj pełne zamówienie testowe. Ustaw `CHECKOUT_ENABLED=true` dopiero po przejściu checklisty w panelu administratora.

Jeżeli Neon lub Blob nie jest podłączony albo jest niedostępny, funkcja nadal może zwracać stronę sklepu i katalog, ale panel, formularze oraz operacje zapisujące zwrócą kontrolowany błąd 503, a checkout pozostanie wyłączony. To celowe zabezpieczenie przed przyjęciem płatności bez trwałego zapisu zamówienia.

## Katalog Stripe

W Stripe Dashboard dodawaj produkty i ceny. Dla każdego produktu ustaw metadane:

| Klucz | Dozwolone wartości | Etykiety w sklepie |
| --- | --- | --- |
| `department` | `men`, `women`, `kids`, `all` | Męskie, Damskie, Dla dzieci, wszystkie |
| `category` | `pants`, `blouses`, `hoodies`, `sweaters`, `accessories` | Spodnie, Bluzki, Bluzy, Swetry, Akcesoria |

Produkty muszą być aktywne, mieć dozwolone metadane i aktywną cenę jednorazową. Akcesoria ustawiaj z `department=all` i `category=accessories`. Sklep pobiera katalog po stronie serwera i stronicuje wyniki, aby obsłużyć większą liczbę produktów. Nie ma lokalnego panelu dodawania produktów.

Opis wpisz w polu opisu produktu, a zdjęcia dodaj w polu obrazów Stripe — sklep pokaże galerię z maksymalnie ośmioma zdjęciami. Opcjonalne metadane produktu `display_name`, `material`, `fit`, `care`, `size_guide` i `origin` uzupełniają nazwę oraz sekcję szczegółów.

Rozmiary i inne warianty konfiguruj jako osobne aktywne ceny jednorazowe tego samego produktu. Dla ubrań używaj etykiet `S`, `M`, `L`, `XL`, `2XL` i `3XL`. W metadanych każdej ceny ustaw `size` (np. `M`) albo `option` (np. `M · czarny`); wybór pojawi się na stronie produktu, w koszyku i w panelu zamówień. Sklep nie tworzy cen ani wariantów samodzielnie — każdy rozmiar, który ma być kupowany, musi mieć aktywną cenę w Stripe. Zostaw jedną aktywną cenę na każdy wariant, walutę wspólną dla produktu i sprawdź kwotę każdej ceny przed publikacją. Jeśli produkt nie ma wariantów, wystarczy jego cena domyślna.

Każdy produkt z aktywnego katalogu ma własną stronę `/produkt/<slug>-<id>` z opisem, galerią zdjęć, wariantami, tabelą rozmiarów dla przypisanej grupy oraz przyciskiem kopiowania linku. Tabele w panelu są wspólne dla dziewięciu grup: spodnie, bluzki i bluzy osobno dla działów męskiego, damskiego i dziecięcego. Tabela pokaże się na stronie produktu dopiero po wpisaniu co najmniej jednego wymiaru.

Publiczny katalog pokazuje tylko aktywne produkty z aktywną ceną domyślną typu jednorazowego. Produkty bez takiej ceny nie trafiają do listy sklepu ani nie zaliczają kontroli gotowości katalogu w panelu.

## SEO produktów

- `/sitemap.xml` zawiera aktywne strony produktów z katalogu Stripe.
- Dla każdego produktu serwer generuje kanoniczny adres `/produkt/<slug>-<id>`, tytuł i opis, Open Graph, kartę Twitter oraz dane strukturalne `Product` z zakresem cen wariantów. Stary adres `/produkt?id=prod_...` przekierowuje w przeglądarce do czytelnej ścieżki.
- Dane produktu są dołączane do HTML, dzięki czemu skrypt strony nie wykonuje drugiego żądania do Stripe przy pierwszym renderowaniu. Gdy JavaScript jest wyłączony, strona zawiera uproszczony opis produktu.

## Płatności i bezpieczeństwo

- Klucz Stripe jest czytany tylko przez `server.js`; nie trafia do HTML, JavaScriptu przeglądarki ani odpowiedzi API.
- Użyj ograniczonego klucza testowego/live z minimalnymi uprawnieniami potrzebnymi do odczytu produktów i cen, tworzenia sesji Checkout oraz odczytu sesji i pozycji zamówienia.
- Checkout sprawdza po stronie serwera, czy cena i produkt są aktywne oraz sklasyfikowane w dozwolonym katalogu. Kwoty z przeglądarki nie są używane.
- Próba rozpoczęcia płatności ma 128-bitowy klucz idempotencji. Przy tym samym koszyku, kraju, metodzie dostawy i punkcie odbioru ponowienie po utracie odpowiedzi używa tego samego klucza przez maksymalnie 24 godziny, dzięki czemu Stripe zwraca tę samą sesję zamiast tworzyć nową.
- Sekret webhooka służy do weryfikacji podpisu Stripe i nie może być publiczny.
- Panel administratora wymaga HTTPS. Jeśli serwer działa za reverse proxy innym niż lokalny proxy loopback, ustaw `TRUSTED_PROXY_IPS` na dokładne adresy IP zaufanego proxy, które wysyła nagłówek `X-Forwarded-Proto: https`.
- Checkout wymaga poprawnych kluczy Stripe, webhooka, domeny HTTPS, trwałej bazy, danych firmy, aktywnych stawek dostawy, SMTP, potwierdzeń podatkowych i prawnych oraz zabezpieczonego konta administratora. Klucz Stripe live wymaga publicznej domeny HTTPS. Potwierdzenie kopii zapasowej jest monitorowane osobno, ale nie blokuje przyjęcia zamówienia; niezależną kopię z testem odtworzenia należy skonfigurować przed większą sprzedażą. Znana cena 3XL jednej bluzy ustawiona na 1,00 zł jest zablokowana po ID ceny w katalogu i na serwerze checkoutu, dopóki sprzedawca nie zastąpi jej poprawną ceną w Stripe. Koszty i kraje dostawy są w `config/delivery-options.json`; wybrana metoda jest walidowana na serwerze, a do Stripe trafia pojedyncza stawka i jeden dozwolony kraj. Punkty odbioru InPost i DPD Pickup są tymczasowo wyłączone w konfiguracji; brak kluczy do mapy nie wyłącza dostaw kurierskich ani samego checkoutu.
- Opcja „Chcę fakturę” wymaga natychmiastowej płatności za zamówienie. Stripe zbiera imię i nazwisko, wymagany adres rozliczeniowy, opcjonalną nazwę firmy oraz numer podatkowy, jeśli klient go podaje. Sklep nie tworzy ani nie wysyła automatycznie faktury; pracownik wystawia ją po opłaceniu zamówienia i wysyła na e-mail widoczny w panelu.
- Płatność odbywa się na hostowanej stronie Stripe. Witryna nie przyjmuje ani nie przechowuje danych kart.
- Baner informuje o pamięci przeglądarki potrzebnej do działania koszyka i dostawy. Szczegóły opisują zewnętrzne hosty zdjęć; przycisk „Rozumiem” zapamiętuje zamknięcie informacji. Nie ma aktywnych narzędzi analitycznych ani reklamowych ani przełączników zgody dla nieużywanych usług.
- Baner główny domyślnie pobiera fotografie z `images.unsplash.com`. Slajdy administratora i zdjęcia produktów ze Stripe mogą również wskazywać zewnętrzne hosty; preferowane są zdjęcia wgrane do sklepu i serwowane z tej samej domeny.
- Webhook weryfikuje podpis Stripe, pobiera pozycje i dane dostawy dla sesji Checkout oraz zapisuje zamówienie do prywatnego magazynu. Panel pozwala prowadzić etapy: opłacone — nowe, kompletowanie, spakowane, wysłane, dostarczone albo anulowane. Oznaczenie zamówienia jako anulowanego nie wykonuje zwrotu płatności; zwrot trzeba obsłużyć oddzielnie w Stripe. Panel i e-mail po zmianie statusu informują o tym klienta.
- Formularz zwrotów i reklamacji przyjmuje do pięciu zdjęć JPG, PNG lub WebP (maksymalnie 3 MB na zdjęcie i 2,5 MB łącznie na Vercel). Zdjęcia i treść zgłoszeń są widoczne tylko po zalogowaniu do panelu. Każde zgłoszenie dodaje do kolejki e-mail potwierdzenie otrzymania; panel pokazuje, czy wiadomość oczekuje, została wysłana lub wymaga ponowienia.
- Potwierdzenie zakupu, aktualizacje etapu oraz potwierdzenia zwrotów/reklamacji wysyła kolejka SMTP przez szyfrowane TLS na porcie 465. Dla Home.pl wpisz host SMTP podany w panelu klienta, pełny adres skrzynki jako login oraz to samo konto jako nadawcę. Hasło ustaw wyłącznie w zmiennych środowiskowych hostingu. Checkout pozostaje wyłączony do czasu konfiguracji poczty; przejściowe błędy wysyłki po uruchomieniu sprzedaży trafiają do kolejki z ponawianiem.

- W Stripe zarejestruj webhook na `https://TWOJA-DOMENA/api/stripe/webhook` dla zdarzeń `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` i `checkout.session.expired`, a otrzymany sekret podpisu wpisz do konfiguracji środowiska. Panel zapisuje wybraną metodę dostawy i koszt; pracownik tworzy etykietę w portalu przewoźnika, po czym zapisuje numer nadania przy zamówieniu. Klient otrzymuje wtedy e-mail z numerem i oficjalną stroną śledzenia DHL, DPD lub InPost. InPost International ma dostawę kurierską do Austrii, Czech, Słowacji, Węgier i Włoch. Punkty odbioru InPost i DPD Pickup są obecnie wyłączone i nie wymagają kluczy API do złożenia zamówienia. Etykiety DHL, DPD i InPost są obecnie tworzone ręcznie w portalach przewoźników.
- Przed publikacją ustaw produkcyjną domenę HTTPS, ograniczony klucz live, webhook i uzupełnij regulamin, prywatność, cookies, dostawę, zwroty oraz dane firmy.

Pełną listę brakujących danych znajdziesz w [checkliście uruchomienia](./docs/release-checklist.md).
