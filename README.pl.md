**[English](README.md) · Polski**

# Cold Fox

> Swój ślad zostawiaj na śniegu, nie w sieci.

Cold Fox to szybka przeglądarka na komputer, która zużywa mało pamięci. Używa silnika Gecko z kodu Mozilli, a **wszystko, co widać** (okno, karty, pasek adresu, strona startowa, ustawienia, kreator, instalator) to nasz własny kod w [`coldfox/`](coldfox/). Nic z interfejsu Firefoksa (`browser/`) nie jest używane. Najpierw Windows, potem Linux i macOS.

Cold Fox × Vexocode: projekt hobbystyczny robiony razem z Vexocode. Bez firmy i bez zarobku.

## Zrobione z pomocą AI

Przy budowie Cold Fox korzystamy z pomocy AI. Spora część kodu powstaje z asystentem AI (Claude od Anthropic i ChatGPT od OpenAI), a pomysły, decyzje, wygląd i testy pochodzą od ludzi stojących za projektem.

## Co potrafi dziś

**Karty i okna**
- Pionowe karty po lewej (albo pasek na górze), które można poszerzać, zwężać albo zwinąć do wąskiej listy z jedną literą na kartę, wygląd lodowego szkła, motywy Automatyczny / Ciemny / Jasny / Płynne szkło.
- Przeciąganie kart, przypinanie, wyciszanie karty, która gra, przywracanie zamkniętych. Strona z niezapisanymi zmianami pyta przed zamknięciem.
- Karta, której proces strony padł, zachowuje adres i historię i proponuje ponowne wczytanie, a pozostałe karty działają dalej. Strona zawieszona w skrypcie dostaje pasek z przyciskami zatrzymania i czekania (pojawia się po około dziesięciu sekundach od kliknięcia lub pisania na niej). Nic nie jest nigdzie zgłaszane.
- Szukanie kart (Ctrl+Shift+A): otwarte karty ze wszystkich okien i ostatnio zamknięte na jednej liście. Okna prywatne i zwykłe mają je osobno.
- Okna prywatne (Ctrl+Shift+P): bez historii, a ciasteczka i pamięć podręczna znikają po zamknięciu ostatniego okna prywatnego. Pobrane pliki zostają na dysku.
- Opcjonalne usypianie kart, domyślnie wyłączone. Karta, która gra dźwięk lub wideo, jest przypięta albo ma wpisany przez Ciebie tekst, sama nie zasypia, a obudzona odzyskuje historię wstecz i dalej, powiększenie i miejsce przewinięcia.

**Strony**
- Kłódka przy adresie z kartą certyfikatu. Strona ze złym certyfikatem się nie otwiera i nie ma przycisku, żeby to ominąć.
- O lokalizację, kamerę, mikrofon i powiadomienia przeglądarka najpierw pyta; zapamiętane odpowiedzi są w Ustawieniach.
- Tryb czytania (F9) dla artykułów: sam tekst, krój i rozmiar czcionki, jasny i ciemny (strona czytnika z samego silnika).
- Menu pod prawym przyciskiem, szukanie na stronie, powiększenie, wideo na pełnym ekranie, zapis strony (Ctrl+S), drukowanie z podglądem, na drukarkę lub do pliku PDF (Ctrl+P).
- Zrzuty ekranu (Ctrl+Shift+S lub menu pod prawym przyciskiem): zaznaczony fragment, widoczny obszar albo cała strona, potem zapis do PNG lub kopiowanie. Nic nie jest zapisywane, dopóki nie wybierzesz.
- Obraz w obrazie: prawy przycisk na filmie albo Ctrl+Shift+] (pływający odtwarzacz z silnika).
- Sprawdzanie pisowni w polach tekstowych, podpowiedzi pod prawym przyciskiem. W zestawie jest angielski (USA); słownik Hunspell (dwa pliki, np. `pl.aff` i `pl.dic`) włożony do folderu `dictionaries` (Ustawienia, Ogólne, Pisownia) dodaje język. Bez polskiego słownika polski tekst nie jest podkreślany.
- Panel pobierania; pliki trafiają do folderu Pobrane bez okna dialogowego.

**Twoje rzeczy**
- Zakładki w folderach, kolejność zmieniana przeciąganiem. Pasek adresu podpowiada otwarte karty („Przełącz na kartę”), zakładki i historię, najpierw to, czego używasz często i ostatnio.
- Zapisane hasła oraz listy pod polami formularzy z zapisanymi logowaniami i tym, co było wpisane wcześniej. W Ustawieniach można je wyszukać, pokazać, skopiować, zmienić i usunąć (po potwierdzeniu logowania do Windows) oraz zaimportować lub wyeksportować jako CSV.
- Import zakładek i historii z około 30 przeglądarek. Z tych opartych na Firefoksie kopiują się też ciasteczka logowania. Zapisane hasła nie są kopiowane z innych przeglądarek; wyeksportuj je tam do CSV i zaimportuj ten plik.
- Własna strona startowa z widżetami, prawdziwa strona Ustawień z wyszukiwarką, kreator przy pierwszym uruchomieniu.

**Prywatność i dodatki**
- Wbudowana blokada reklam i śledzenia (EasyList i EasyPrivacy), blokada wyskakujących okien, domyślnie DuckDuckGo, bez telemetrii.
- Izolacja stron (osobny proces na każdą witrynę) i piaskownica treści na poziomie Firefoksa dla Windows.
- Rozszerzenia Firefoksa z addons.mozilla.org, tylko podpisane, z przyciskami na pasku, okienkami, panelami bocznymi i limitem pamięci na rozszerzenie. Aktualizują się raz dziennie; aktualizacja, która chce nowych uprawnień, czeka, aż ją przyjmiesz w Ustawieniach.
- Łącze z agentem AI: podłącz agenta, np. Claude (MCP), żeby czytał otwarte strony. Tylko odczyt, lokalnie, domyślnie wyłączone. Nie widzi okien prywatnych, a stron z polem hasła nie czyta, dopóki na to nie pozwolisz.
- Własny instalator (Rust, `installer/`) w 8 językach.
- Interfejs po angielsku i po polsku, zgodnie z Windows albo wyborem w ustawieniach (opis po angielsku w [`docs/localization.md`](docs/localization.md)).
- W Ustawienia > O programie pojawia się przycisk, gdy wyjdzie nowsza wersja Cold Fox. Instalujesz ją samodzielnie, a sprawdzanie można wyłączyć.

**Czego jeszcze nie ma**
- Automatycznych aktualizacji samej przeglądarki.
- Ostrzeżeń przed phishingiem i złośliwym oprogramowaniem w wersji zbudowanej bez klucza Google Safe Browsing (zobacz [`docs/setup-windows.md`](docs/setup-windows.md)).
- Pełnych narzędzi deweloperskich: F12 otwiera małą konsolę i podgląd elementów.
- Na razie tylko Windows. Panel drukowania, przyciski trybu czytania i kilka innych części rysowanych przez silnik są tylko po angielsku.

## Pamięć

Pomiar z 19 grudnia 2026, 20 prawdziwych stron na Windows 11, starsza wersja: około 500 MB przy najwyżej 3 aktywnych kartach, około 190 MB, gdy spały wszystkie oprócz jednej. Od tamtej pory nie mierzyliśmy ponownie. Usypianie jest teraz domyślnie wyłączone, a każda witryna ma własny proces, więc przy domyślnych ustawieniach zużycie jest większe.

## Pobieranie

Instalator na Windows: [najnowsze wydanie](https://github.com/coldfox-browser/cold-fox/releases/latest). Strona: https://coldfox.pages.dev. Discord Vexocode: https://dsc.gg/vexocode

## Połączenia

Bez telemetrii i bez konta. Spis tego, z czym Cold Fox łączy się sam, jest w [angielskim README](README.md#connections-cold-fox-makes-by-itself).

Mniej więcej raz dziennie Cold Fox pyta `api.github.com` o numer najnowszego wydania (można to wyłączyć w Ustawienia > O programie). GitHub widzi Twój adres IP; ciasteczka nie są wysyłane.

## Budowanie

1. Postępuj według [`docs/setup-windows.md`](docs/setup-windows.md) (Visual Studio Build Tools, MozillaBuild).
2. Sklonuj `mozilla-central` do `firefox/`.
3. Uruchom `scripts\apply-patches.ps1`, potem zbuduj z `mozconfig\coldfox-app.mozconfig`.

Testy własnej logiki aplikacji działają w samym Node, bez budowania: `node coldfox/tests/run.mjs` (opis po angielsku w [`docs/testing.md`](docs/testing.md)).

## Licencja

MPL 2.0, zobacz [`LICENSE`](LICENSE). Gecko i jego biblioteki mają własne licencje. „Firefox" i logo Firefoksa to znaki towarowe Mozilli i Cold Fox ich nie używa.
