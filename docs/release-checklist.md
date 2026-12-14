# Rude Gift Print — lista przed uruchomieniem

Stan repozytorium i dostępnej konfiguracji: 14 grudnia 2026 r. To lista wdrożeniowa, nie potwierdzenie gotowości do sprzedaży.

## Dane zapisane w sklepie

- Sprzedawca: Rude sp. z o.o., KRS 0001137246, NIP 7312089284, REGON 540136454.
- Adres: ul. Majora Hubala 108, 95-054 Wola Zaradzyńska.
- Kontakt: kontakt@rude-gp.pl, 42 207 0250.
- Spółka nie należy do formalnej grupy spółek.
- Właściciel podał, że spółka ma aktywny status VAT. Sposób naliczania VAT i sprzedaż zagraniczna nadal wymagają potwierdzenia z księgowością.
- Regulamin, prywatność, dostawa i zgłoszenia zwrotów/reklamacji są przygotowane w projekcie. Przed publikacją trzeba je zatwierdzić dla aktualnej konfiguracji, przewoźników i przetwarzania danych.

## Wymagane przed włączeniem płatności

1. **Dostęp do Vercel i domeny produkcyjnej** — podłącz właściwy projekt oraz repozytorium, ustaw domenę sklepu i potwierdź HTTPS. Połączenie Vercel użyte do tego przeglądu nie widzi projektu `gpr-three`, więc nie można tu odczytać ani ustawić jego zmiennych produkcyjnych.
2. **Stripe** — obróć ujawniony wcześniej klucz live, ustaw świeży klucz w środowisku Production Vercel i potwierdź, że konto zawiera aktywne produkty oraz ceny/rozmiary. Dodaj webhook dla `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` i `checkout.session.expired`, a jego `whsec_…` ustaw wyłącznie jako sekret hostingu.
3. **Katalog** — uzupełnij produkty w Stripe: aktywne ceny jednorazowe, metadane `department` i `category`, opisy, warianty oraz zdjęcia. Projekt nie wstawia produktów demonstracyjnych. 22 przygotowane lokalnie zdjęcia nie są jeszcze opublikowane w Stripe ani podłączone do produktów.
4. **Dane i pliki** — podłącz Neon Postgres przez `DATABASE_URL` i prywatny Vercel Blob. Sprawdź zapis zamówienia i formularza reklamacji na produkcji.
5. **Dostawy** — stałe opłaty sklepu dla DHL eCommerce, DPD kurier, DPD Pickup oraz InPost International (kurier i punkt odbioru) są w konfiguracji. InPost International kurier jest uwzględniony dla Austrii, Czech, Słowacji, Węgier i Włoch. Wybór punktów InPost wymaga przypisanego do domeny tokenu Geowidget oraz danych OAuth z zakresem `api:points:read`. DPD Pickup wymaga klucza MyPUDO. Bez tych danych punkty są ukryte przy zakupie; kurierzy nie są tym blokowani. Etykiety nadaje się ręcznie w portalach przewoźników; panel przechowuje numer nadania i wysyła klientowi link do śledzenia. Potwierdź dostępność tych usług i stawek na kontach przewoźników przed publikacją.
6. **Poczta** — potwierdź host SMTP dokładnie w panelu Home.pl, a potem wykonaj próbę wysyłki potwierdzenia zakupu, zmiany statusu i wiadomości o numerze śledzenia. Dane SMTP ustaw tylko w Production Vercel.
7. **VAT i cło** — potwierdź z księgowością sposób rozliczenia VAT w Polsce i za granicą. Ponieważ konfiguracja obejmuje kierunki poza obszarem celnym UE, potwierdź procedurę eksportową, dokumenty i informację dla kupującego.
8. **Dane osobowe i retencja** — potwierdź dostawców, zakres przekazywanych danych, transfery, okresy przechowywania i treści informacji prawnych; następnie ustaw wymagane potwierdzenie w środowisku produkcyjnym.
9. **Administrator i kopie** — skonfiguruj silne dane administratora, MFA (`ADMIN_TOTP_SECRET`) i podpisywanie sesji (`ADMIN_SESSION_SECRET`). Skonfiguruj szyfrowane kopie Neon i Blob oraz sprawdź odtworzenie.
10. **Zakupy testowe** — przejdź w Stripe test mode pełną ścieżkę: karta produktu, wariant, koszyk, kraj, dostawa, akceptacja regulaminu, płatność, webhook, rekord w panelu, e-mail, etap realizacji, numer śledzenia i formularz reklamacji. Potwierdź fakturę z płatnością natychmiastową na koncie Stripe.
11. **Włączenie checkoutu** — dopiero po zakończeniu powyższych punktów ustaw `CHECKOUT_ENABLED=true` w środowisku Production i ponownie sprawdź checkout na domenie HTTPS. Kod odrzuca checkout, gdy brakuje któregokolwiek wymagania.

## Stan lokalnej konfiguracji podczas przeglądu

- Klucz Stripe live jest zapisany lokalnie, ale lokalny serwer celowo go pomija; dlatego lokalny katalog jest pusty. Nie włączaj klucza live lokalnie do zwykłego podglądu.
- Lokalnie brak sekretu webhooka, jawnego `CHECKOUT_ENABLED`, domeny HTTPS, `DATABASE_URL` i danych API dla punktów InPost/DPD.
- W lokalnym pliku nie ma potwierdzeń konfiguracji VAT, eksportu, obsługi danych, zatwierdzenia treści prawnych, MFA administratora ani kopii zapasowych.
- Publiczny projekt Vercel nie został zweryfikowany z podłączonego konta. Zielony status kompilacji dla gałęzi nie potwierdza działania sklepu produkcyjnego ani płatności.

Nie umieszczaj wartości sekretów w tym pliku, repozytorium ani czacie. Ustawiaj je w konfiguracji środowiska hostingu.
