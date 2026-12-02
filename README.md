# Rude Gift Print

Responsywny sklep internetowy Rude Gift Print. Adres główny otwiera od razu cały katalog, z wyszukiwaniem, działami Wszystko / Męskie / Damskie / Dla dzieci, kategoriami Spodnie / Bluzki / Bluzy / Swetry / Akcesoria, koszykiem i płatnością Stripe Checkout.

Katalog nie zawiera produktów demonstracyjnych ani wpisanych na stałe. Karty, ceny, opisy i zdjęcia pojawiają się wyłącznie dla aktywnych produktów pobranych ze Stripe. Wyszukiwanie i filtry działają na danych katalogu Stripe. Na stronie wstępnej użyto zdjęcia pracowni, a nie wizualizacji produktu.

## Uruchomienie lokalne

Wymagany wspierany Node.js LTS: co najmniej 22.16, 24 lub 26. SQLite i spójne kopie online bazy zapewnia wbudowany moduł `node:sqlite`; projekt nie wymaga paczek zewnętrznych. Obecnie zalecana jest linia 26 LTS.

1. Skopiuj `.env.example` do ignorowanego przez Git `.env.local`.
2. Ustaw testowy `STRIPE_SECRET_KEY` i, jeśli testujesz webhook, `STRIPE_WEBHOOK_SECRET`.
3. Uzupełnij `config/store-info.json`.
4. Uruchom `npm start` i otwórz `http://localhost:3000`.

Test pełnego przepływu uruchom poleceniem `npm test`. Test kopiuje aplikację do katalogu tymczasowego i używa lokalnych atrap Stripe, InPost, DPD i SMTP; sprawdza konfigurację MFA, odrzucenie nieprawidłowego kodu, wyszukiwanie i ponowną weryfikację punktów, stawki dostawy, podpis i ponowienie webhooka, zapis zamówienia, etapy realizacji, maile HTML, zgłoszenie zwrotu ze zdjęciem oraz odtworzenie danych po restarcie bez ponownego wysłania wiadomości. Nie obciąża prawdziwych usług ani nie wysyła wiadomości poza komputer.

## Panel zamówień

Panel znajduje się pod adresem `/admin`. Ustaw własne `ADMIN_USERNAME` i `ADMIN_PASSWORD` (co najmniej 10 znaków); projekt nie ma domyślnego hasła. Na produkcji wymagany jest też losowy sekret `ADMIN_TOTP_SECRET` w Base32, dodany do aplikacji uwierzytelniającej jako kod czasowy. Jeśli sekret zostanie ustawiony lokalnie, logowanie również wymaga kodu MFA. Sesja administratora wygasa po 8 godzinach, logowanie jest ograniczane po kilku nieudanych próbach, a produkcyjne logowanie wymaga HTTPS. Checkout pozostaje zablokowany, dopóki konto administratora i MFA nie są skonfigurowane.

Po zalogowaniu panel pokazuje checklistę uruchomienia: sprawdza połączenie Stripe, obecność przynajmniej jednego produktu widocznego w sklepie, webhook, dostawy, SMTP, dokumenty, VAT, odprawę dla kierunków poza unijnym obszarem celnym, retencję i dostawców danych, produkcyjne HTTPS, MFA administratora oraz potwierdzenie zaszyfrowanej kopii poza VPS i testu jej odtworzenia. Lista pokazuje stan konfiguracji i pomaga wskazać brakujące elementy; pełny zakup testowy nadal trzeba przejść przed publikacją. Dane prawne są gotowe dopiero po uzupełnieniu treści i ustawieniu `LEGAL_INFO_APPROVED=true` po ich zatwierdzeniu.

`.env.local` jest ładowany przed `.env`. Lokalny serwer domyślnie pomija klucze Stripe trybu live (`sk_live_` i `rk_live_`); ich lokalne użycie wymaga jawnego `ALLOW_LIVE_STRIPE_KEY_IN_DEVELOPMENT=true`. Lokalny checkout live pozostaje zablokowany przez brak publicznej domeny HTTPS i pozostałe warunki gotowości. Na hostingu produkcyjnym sekrety ustaw w bezpiecznej konfiguracji środowiska.

Zamówienia, formularze zwrotów i reklamacji, kolejka e-mail oraz ustawienia slajdów i tabel rozmiarów są przechowywane w bazie SQLite `data/store.sqlite`, poza folderem publicznym witryny. Załączniki zgłoszeń i zdjęcia slajdów są w prywatnych podkatalogach `data/`; podgląd zdjęć zgłoszeń wymaga sesji administratora. Katalog `data/` ma ograniczone uprawnienia i jest ignorowany przez Git. Migracja jednorazowo przenosi starsze pliki JSON do SQLite. Na hostingu użyj trwałego dysku dla `data/` i uwzględnij go w szyfrowanych kopiach zapasowych.

Automatyczna retencja uruchamia się przy starcie i raz dziennie. Zamówienia są usuwane 1 stycznia po upływie sześciu lat od końca roku transakcji; otwarte sprawy wstrzymują usunięcie powiązanego zamówienia. Zamknięte zgłoszenia i załączniki są usuwane po sześciu latach, otwarte pozostają do rozstrzygnięcia, a zakończone wpisy kolejki e-mail po 90 dniach. Panel administratora pokazuje liczby rekordów i ostatnie czyszczenie; administrator może też uruchomić je ręcznie. Zaszyfrowane kopie zdalne są przycinane przez skrypt po 35 dniach, gdy usługa kopii zostanie skonfigurowana.

Zdjęcia wgrane do slajdów strony głównej również są przechowywane w `data/`. Po zapisaniu slajdów aplikacja usuwa lokalne zdjęcia, których nie używa już pokaz i które nie były aktualizowane przez co najmniej 30 dni; aktywne zdjęcia pozostają nienaruszone.

## Wdrożenie — potrzebne środowisko Node.js

Użytkownik wybrał pozostawienie aplikacji Node.js i uruchomienie jej na VPS; domena i poczta mogą pozostać w Home.pl. Wcześniej wskazany pakiet współdzielony Hosting WWW nie jest środowiskiem dla tej aplikacji: specyfikacja wymienia PHP, Perl i Python, nie Node.js, a SSH nie pozwala uruchamiać własnych, trwałych procesów. VPS nie został jeszcze kupiony ani skonfigurowany. Po otrzymaniu adresu serwera będzie można skierować rekordy WWW DNS, zachowując rekordy poczty. Gotowe szablony systemd i Nginx są w katalogu `deploy/`. [Home.pl — Hosting WWW](https://home.pl/hosting/), [Home.pl — VPS Linux i Node.js](https://pomoc.home.pl/baza-wiedzy/czym-jest-vps-linux-i-co-mozna-zrobic-na-serwerze-wirtualnym-z-systemem-linux), [Node.js — wspierane wydania](https://nodejs.org/en/about/previous-releases).

Przed wyborem lub uruchomieniem osobnego serwera produkcyjnego ustal, kto będzie administratorem systemu i kopii zapasowych. Nie kupiono ani nie skonfigurowano nowego serwera.

Na serwerze produkcyjnym Node.js:

1. Użyj wspieranej linii Node.js LTS (zalecana 26) i uruchom aplikację przez usługę systemd za reverse proxy. Przykładowa jednostka ustawia `NODE_ENV=production`, nasłuch wyłącznie na `127.0.0.1`, restart po awarii i zapis danych tylko w katalogu `data/`.
2. Skonfiguruj DNS domeny `rude-gp.pl` i certyfikat TLS. Jeśli reverse proxy nie łączy się z Node przez loopback, ustaw `TRUSTED_PROXY_IPS` wyłącznie na dokładny adres proxy; panel administratora ufa nagłówkowi `X-Forwarded-Proto: https` tylko od zaufanych adresów.
3. Zapewnij trwały, ograniczony do właściciela katalog `data/` i regularne kopie zapasowe. Zamówienia, zgłoszenia i zdjęcia nie mogą zniknąć po restarcie ani podczas aktualizacji aplikacji.
4. Wpisz sekrety Stripe, SMTP oraz przewoźników w bezpiecznej konfiguracji środowiska serwera. Nie kopiuj lokalnego `.env.local` na publiczny katalog witryny.
5. Najpierw skonfiguruj webhook Stripe i pozostałe bramki, a `CHECKOUT_ENABLED=true` ustaw dopiero po pełnym zakupie testowym na domenie HTTPS.

## Katalog Stripe

W Stripe Dashboard dodawaj produkty i ceny. Dla każdego produktu ustaw metadane:

| Klucz | Dozwolone wartości | Etykiety w sklepie |
| --- | --- | --- |
| `department` | `men`, `women`, `kids`, `all` | Męskie, Damskie, Dla dzieci, wszystkie |
| `category` | `pants`, `blouses`, `hoodies`, `sweaters`, `accessories` | Spodnie, Bluzki, Bluzy, Swetry, Akcesoria |

Produkty muszą być aktywne, mieć dozwolone metadane i aktywną cenę jednorazową. Akcesoria ustawiaj z `department=all` i `category=accessories`. Sklep pobiera katalog po stronie serwera i stronicuje wyniki, aby obsłużyć większą liczbę produktów. Nie ma lokalnego panelu dodawania produktów.

Opis wpisz w polu opisu produktu, a zdjęcia dodaj w polu obrazów Stripe — sklep pokaże galerię z maksymalnie ośmioma zdjęciami. Opcjonalne metadane produktu `display_name`, `material`, `fit`, `care`, `size_guide` i `origin` uzupełniają nazwę oraz sekcję szczegółów.

Rozmiary i inne warianty konfiguruj jako osobne aktywne ceny jednorazowe tego samego produktu. Dla ubrań używaj etykiet `XS`, `S`, `M`, `L`, `XL`, `2XL` i `3XL`. W metadanych każdej ceny ustaw `size` (np. `M`) albo `option` (np. `M · czarny`); wybór pojawi się na stronie produktu, w koszyku i w panelu zamówień. Sklep nie tworzy cen ani wariantów samodzielnie — każdy rozmiar, który ma być kupowany, musi mieć aktywną cenę w Stripe. Zostaw jedną aktywną cenę na każdy wariant, walutę wspólną dla produktu i cenę domyślną ustaw na najniższy wariant. Jeśli produkt nie ma wariantów, wystarczy jego cena domyślna.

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
- Checkout jest celowo wyłączony. `CHECKOUT_ENABLED=true` ustaw dopiero po skonfigurowaniu kluczy, webhooka, domeny HTTPS, danych firmy, stawek dostawy i SMTP, potwierdzeniu VAT przez księgowość, procedury celnej dla kierunków poza unijnym obszarem celnym, retencji i dostawców danych oraz po sprawdzeniu zakupów testowych. Klucz Stripe live dodatkowo wymaga publicznej domeny HTTPS (blokuje uruchomienie live na localhost). Koszty i kraje dostawy są w `config/delivery-options.json`; wybrana metoda jest walidowana na serwerze, a do Stripe trafia pojedyncza dynamiczna stawka i jeden dozwolony kraj.
- Płatność odbywa się na hostowanej stronie Stripe. Witryna nie przyjmuje ani nie przechowuje danych kart.
- Baner informuje o pamięci przeglądarki potrzebnej do działania koszyka i dostawy. Szczegóły opisują zewnętrzne hosty zdjęć i mapy InPost; przycisk „Rozumiem” zapamiętuje zamknięcie informacji. Nie ma aktywnych narzędzi analitycznych ani reklamowych ani przełączników zgody dla nieużywanych usług.
- Baner główny domyślnie pobiera fotografie z `images.unsplash.com`. Slajdy administratora i zdjęcia produktów ze Stripe mogą również wskazywać zewnętrzne hosty, a mapa InPost ładuje skrypt i style z domen InPost po wybraniu punktu. Te bezpośrednie żądania przeglądarki trzeba uwzględnić w informacji o odbiorcach/hostach i prywatności; preferowane są zdjęcia wgrane do sklepu, serwowane z tej samej domeny.
- Webhook weryfikuje podpis Stripe, pobiera pozycje i dane dostawy dla sesji Checkout oraz zapisuje zamówienie do prywatnego magazynu. Panel pozwala prowadzić etapy: opłacone — nowe, kompletowanie, spakowane, wysłane, dostarczone albo anulowane. Oznaczenie zamówienia jako anulowanego nie wykonuje zwrotu płatności; zwrot trzeba obsłużyć oddzielnie w Stripe. Panel i e-mail po zmianie statusu informują o tym klienta.
- Formularz zwrotów i reklamacji przyjmuje do pięciu zdjęć JPG, PNG lub WebP (maksymalnie 3 MB każde). Zdjęcia i treść zgłoszeń są widoczne tylko po zalogowaniu do panelu. Każde zgłoszenie dodaje do kolejki e-mail potwierdzenie otrzymania; panel pokazuje, czy wiadomość oczekuje, została wysłana lub wymaga ponowienia.
- Potwierdzenie zakupu, aktualizacje etapu oraz potwierdzenia zwrotów/reklamacji wysyła kolejka SMTP przez szyfrowane TLS na porcie 465. Dla Home.pl wpisz host SMTP podany w panelu klienta, pełny adres skrzynki jako login oraz to samo konto jako nadawcę. Hasło ustaw wyłącznie w zmiennych środowiskowych hostingu. Checkout pozostaje wyłączony do czasu konfiguracji poczty; przejściowe błędy wysyłki po uruchomieniu sprzedaży trafiają do kolejki z ponawianiem.

- W Stripe zarejestruj webhook na `https://TWOJA-DOMENA/api/stripe/webhook` dla zdarzeń `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` i `checkout.session.expired`, a otrzymany sekret podpisu wpisz do konfiguracji środowiska. Panel zapisuje wybraną metodę dostawy i koszt; nie tworzy etykiet. InPost wymaga klucza Geowidget przypisanego do domeny oraz serwerowych danych OAuth z zakresem `api:points:read`; serwer sprawdza identyfikator, kraj, typ i usługę odbioru wybranego punktu przez InPost Global Location API. DPD Pickup korzysta z MyPUDO API: klient wyszukuje punkty po kodzie pocztowym i mieście, a serwer ponownie sprawdza aktywność, kraj i możliwość dostawy do punktu. Obie integracje wymagają danych przewoźników i sprawdzenia na ich kontach.
- Przed publikacją ustaw produkcyjną domenę HTTPS, ograniczony klucz live, webhook i uzupełnij regulamin, prywatność, cookies, dostawę, zwroty oraz dane firmy.

Pełną listę brakujących danych znajdziesz w [checkliście uruchomienia](./outputs/dane-do-uzupelnienia.md).
