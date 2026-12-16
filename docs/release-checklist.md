# Rude Gift Print — stan wdrożenia i kontrola operacyjna

Stan po wdrożeniu produkcyjnym: 16 grudnia 2026 r. To zapis wykonanych kontroli oraz pozostałych prac; nie jest potwierdzeniem zakupu prawdziwą kartą.

## Kontrole produkcji

- Commit `92eb492be85beeaddbfde9fd0f6c9bcd3119a932` został wdrożony na Vercel jako produkcyjny. Wdrożenie ma status `READY` i aliasy `https://rude-gp.pl`, `https://www.rude-gp.pl` oraz `https://gpr-three.vercel.app`.
- Strona główna, `GET /api/store-info` i `GET /api/products` odpowiedziały kodem HTTP 200. Publiczny katalog zawiera 23 aktywne produkty.
- Bezpieczny POST pustym koszykiem do `/api/checkout` odpowiedział `400 policies_not_accepted`. Żądanie przeszło bramki konfiguracji i zatrzymało się na wymaganej zgodzie; nie utworzono sesji Stripe, zamówienia ani obciążenia karty. Nie wykonano prawdziwego zakupu.
- Dwa testy end-to-end w repozytorium przeszły z atrapami Stripe, przewoźników i SMTP. Obejmują m.in. natychmiastową płatność, ręczną fakturę, webhook, zamówienie, formularz zgłoszenia i odtworzenie danych po restarcie procesu.
- Punkty odbioru InPost i DPD Pickup są wyłączone w konfiguracji i nie blokują checkoutu. Kurierzy DHL eCommerce, DPD oraz InPost International pozostają dostępni w krajach wskazanych w koszyku. Sklep obsługuje 33 kierunki europejskie, nie cały świat.
- Prośba o fakturę zbiera dane rozliczeniowe w Stripe i wymaga natychmiastowej płatności. Stripe nie tworzy ani nie wysyła faktury; pracownik wystawia ją po opłaceniu zamówienia i wysyła ręcznie.
- Konfiguracja wymagana przez bramki checkoutu jest obecna. Nie potwierdzono jednak prawdziwej płatności, wysyłki produkcyjnego e-maila, zapisu zamówienia po live webhooku ani odtworzenia produkcyjnej bazy z kopii.

## Ograniczenia katalogu i ryzyka operacyjne

- Jedna bluza — „z piernikiem na lasce cukrowej” — ma cenę wariantu 3XL 1,00 zł, podczas gdy pozostałe rozmiary tej bluzy są po 89,00 zł. Kod produkcyjny blokuje ten konkretny identyfikator ceny i ukrywa wariant. Pozostałe prawidłowe produkty mogą być zamawiane. W Stripe trzeba utworzyć poprawną cenę dla 3XL, a następnie usunąć blokadę tego ID z kodu.
- Każdy z 23 produktów ma po jednym zdjęciu. Nie przeprowadzono kontroli ostrości i jakości wszystkich grafik ani ich aktualizacji. Produkty wymagają dalszej pracy nad galeriami.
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
