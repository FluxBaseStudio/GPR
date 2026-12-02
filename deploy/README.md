# Przygotowanie wdrożenia Node.js

Te pliki są szablonami do późniejszego wdrożenia. Nie zawierają prawdziwych haseł ani kluczy. Sklep nie został wdrożony, a checkout powinien pozostać wyłączony do czasu przejścia wszystkich bramek i pełnego zakupu testowego.

## Wymagania środowiska

- Zgodny serwer z Node.js LTS. Na dzień 25 listopada 2026 r. Node.js 20 jest EOL; produkcyjnie wybierz wspierane wydanie LTS, zalecana linia to Node.js 26. Projekt dopuszcza linie 22, 24 i 26.
- Linux z systemd oraz Nginx. Szablon jednostki zakłada, że Node znajduje się pod `/usr/bin/node`; dopasuj `ExecStart`, jeśli instalacja ma inną ścieżkę.
- Domena `rude-gp.pl`, certyfikat HTTPS oraz osobny użytkownik systemowy `rude-store`.
- Trwały, prywatny katalog `/srv/rude-gift-print/current/data/`, zdalny katalog kopii podmontowany pod `/mnt/rude-gift-print-backups/` i `age` zainstalowany na VPS.

## DNS i poczta Home.pl

Skieruj rekord A `rude-gp.pl` na IPv4 serwera. Rekord AAAA dodaj wyłącznie wtedy, gdy serwer ma działające IPv6, firewall i nasłuch Nginx; jeśli VPS nie ma IPv6, usuń z konfiguracji Nginx linie `listen [::]`. Wariant `www.rude-gp.pl` jest przekierowywany na domenę bez `www`.

Przed edycją strefy DNS zachowaj rekordy MX, SPF, DKIM i DMARC skrzynki `kontakt@rude-gp.pl`. Zmień tylko rekordy WWW wymagane do skierowania witryny na nowy serwer; nie przełączaj poczty z Home.pl.

## Pliki i uprawnienia

1. Zainstaluj systemowe aktualizacje, Node.js 26 LTS z oficjalnego źródła Node.js, Nginx i Certbot. Sprawdź `node --version` i `command -v node`; wybierz tylko wspieraną linię LTS.
2. Utwórz użytkownika systemowego `rude-store` bez logowania interaktywnego. Właścicielem kodu i konfiguracji ma być root; grupa `rude-store` otrzymuje wyłącznie prawo odczytu. Usługa otrzymuje zapis tylko do `data/`.
3. Wdróż do `/srv/rude-gift-print/current/` wyłącznie pliki aplikacji: `server.js`, `database.js`, `mail.js`, `email-templates.js`, `package.json`, `config/` i `public/`. Nie wysyłaj `.env`, `.env.local`, katalogu `data/`, danych testowych ani sekretów.
4. Utwórz `/srv/rude-gift-print/current/data/` z właścicielem `rude-store:rude-store` i trybem `0700`.
5. Skopiuj `store.env.example` do `/etc/rude-gift-print/store.env`, wpisz sekrety ręcznie lub przez menedżer sekretów, po czym ustaw właściciela `root:rude-store` i tryb `0640`. Nie używaj lokalnego pliku `.env.local` jako pliku wdrożeniowego.
6. Wpisz do zmiennych środowiskowych `CHECKOUT_ENABLED=false`, `TAX_CONFIGURATION_CONFIRMED=false`, `CUSTOMS_EXPORT_CONFIRMED=false`, `DATA_HANDLING_CONFIRMED=false`, `LEGAL_INFO_APPROVED=false` i `BACKUP_CONFIGURATION_CONFIRMED=false`. Ustaw unikalny login, silne hasło oraz losowy sekret Base32 TOTP administratora (co najmniej 32 znaki). Komentarz w `store.env.example` pokazuje komendę do wygenerowania sekretu prywatnie. Dodaj go do aplikacji uwierzytelniającej jako kod czasowy 6-cyfrowy. Wymagane MFA jest dodatkową bramką checkoutu; nie wysyłaj sekretu ani kodów w czacie. Placeholdery uniemożliwiają logowanie/uruchomienie integracji.
7. Skopiuj `rude-gift-print.service.example` do `/etc/systemd/system/rude-gift-print.service`, sprawdź ścieżki, potem uruchom przez systemd. Backend nasłuchuje wyłącznie na `127.0.0.1:3000`; nie otwieraj portu 3000 w firewallu.

Usługa systemd ma włączone ograniczenia zapisu do systemu plików. Jeśli ścieżka `data/` nie istnieje albo nie ma właściciela `rude-store`, Node nie zapisze zamówień, zgłoszeń, zdjęć, slajdów i kolejki e-mail.

Po zapisaniu slajdów aplikacja usuwa nieużywane, lokalne zdjęcia strony głównej starsze niż 30 dni. Zdjęcia nadal wskazane w aktywnych slajdach są zachowywane i trafiają do kopii katalogu `data/`.

## Zaszyfrowane kopie danych

`backup-rude-gift-print-data.sh` tworzy spójny zrzut online bazy SQLite, dołącza pozostałe pliki z `data/`, kompresuje całość i szyfruje do publicznego klucza `age1...`. Wymaga Node.js 22.16 lub nowszego na wspieranej linii, który udostępnia SQLite online backup. Prywatny klucz odszyfrowujący należy przechowywać poza VPS. Skrypt odmawia pracy, jeśli `/mnt/rude-gift-print-backups` nie jest osobnym, podmontowanym systemem plików; zaszyfrowany plik trafia tam atomowo. Ustawienia są w `backup.env.example`, a szablony jednostki i harmonogramu w `rude-gift-print-backup.service.example` oraz `rude-gift-print-backup.timer.example`.

1. Przygotuj zdalny lub obiektowy backup, podmontuj go pod `/mnt/rude-gift-print-backups` i nadaj użytkownikowi `rude-store` prawo zapisu. Samo utworzenie zwykłego katalogu na dysku VPS nie wystarczy.
2. Wygeneruj parę kluczy `age` poza VPS; kopię prywatnego klucza zachowaj w bezpiecznym miejscu offline. Do `/etc/rude-gift-print/backup.env` wpisz wyłącznie publiczny odbiornik `age1...`, ścieżkę danych i punkt montowania. Ustaw plik jako `root:rude-store` z trybem `0640`.
3. Skopiuj skrypt do `/usr/local/sbin/rude-gift-print-backup-data`, ustaw właściciela `root:root` i tryb `0755`, a szablony jednostki i timera do `/etc/systemd/system/`. Po sprawdzeniu kopii ręcznej włącz `rude-gift-print-backup.timer` przez systemd.
4. Na zaufanym komputerze z prywatną tożsamością sprawdź zawartość kopii, np. `age --decrypt --identity /bezpieczna/sciezka/identity.txt /mnt/rude-gift-print-backups/backup.age | tar --list --gzip --file=-`. Wykonaj próbne odtworzenie do osobnego katalogu i sprawdź bazę SQLite, załączniki i zdjęcia przed ustawieniem `BACKUP_CONFIGURATION_CONFIRMED=true` w `store.env`. Nie ustawiaj potwierdzenia tylko na podstawie utworzonego pliku. [Dokumentacja age](https://filippo.io/age/age.1).

Skrypt automatycznie usuwa zaszyfrowane kopie starsze niż 35 dni po zapisaniu nowej kopii. Systemd uruchamia kopię raz dziennie o 03:00 z losowym opóźnieniem do 20 minut; kopie zawierają bazę SQLite, zgłoszenia, załączniki, zdjęcia i kolejkę e-mail.

## TLS, Nginx i webhook

1. Wgraj `nginx-rude-gp-bootstrap.example` do Nginx i utwórz `/var/www/certbot`.
2. Po propagacji DNS pobierz certyfikat Let's Encrypt dla `rude-gp.pl` i `www.rude-gp.pl` przez Webroot `/var/www/certbot`.
3. Zastąp konfigurację HTTP szablonem `nginx-rude-gp.conf.example`, sprawdź konfigurację Nginx i przeładuj usługę.
4. Upewnij się, że firewall publicznie wpuszcza tylko SSH, 80 i 443; port Node pozostaje dostępny wyłącznie lokalnie. Log dostępu nie zapisuje query stringów, które mogą zawierać identyfikator sesji Stripe.
5. W Stripe utwórz produkcyjny webhook `https://rude-gp.pl/api/stripe/webhook` dla zdarzeń wymienionych w README i umieść sekret `whsec_...` w `/etc/rude-gift-print/store.env`.

Proxy nadpisuje X-Forwarded-For adresem klienta oraz wysyła X-Forwarded-Proto: https. Serwer nasłuchuje na loopback i ufa tym nagłówkom wyłącznie z 127.0.0.1, ::1 lub adresów wpisanych do TRUSTED_PROXY_IPS. Nie wystawiaj portu Node publicznie.

## Po wdrożeniu przed sprzedażą

- Potwierdź DNS, odnowienie certyfikatu i dostępność sklepu przez HTTPS.
- Dodaj aktywne produkty i warianty w Stripe; zweryfikuj wyświetlanie zdjęć, cen i metadanych.
- Skonfiguruj i przetestuj webhook, SMTP Home.pl oraz klucze punktów InPost/DPD. DNS wskazuje MX `serwer2636931.hosting-home.pl`; publiczny TLS i odpowiedź SMTP `220`/`250` działają bez uwierzytelniania. To silny kandydat dla `kontakt@rude-gp.pl`, ale potwierdź host dla skrzynki w panelu Home.pl, skonfiguruj uwierzytelnianie i wyślij próbny e-mail przed ustawieniem gotowości SMTP.
- Potwierdź z księgowością sposób rozliczania VAT w obsługiwanych krajach; zatwierdź dokumenty prawne po uzupełnieniu dostawców, retencji i transferów danych.
- Ponieważ lista kierunków obejmuje obszary poza unijnym obszarem celnym, zweryfikuj wymagany do operacji celnych numer EORI, obsługę zgłoszeń eksportowych u przewoźników i zasady opłat importowych. Dopiero po sprawdzeniu informacji wyświetlanej klientom ustaw `CUSTOMS_EXPORT_CONFIRMED=true`.
- Automatyczne czyszczenie usuwa dane zamówień po sześciu latach od końca roku transakcji, zamknięte zgłoszenia i załączniki po sześciu latach oraz zakończone wpisy kolejki e-mail po 90 dniach. Sprawdź, czy te okresy odpowiadają obowiązkom księgowym i konkretnym roszczeniom spółki; skonfiguruj dostawców, lokalizacje, umowy i transfery danych przed ustawieniem `DATA_HANDLING_CONFIRMED=true`.
- Zamontuj zdalny cel kopii, uruchom i przetestuj szyfrowaną kopię oraz odtworzenie. Retencja kopii ma 35 dni i jest realizowana przez skrypt backupu. Dane zamówień i zdjęcia zgłoszeń są danymi klientów.
- Przejdź pełne zamówienie testowe od produktu po płatność, webhook, stronę podziękowania, widok zamówienia, zmianę etapów i maile; potem sprawdź zwrot/reklamację z załącznikiem, panel i przywracanie backupu.
- Włącz `CHECKOUT_ENABLED=true` dopiero po spełnieniu wszystkich warunków gotowości i ponownie sprawdź checklistę panelu.
