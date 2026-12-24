**[English](README.md) · Polski**

# Cold Fox

> Swój ślad zostawiaj na śniegu, nie w sieci.

Cold Fox to szybka przeglądarka na komputer, która zużywa mało pamięci. Używa silnika Gecko z kodu Mozilli, a **wszystko, co widać** (okno, karty, pasek adresu, strona startowa, ustawienia, kreator, instalator) to nasz własny kod w [`coldfox/`](coldfox/). Nic z interfejsu Firefoksa (`browser/`) nie jest używane. Najpierw Windows, potem Linux i macOS.

Cold Fox × Vexocode: projekt hobbystyczny robiony razem z Vexocode. Bez firmy i bez zarobku.

## Zrobione z pomocą AI

Przy budowie Cold Fox korzystamy z pomocy AI. Spora część kodu powstaje z asystentem AI (Claude od Anthropic i ChatGPT od OpenAI), a pomysły, decyzje, wygląd i testy pochodzą od ludzi stojących za projektem.

## Co potrafi dziś

- Pionowe karty po lewej, wygląd lodowego szkła, motywy Ciemny / Jasny / Liquid glass.
- Widok do czytania (F9) dla artykułów: sam tekst, krój i rozmiar czcionki, jasny i ciemny (strona czytnika z samego silnika).
- Opcjonalne usypianie kart, żeby oszczędzać pamięć, domyślnie wyłączone (około 500 MB przy 20 prawdziwych stronach aktywnych, około 180 MB gdy śpią).
- Wbudowana blokada reklam i śledzenia, domyślnie DuckDuckGo, bez telemetrii.
- Własna strona startowa z widżetami, prawdziwa strona Ustawień, kreator przy pierwszym uruchomieniu.
- Import zakładek, historii i logowań z około 40 przeglądarek.
- Rozszerzenia Firefoksa: instalacja z addons.mozilla.org, przyciski na pasku z okienkami, limit pamięci na rozszerzenie.
- Łącze z agentem AI: podłącz agenta, np. Claude (MCP), żeby czytał otwarte strony. Tylko odczyt, lokalnie, domyślnie wyłączone.
- Własny instalator (Rust, `installer/`).

## Pobieranie

Instalator na Windows: [najnowsze wydanie](https://github.com/coldfox-browser/cold-fox/releases/latest). Strona: https://coldfox.pages.dev. Discord Vexocode: https://dsc.gg/vexocode

## Budowanie

1. Postępuj według [`docs/setup-windows.md`](docs/setup-windows.md) (Visual Studio Build Tools, MozillaBuild).
2. Sklonuj `mozilla-central` do `firefox/`.
3. Uruchom `scripts\apply-patches.ps1`, potem zbuduj z `mozconfig\coldfox-app.mozconfig`.

## Licencja

MPL 2.0, zobacz [`LICENSE`](LICENSE). Gecko i jego biblioteki mają własne licencje. „Firefox" i logo Firefoksa to znaki towarowe Mozilli i Cold Fox ich nie używa.
