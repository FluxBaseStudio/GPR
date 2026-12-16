# Rude Gift Print — lista przed uruchomieniem

Stan repozytorium i dostępnej konfiguracji: 16 grudnia 2026 r. To lista wdrożeniowa, nie potwierdzenie gotowości do sprzedaży.

## Audyt wdrożonej strony — 16 grudnia 2026 r.

- Domena produkcyjna `https://rude-gp.pl` odpowiada przez HTTPS, a `GET /api/store-info` zwraca HTTP 200. Najnowsze wdrożenie Vercel jest w stanie `READY`; w dostępnych logach nie było błędów `error`/`fatal` z ostatnich 30 minut. To nie potwierdza jeszcze pełnej płatności.
- Publiczny katalog zawiera 23 aktywne produkty. Każdy ma obecnie jedno zdjęcie.
- Warianty odzieży mają rozmiary S, M, L, XL, 2XL i 3XL. W jednej bluzie 3XL jest po 1,00 zł, podczas gdy pozostałe rozmiary tej samej bluzy są po 89,00 zł. Kod bieżącej gałęzi ukrywa tę cenę i odrzuca ją na serwerze checkoutu. Zastąp ją poprawną ceną w Stripe przed sprzedażą wariantu 3XL.
- Produkcja zwraca `checkoutReady=false`. Checkout jest jawnie włączony, ale ogólna gotowość pozostaje niezaliczona. Sekret webhooka jest zapisany w środowisku Production Vercel, jednak najnowsze wdrożenie powstało przed jego dodaniem i wymaga ponownego wdrożenia.
- W bieżącej gałęzi punkty odbioru InPost i DPD Pickup są ukrywane, a kurierzy pozostają dostępni. Zmiana wymaga wdrożenia, zanim zacznie obowiązywać na `rude-gp.pl`.
- W bieżącej gałęzi prośba o fakturę nie tworzy ani nie wysyła jej automatycznie. Stripe zbiera dane rozliczeniowe, a panel opisuje fakturę jako ręczną obsługę po płatności. Ta zmiana również wymaga wdrożenia.
- Konfiguracja dostaw obejmuje 33 kierunki europejskie, nie cały świat. Kwoty w pliku sklepu są stałymi opłatami sklepu; etykiety nadaje pracownik ręcznie w portalach przewoźników.
- Publiczna odpowiedź potwierdza `legalInfoReady=true`, ale nie udostępnia pełnych szczegółów bramek. Aktualna produkcja zwraca `checkoutReady=false`. Bieżąca gałąź usuwa samo potwierdzenie kopii z warunków checkoutu; trwała baza, webhook, SMTP, płatności, konfiguracja dostaw i pozostałe potwierdzenia nadal są wymagane. Nie ma potwierdzonego testu odtworzenia. Skrypt w `deploy/README.md` dotyczy VPS/SQLite, a nie obecnego wdrożenia Vercel/Neon.
- Nie wykonano prawdziwego obciążenia karty. Nie przeprowadzono również kompletnego testowego przepływu od Checkout przez webhook do zapisu zamówienia i SMTP.

## Dane zapisane w sklepie

- Sprzedawca: Rude sp. z o.o., KRS 0001137246, NIP 7312089284, REGON 540136454.
- Adres: ul. Majora Hubala 108, 95-054 Wola Zaradzyńska.
- Kontakt: kontakt@rude-gp.pl, 42 207 0250.
- Spółka nie należy do formalnej grupy spółek.
- Właściciel podał, że spółka ma aktywny status VAT. Sposób naliczania VAT i sprzedaż zagraniczna nadal wymagają potwierdzenia z księgowością.
- Regulamin, prywatność, dostawa i zgłoszenia zwrotów/reklamacji są przygotowane w projekcie. Przed publikacją trzeba je zatwierdzić dla aktualnej konfiguracji, przewoźników i przetwarzania danych.

## Wymagane przed włączeniem płatności

1. **Dostęp do Vercel i domeny produkcyjnej** — projekt `gpr`, team `jr-e57d` i domena `rude-gp.pl` są widoczne. Wdróż zmiany z bieżącej gałęzi, a potem sprawdź ponownie gotowość.
2. **Stripe** — obróć wcześniej ujawnione poświadczenia produkcyjne i ustaw nowe wyłącznie w Production Vercel. Potwierdź, że webhook i jego sekret są aktywne w nowym wdrożeniu. Nie publikuj kluczy w repozytorium ani czacie.
3. **Katalog** — potwierdź wszystkie 23 produkty, popraw 3XL za 1,00 zł w `prod_VnVyp35VLTrDPW`, sprawdź wszystkie ceny w każdej wariacji i dodaj brakujące zdjęcia oraz tabele rozmiarów kategorii. Każdy produkt ma teraz jedno zdjęcie.
4. **Dane i pliki** — podłącz Neon Postgres przez `DATABASE_URL` i prywatny Vercel Blob. Sprawdź zapis zamówienia i formularza reklamacji na produkcji.
5. **Dostawy** — aktualnie aktywne kurierzy to DHL eCommerce, DPD kurier i InPost International kurier w wybranych krajach. Zmiana wyłącza InPost pickup i DPD Pickup bez blokowania checkoutu; nie trzeba na teraz dodawać kluczy API punktów. Etykiety kurierskie tworzy pracownik w portalu przewoźnika. Potwierdź stawki i obsługiwane kraje na kontach firmowych przed publikacją.
6. **Poczta** — potwierdź host SMTP dokładnie w panelu Home.pl, a potem wykonaj próbę wysyłki potwierdzenia zakupu, zmiany statusu i wiadomości o numerze śledzenia. Dane SMTP ustaw tylko w Production Vercel.
7. **VAT i cło** — potwierdź z księgowością sposób rozliczenia VAT w Polsce i za granicą. Ponieważ konfiguracja obejmuje kierunki poza obszarem celnym UE, potwierdź procedurę eksportową, dokumenty i informację dla kupującego.
8. **Dane osobowe i retencja** — potwierdź dostawców, zakres przekazywanych danych, transfery, okresy przechowywania i treści informacji prawnych; następnie ustaw wymagane potwierdzenie w środowisku produkcyjnym.
9. **Administrator i kopie** — skonfiguruj silne dane administratora, MFA (`ADMIN_TOTP_SECRET`) i podpisywanie sesji (`ADMIN_SESSION_SECRET`). Niezależne, szyfrowane kopie Neon i Blob oraz test odtworzenia są ważne przed zwiększeniem skali sprzedaży; brak tego testu nie wyłącza Checkout.
10. **Zakupy testowe** — przejdź w Stripe test mode pełną ścieżkę: karta produktu, wariant, koszyk, kraj, aktywny kurier, akceptacja regulaminu, płatność, webhook, rekord w panelu, e-mail, etap realizacji, numer śledzenia i formularz reklamacji. Jeśli klient wybierze fakturę, Checkout pobiera wymagane dane i płatność od razu; pracownik wystawia i wysyła dokument ręcznie. Nie włączaj w tym przepływie automatycznego tworzenia faktury Stripe.
11. **Włączenie checkoutu** — po spełnieniu technicznych i prawnych warunków ustaw `CHECKOUT_ENABLED=true` w środowisku Production i sprawdź checkout na domenie HTTPS. Brak potwierdzonego backupu jest osobnym ryzykiem operacyjnym, a nie warunkiem technicznym rozpoczęcia przyjmowania płatności.

## Stan lokalnej konfiguracji podczas przeglądu

- Klucz Stripe live jest zapisany lokalnie, ale lokalny serwer celowo go pomija; dlatego lokalny katalog jest pusty. Nie włączaj klucza live lokalnie do zwykłego podglądu.
- Lokalnie brak sekretu webhooka, jawnego `CHECKOUT_ENABLED`, domeny HTTPS, `DATABASE_URL` i danych API dla punktów InPost/DPD.
- W lokalnym pliku nie ma potwierdzeń konfiguracji VAT, eksportu, obsługi danych, zatwierdzenia treści prawnych, MFA administratora ani kopii zapasowych.
- Publiczny projekt Vercel nie został zweryfikowany z podłączonego konta. Zielony status kompilacji dla gałęzi nie potwierdza działania sklepu produkcyjnego ani płatności.

Nie umieszczaj wartości sekretów w tym pliku, repozytorium ani czacie. Ustawiaj je w konfiguracji środowiska hostingu.
