# Rude Gift Print — stan wdrożenia i kontrola operacyjna

Stan po wdrożeniu produkcyjnym: 16 grudnia 2026 r. To zapis wykonanych kontroli oraz pozostałych prac; nie jest potwierdzeniem zakupu prawdziwą kartą.

## Kontrole produkcji

- Commit `6d874d0f4905aeb8542e2674dddb9a82c7db07cc` został wdrożony na Vercel jako produkcyjny (`dpl_FXvE9VGJmU36c497PpvjFJPnzyU9`, `READY`). Aliasy produkcyjne: `https://rude-gp.pl`, `https://www.rude-gp.pl` i `https://gpr-three.vercel.app`.
- Strona główna, `GET /api/store-info`, `GET /api/products`, `/admin` i `/informacje` odpowiedziały kodem HTTP 200. Produkcyjne API podaje `checkoutReady=true`, 29 kierunków dostawy i wyłącznie metodę DHL eCommerce. Katalog zawiera 23 produkty i 117 aktywnych stawek w PLN; najniższa widoczna cena to 10,00 zł.
- Bezpieczny POST produkcyjny z metodą DHL i błędną pozycją koszyka odpowiedział `400 invalid_price`, po walidacji dostawy i przed połączeniem ze Stripe. Taki sam POST z DPD odpowiedział `400 invalid_delivery_option`. Nie utworzono sesji Checkout, zamówienia ani obciążenia karty.
- `GET /api/admin/session` odpowiedział HTTP 200: konto, MFA i bezpieczne HTTPS są skonfigurowane; sesja pozostała niezalogowana.
- Niepodpisany POST `{}` do `/api/stripe/webhook` odpowiedział `400 invalid_signature`. Endpoint odrzuca żądania bez poprawnego podpisu; podpisanego zdarzenia produkcyjnego nie wysyłano.
- Dwa testy end-to-end repozytorium przeszły lokalnie z atrapami Stripe, przewoźników i SMTP, w tym pełny checkout z natychmiastową płatnością oraz ręczną fakturą. Testy nie obciążały karty ani nie wysyłały zewnętrznych wiadomości.
- DHL eCommerce jest jedyną aktywną metodą dostawy. DPD i InPost — kurierzy i punkty odbioru — są tymczasowo wyłączone. Brak ich kluczy nie blokuje checkoutu. Lista krajów w koszyku zawiera wyłącznie 29 kierunków z aktywną stawką DHL.
- Prośba o fakturę zbiera dane rozliczeniowe w Stripe i wymaga natychmiastowej płatności. Stripe nie tworzy ani nie wysyła faktury; pracownik wystawia ją po opłaceniu zamówienia i wysyła ręcznie.
- Wszystkie 23 zdjęcia to JPEG 1200 × 1500 px, około 0,2–0,7 MB; sprawdzono je na wspólnej planszy. Nie retuszowano plików ani nie potwierdzono ostrości każdego zdjęcia w widoku 100%.
- Nie potwierdzono prawdziwej płatności, wysyłki produkcyjnego e-maila, zapisu zamówienia po podpisanym live webhooku ani odtworzenia produkcyjnej bazy z kopii.

## Ograniczenia katalogu i ryzyka operacyjne

- Jedna bluza — „z piernikiem na lasce cukrowej” — nie pokazuje 3XL: poprzednia stawka 1,00 zł jest blokowana, pozostałe widoczne rozmiary kosztują 89,00 zł. W Stripe trzeba utworzyć poprawną aktywną cenę dla 3XL.
- Każdy z 23 produktów ma po jednym zdjęciu. Rozdzielczość i format są wystarczające do wyświetlenia na stronie, ale nie wykonano retuszu ani pełnej oceny ostrości każdego obrazu w skali 100%. Do wiernej poprawy grafik potrzebne są oryginalne pliki źródłowe.
- Niezależna kopia Neon i Blob oraz próba odtworzenia nie zostały potwierdzone. Nie blokują obecnego checkoutu, ale warto je skonfigurować przed zwiększeniem skali sprzedaży.
- Nie wykonano zewnętrznego testu SMTP; kontrola checkoutu potwierdza wymagane ustawienia, nie gwarantuje dostarczenia wiadomości przez Home.pl.
- Stawki są stałymi opłatami sklepu, a etykiety kurierskie tworzy pracownik w portalach przewoźników. Potwierdź stawki i obsługiwane kraje na kontach firmowych.
- Sposób rozliczania VAT, eksportu i treści prawnych należy okresowo potwierdzać z księgowością oraz osobą odpowiedzialną za ochronę danych. Sklep ma skonfigurowane wymagane potwierdzenia, ale nie zastępuje to przeglądu merytorycznego.

## Dane zapisane w sklepie

- Sprzedawca: Rude sp. z o.o., KRS 0001137246, NIP 7312089284, REGON 540136454.
- Adres: ul. Majora Hubala 108, 95-054 Wola Zaradzyńska.
- Kontakt: kontakt@rude-gp.pl, 42 207 0250.
- Spółka nie należy do formalnej grupy spółek.
- Właściciel podał, że spółka ma aktywny status VAT.
- Regulamin, prywatność, cookies, dostawa i formularze zwrotów/reklamacji są opublikowane w projekcie. Aktualną treść oraz zakresy przetwarzania trzeba weryfikować przy zmianie usług lub dostawców.

## Następne prace

1. Popraw cenę 3XL w Stripe. Do czasu poprawy tylko ten jeden wariant jest ukryty i odrzucony przez checkout.
2. Przejrzyj zdjęcia wszystkich 23 produktów, dodaj brakujące ujęcia i tabele rozmiarów kategorii. Zmiany zdjęć wykonuj wyłącznie na grafikach, do których sklep ma prawa.
3. W odrębnym środowisku Stripe test mode przejdź pełen zakup: produkt, wariant, koszyk, kurier, zgody, płatność, webhook, rekord panelu, e-mail, etap realizacji i stronę podziękowania. Nie używaj do tego produkcyjnej karty live.
4. Wyślij próbne potwierdzenie i zmianę statusu przez SMTP Home.pl; sprawdź wynik oraz ewentualne ponowienia w kolejce panelu.
5. Skonfiguruj niezależne, szyfrowane kopie Neon i Blob oraz przećwicz odtworzenie. Zachowaj instrukcję odtworzenia dla osoby prowadzącej sklep.
6. Potwierdzaj stawki przewoźników, VAT, sprzedaż zagraniczną oraz informacje prawne z odpowiednimi dostawcami i księgowością.

Nie umieszczaj wartości sekretów w tym pliku, repozytorium ani czacie. Sekrety przechowuj wyłącznie w konfiguracji środowiska hostingu.
