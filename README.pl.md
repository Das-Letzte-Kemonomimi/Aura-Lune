<div align="center">
  <img src="docs/media/banner.png" alt="Auralune — Baner Kitsune Music Player" width="880" />

  <h1>Auralune (Kitsune Player) 🌸🎧</h1>
  <p><strong>Natywny, wysoce konfigurowalny odtwarzacz muzyki dla Linuksa łączący wygodę Powerampa, elastyczność foobar2000, wymienny silnik DSP w czasie rzeczywistym, separację stemów i estetykę anime.</strong></p>

  <p>
    <a href="README.md">🇬🇧 English</a> &nbsp;|&nbsp; <strong>🇵🇱 Polski</strong>
  </p>

  <p>
    <a href="https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases">Lista zmian</a>
    ·
    <a href="#installation">Instalacja</a>
    ·
    <a href="#features">Funkcje</a>
    ·
    <a href="#docs">Dokumentacja</a>
    ·
    <a href="README.md">English</a>
  </p>

  <p>
    <a href="https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/tag/v3.2.0"><img src="https://img.shields.io/badge/wersja-3.2.0-f43f5e.svg?style=flat-square" alt="Wersja" /></a>
    <a href="https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Das-Letzte-Kemonomimi/Aura-Lune/ci.yml?branch=main&style=flat-square&label=build" alt="Build" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/licencja-GPL--3.0--or--later-a855f7.svg?style=flat-square" alt="Licencja" /></a>
  </p>

  <h3>Natywny odtwarzacz muzyki dla Linuksa i Windows</h3>

  <p>DSP w czasie rzeczywistym, separacja stemów i konfigurowalny wygląd anime, dla Twojej własnej muzyki.</p>
</div>

<div align="center">
  <table>
    <tr>
      <td colspan="2">
        <img src="docs/media/demo_nowplaying.webp" alt="Widok odtwarzania z wizualizatorem widma, gramofonem i płatkami sakury" width="100%" />
      </td>
    </tr>
    <tr>
      <td width="50%">
        <img src="docs/media/library.webp" alt="Biblioteka muzyczna z filtrami i plakietkami Hi-Res" width="100%" />
      </td>
      <td width="50%">
        <img src="docs/media/dsp_studio.webp" alt="Studio DSP z regulacją tonacji, tempa i silnika" width="100%" />
      </td>
    </tr>
  </table>
  <sub>Na nagraniu: <!-- media-song --><i>Skrzydła Białe (cut ver.)</i> – Das Letzte Kemonomimi<!-- /media-song -->. <a href="#gallery">Więcej zdjęć</a></sub>
  <br /><br />
</div>

Auralune odtwarza Twoje własne pliki muzyczne i łączy wygodę Poweramp z elastycznością foobar2000. Zmieniaj tempo i tonację na żywo, dopasuj brzmienie do słuchawek, rozdziel utwór na stemy albo po prostu patrz, jak kręci się płyta. Pliki audio **nigdy nie są zmieniane**, chyba że samodzielnie edytujesz tagi lub zmienisz nazwę pliku.

<a id="installation"></a>
<a id="quick-install"></a>
## Instalacja

### Windows

Dla 64-bitowego Windows 10 i 11. Pobierz jeden z plików z [najnowszego wydania](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/latest):

- **Instalator**: `Auralune_X.Y.Z_x64-setup.exe`. Instaluje aplikację dla Twojego użytkownika i aktualizuje się sam.
- **Wersja przenośna**: `Auralune_X.Y.Z_x64-portable.zip`. Rozpakuj w dowolnym miejscu i uruchom `auralune-desktop.exe`.

Pliki nie są podpisane cyfrowo, więc Windows może pokazać ostrzeżenie SmartScreen.

### Linux

Potrzebujesz 64-bitowej dystrybucji (x86_64) z **glibc 2.39 lub nowszym**, np. Ubuntu 24.04, Debian 13 lub Fedora 40, oraz PipeWire lub PulseAudio. Dystrybucje oparte na musl nie są obsługiwane.

#### Instalator jednym poleceniem

```sh
curl -fsSL https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/main/install.sh | bash
```

Instaluje najnowsze wydanie w `~/.local` bez uprawnień roota, sprawdza jego sumę SHA-256 i dodaje Auralune do menu aplikacji. Później Auralune aktualizuje się samo w **Ustawienia → Aktualizacje**. Ponowne uruchomienie polecenia też je zaktualizuje.

Instalacja konkretnego wydania:

```sh
curl -fsSL https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/main/install.sh | bash -s -- --version X.Y.Z
```

Odinstalowanie (biblioteka, ustawienia i modele AI zostają):

```sh
auralune --uninstall
```

#### Debian, Ubuntu, Linux Mint

Pobierz plik `.deb` z [najnowszego wydania](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/latest) i zainstaluj go:

```sh
sudo apt install ./Auralune_*_amd64.deb
```

#### AppImage

Pobierz plik z [najnowszego wydania](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/latest), nadaj mu prawo wykonywania i uruchom:

```sh
chmod +x Auralune_*_amd64.AppImage
./Auralune_*_amd64.AppImage
```

Wymaga FUSE (`fusermount` lub `fusermount3`). Jeśli go nie masz, dodaj `--appimage-extract-and-run` albo użyj instalatora jednym poleceniem, który zrobi to za Ciebie.

#### Przenośne archiwum

Nie wymaga FUSE ani dodatkowych pakietów. Pobierz `.tar.gz` z [najnowszego wydania](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/latest):

```sh
tar xzf auralune-*-x86_64.tar.gz
./auralune-*-x86_64/auralune
```

Uruchom `install-desktop-entry.sh` z tego samego katalogu, aby dodać wpis do menu aplikacji, lub z opcją `--uninstall`, aby go usunąć. Aktualizacja: rozpakuj nowsze archiwum i usuń stary katalog.

<a id="flatpak"></a>
#### Flatpak

Auralune nie jest jeszcze na Flathubie, ale możesz [samodzielnie zbudować Flatpaka](packaging/flatpak/README.md) (instrukcja po angielsku) z kopii repozytorium:

```sh
packaging/flatpak/build.sh --install
```

<a id="gentoo"></a>
<details>
<summary><b>Gentoo i instalacja dla całego systemu</b></summary>

Nie ma ebuilda. Rozpakuj przenośne archiwum do `/opt`:

```sh
VERSION=X.Y.Z   # pobrana wersja
sudo tar xzf auralune-$VERSION-x86_64.tar.gz -C /opt
sudo ln -sfn /opt/auralune-$VERSION-x86_64 /opt/auralune
sudo ln -sf /opt/auralune/auralune /usr/local/bin/auralune
/opt/auralune/install-desktop-entry.sh   # wpis w menu dla Twojego użytkownika
```

Aktualizacja: rozpakuj nowe archiwum, powtórz linię `ln -sfn` z nową wersją i usuń stary katalog. Polecenie i wpis w menu dalej działają.

Aby korzystać z bezpośredniego wyjścia PipeWire na Gentoo, włącz `USE="gstreamer"` dla `media-video/pipewire`. W przeciwnym razie Auralune użyje PulseAudio lub ALSA. Do budowania ze źródeł zobacz [pakiety dla Gentoo](#build-gentoo).

</details>

### Po instalacji

**YouTube Music i import z URL** wymagają `yt-dlp`, a YouTube także `deno`. Oba zainstalujesz jednym kliknięciem w **Ustawienia → Narzędzia**.

Aby sprawdzić plik pobrany ręcznie, umieść obok niego `SHA256SUMS` z tego samego wydania i uruchom:

```sh
sha256sum -c SHA256SUMS --ignore-missing
```

<a id="features"></a>
## Funkcje

- **DSP w czasie rzeczywistym**: tempo i tonacja, Rubber Band, SoundTouch lub bit-perfect bypass, korektor 10- i 32-pasmowy, ponad 160 profili słuchawek i harmoniczny Auto-DJ.
- **Wyjście dźwięku**: niskie opóźnienia z PipeWire na Linuksie i WASAPI na Windows, odtwarzanie hi-res bez przerw, Bluetooth LDAC i aptX HD.
- **Biblioteka**: szybkie skanowanie, kolumny w stylu foobar2000, edytor tagów, MusicBrainz i AcoustID, zsynchronizowane teksty z Romaji, radio internetowe i transkoder.
- **Analiza muzyki**: spektrogram i raport głośności, akordy, piano roll z eksportem MIDI oraz separacja stemów z mikserem.
- **Wygląd**: szklane motywy, własne tapety, 23 wizualizatory, gramofon, magnetofon i wskaźniki VU.
- **Narzędzia odtwarzacza**: pętla A-B, zakładki, wyłącznik czasowy, mini-odtwarzacz, tryb kinowy, paleta komend (`Ctrl+K`) i statystyki słuchania.

Pełna lista jest w [macierzy funkcji](docs/FEATURE_MATRIX.md) (po angielsku). Szczegóły według obszaru:

<details>
<summary><b>Zaawansowany procesor DSP czasu rzeczywistego i kształtowanie brzmienia</b></summary>

- **Niezależne sterowanie parametrami**:
  - **Tempo**: zmiana tempa od `0.15x` do `4.00x` bez zmiany wysokości dźwięku.
  - **Pitch**: transpozycja wysokości dźwięku w półtonach (`-12.0 st` do `+12.0 st`) z precyzją co do centa.
  - **Playback Rate**: jednoczesna analogowa zmiana tempa i wysokości oraz **Tap Tempo** z detekcją BPM i synchronizacją DSP na żywo.
- **Wymienne silniki DSP**:
  - **Direct Bit-Perfect Bypass**: bezstratny strumień passthrough przy wyłączonym DSP i EQ.
  - **Rubber Band R2**: szybki phase-vocoder z wyraźnymi transjentami i małym obciążeniem CPU.
  - **Rubber Band R3**: dokładniejszy silnik Rubber Band: najczystszy wokal, bas i pełne miksy kosztem większego obciążenia CPU.
  - **SoundTouch**: ultra-niski narzut CPU, błyskawiczna reakcja w czasie rzeczywistym.
- **Płynne przełączanie w locie**: dynamiczna zmiana silnika i presetów bez zatrzymywania muzyki i bez trzasków (presety globalne, per album lub per utwór).
- **Korekcja barwy, AutoEQ i Studio Dynamiki**:
  - **10-pasmowy Korektor Graficzny** (`31 Hz`–`16 kHz`) oraz **32-pasmowy Korektor Parametryczny (PEQ Studio)** z interaktywną krzywą i importem/eksportem **EqualizerAPO / AutoEQ** (`.txt`).
  - **160+ wbudowanych profili słuchawkowych AutoEQ** (Harman Target, Sennheiser, Sony, Moondrop, Beyerdynamic, HiFiMAN i inne).
  - **Studio Dynamiki** (kompresor, saturator lampowy/taśmowy, limiter/ochrona przed przesterowaniem), **Stereo Widener (M/S)**, **Crossfeed (BS2B)**, pogłos **Freeverb** oraz **ReplayGain 2.0** (Track/Album + wbudowany skaner).
- **Miksowanie DJ i Auto-DJ Harmoniczny**: przejścia crossfade dopasowane do bitu, asystent koła **Camelot Wheel** oraz ciągła kolejka **Smart Auto-DJ / Infinity Queue**.

</details>

<details>
<summary><b>Architektura Pro Audio i integracja z pulpitem Linuksa</b></summary>

- **PipeWire & GStreamer**: bezpośrednie, niskolatencyjne wyjście do PipeWire z buforem adaptacyjnym, fallbackiem ALSA/PulseAudio, interaktywnym **Inspektorem Toru Audio**, **Diagnostyką Systemu Audio** i **przycinaniem ciszy (Silence Trimming)**.
- **Bezstratny FLAC & Hi-Res**: odtwarzanie gapless formatów 24-bit/96kHz+ FLAC, WAV, Opus, Ogg Vorbis, MP3 oraz AAC/M4A.
- **Bluetooth Pro Audio Codecs**: dynamiczny wybór kodeków wysokiej rozdzielczości (`LDAC`, `aptX HD`, `AAC`, `SBC-XQ`).
- **Pulpit, Ricing i Scrobbling**:
  - **MPRIS v2 (D-Bus)** i ikona w **zasobniku systemowym** (KDE Plasma, GNOME, klawisze multimedialne).
  - **Waybar / Hyprland / Sway IPC**: atomowy status JSON (`$XDG_RUNTIME_DIR/auralune/auralune.json`) oraz kanały sterowania FIFO i Unix socket.
  - **Discord Rich Presence**, scrobbling **Last.fm i ListenBrainz**, **dwa tryby regulacji głośności** (Natychmiastowy / Płynny) oraz **kopia zapasowa profilu**.
- **Aktualizacje w aplikacji**: dla instalatora jednym poleceniem i obu wersji dla Windows, z podglądem zmian i weryfikacją sumy SHA-256.

</details>

<details>
<summary><b>Estetyka Anime, Wizualizacje i Lokalizacja</b></summary>

- **Akrylowy Glassmorphism i Motywy**: półprzezroczysty interfejs z regulacją rozmycia (`blur`) i przyciemnienia, własne tła anime z ochroną kontrastu, efekty **Anime Ambience FX** (sakura, świetliki, deszcz, śnieg), przełącznik stylu ikon (*Classic* / *Lineout Neon*), **skalowanie interfejsu (`100%`–`130%` / Ultra Wide)** oraz import/eksport motywów JSON.
- **Interaktywne wizualizacje**:
  - **4-stylowy Waveform Canvas**: przewijanie przeciąganiem z podglądem czasu na żywo, płynne dwuetapowe przewijanie na wszystkich suwakach oraz znaczniki pętli `[A]`/`[B]` i zakładek.
  - **23 wizualizacje widma FFT** (32 pasma na kanał przy 20 Hz: Neon City, Fox Run, Great Wave, Ferrofluid, klasyczny i ognisty analizator, matryca LED, podział stereo, miernik szczytowy, spektrogram, grzbiety, synthwave, iskry, Szkło Aqua, Tunel Warp, Kwasowa Plazma, Nadświetlna i więcej), **analogowy wskaźnik stereo VU-Meter**, interaktywny **gramofon Hi-Fi** oraz **magnetofon szpulowy** z symulatorem szumu płyty i taśmy Lo-Fi.
- **Pełne wsparcie 11 języków**: **Polski (`pl`)**, **English (`en`)**, **Deutsch (`de`)**, **Suomi (`fi`)**, **Latina (`la`)**, **Español (`es`)**, **Português (Brasil) (`pt-BR`)**, **Français (`fr`)**, **Русский (`ru`)**, **日本語 (`ja`)** i **简体中文 (`zh-CN`)**.

</details>

<details>
<summary><b>Biblioteka, Tagi, Teksty, Radio i Eksport</b></summary>

- **Biblioteka SQLite i organizacja**: szybkie skanowanie przyrostowe (`sqlx` WAL), **3-kolumnowy panel fasetowy** (Gatunek → Wykonawca → Album), inteligentne playlisty, wyszukiwarka duplikatów, playlisty M3U/M3U8, arkusze CUE oraz natywny Drag & Drop.
- **Metadane i narzędzia plikowe**: **Edytor Tagów** w stylu foobar2000, wyszukiwanie **MusicBrainz**, fingerprinting akustyczny **Chromaprint / AcoustID**, okładki z **Cover Art Archive** i wzorcowy **Renamer Plików**.
- **Zsynchronizowane teksty LRC**: pobieranie z **LRCLIB**, edytor znaczników czasu, konwersja **japońskiego Romaji** (*Oryginał* / *Romaji* / *Dual*) oraz **pływający tekst na pulpicie**.
- **Radio, Pejzaże i Transkoder**: stacje Web Radio (Anime/J-Pop/Lo-Fi + własne strumienie), **Generator pejzaży dźwiękowych**, asynchroniczny **Transkoder** (Opus, FLAC, WAV z opcją wypalenia DSP i przycięcia A-B), importer URL (`yt-dlp`, instalacja jednym kliknięciem w Ustawienia → Narzędzia) oraz **Centrum Pobierania**.

</details>

<details>
<summary><b>Studio Analizy Muzycznej</b></summary>

- **Progresja Akordów & Siatka Rytmiczna**: chronologiczna detekcja akordów na osi czasu zsynchronizowana z beat gridem; dynamiczna transpozycja przy Pitch Shifcie; eksport do ChordPro, tekstu i JSON; ręczna edycja akordów.
- **Polifoniczna Transkrypcja Nut & Piano-Roll**: odświeżony widok HTML5 Canvas z trybem podążania i swobodnym, przybliżaniem czasu/wysokości nut, siatką taktów, podświetlaniem aktywnych klawiszy, klikalną minimapą i eksportem do Standard MIDI (`.mid`).
- **Separacja Ścieżek & Mikser Stemów**: podział na 4 stemy (`Vocals`, `Drums`, `Bass`, `Other`) wbudowanym algorytmem STFT/HPSS, bez pobierania czegokolwiek (modele separacji z Menedżera Modeli nie są jeszcze używane); próbkowo zgodny mikser GStreamer `audiomixer` podłączony pod główny tor DSP z funkcjami Solo/Mute i trybami Karaoke / Minus-One.
- **Moises-Style Stem Projects Studio**: tworzenie zaawansowanych projektów stemów (wokal główny/chórki, składowe perkusji, gitary akustyczne/elektryczne, fortepian/pady, smyczki/dęte) z zachowaniem składnika resztkowego ($\sum \text{stemy} = \text{oryginał} \pm 10^{-6}$); studyjny mikser z suwakami 0–100% (`75%` domyślnie = `0 dB` unity gain, `+6 dB` headroom boost), natychmiastowe presety, zapisywane miksy w SQLite, zgrywanie do FLAC/WAV oraz eksport do archiwum ZIP.
- **Menedżer Modeli AI (Model Manager)**: lokalny, pozbawiony telemetrii menedżer modeli w Ustawieniach z weryfikacją sum kontrolnych SHA-256 i autodetekcją GPU (NVIDIA CUDA, AMD ROCm/Vulkan).

</details>

<details>
<summary><b>Narzędzia Odtwarzacza</b></summary>

- **Pętla A-B**: powtarzanie dowolnego fragmentu utworu z dokładnością do milisekund.
- **Zakładki odtwarzania (Bookmarks)**: zapisywanie nazwanych pozycji w utworze z możliwością skoku 1-kliknięciem.
- **Elastyczny Sleep Timer**: wyłącznik czasowy z szybkimi presetami, suwakiem, ręcznym wpisywaniem minut (`1–720 min`) oraz łagodnym wygaszaniem głośności.
- **Mini-Player (PiP) i Tryb kinowy (`F11`)**: pływające okno Picture-in-Picture oraz widok pełnoekranowy z okładką, waveformem, wskaźnikiem VU-Meter/FFT i plakietką akordu.
- **Paleta Komend (`Ctrl+K`) i Auralune Recap**: błyskawiczna nawigacja z klawiatury oraz pełnoekranowe podsumowanie Story, tygodniowe, miesięczne i roczne statystyki odsłuchów ze ścieżką dźwiękową i kartą podsumowania do zapisu.

</details>

<a id="gallery"></a>
<details>
<summary><b>Więcej zdjęć</b></summary>

<br />

<table>
  <tr>
    <td align="center" colspan="2">
      <img src="docs/media/demo_visualizers.webp" alt="Magnetofon szpulowy obok zmieniających się wizualizatorów" width="100%" />
      <br /><sub><b>Wizualizatory:</b> <b>Hyperdrive</b>, <b>Aqua Glass</b>, <b>Warp Tunnel</b>, <b>Acid Plasma</b> i <b>Iskry</b> obok magnetofonu, wszystkie w ruchu razem z muzyką.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/player_vinyl.webp" alt="Widok odtwarzania z gramofonem i wizualizatorem Synthwave" width="100%" />
      <br /><sub><b>Gramofon:</b> 33⅓ i 45 obr./min, okładka albumu na etykiecie płyty i opcjonalne brzmienie Lo-Fi, tutaj z wizualizatorem Synthwave.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/player_tape.webp" alt="Widok odtwarzania z magnetofonem i wizualizatorem Hyperdrive" width="100%" />
      <br /><sub><b>Magnetofon szpulowy:</b> obracające się szpule, dwie prędkości i trzy rodzaje taśmy, tutaj z wizualizatorem Hyperdrive.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/peq.webp" alt="Korektor parametryczny z krzywą i listą pasm" width="100%" />
      <br /><sub><b>Korektor parametryczny:</b> przeciągaj pasma na krzywej, kontroluj zapas głośności oraz importuj i eksportuj profile EqualizerAPO i AutoEQ.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/bigscreen_lyrics.webp" alt="Tryb pełnoekranowy z gramofonem i zsynchronizowanym tekstem" width="100%" />
      <br /><sub><b>Tryb pełnoekranowy (<code>F11</code>):</b> odtwarzacz na cały ekran z tekstem zsynchronizowanym z lokalnego pliku <code>.lrc</code>.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/stats_overview.webp" alt="Statystyki słuchania z łącznym czasem, wykresem tygodniowym i rankingami" width="100%" />
      <br /><sub><b>Statystyki słuchania:</b> łączny czas, słuchanie tydzień po tygodniu oraz najczęściej słuchane utwory, artyści, albumy i gatunki.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/stats_library.webp" alt="Statystyki biblioteki z utworami dodanymi w miesiącu i formatami plików" width="100%" />
      <br /><sub><b>Twoja biblioteka:</b> utwory dodane w każdym miesiącu, formaty plików i zapomniane perełki, do których warto wrócić.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <img src="docs/media/stats_listening_rhythm.webp" alt="Mapa słuchania według dni tygodnia i godzin" width="100%" />
      <br /><sub><b>Rytm słuchania:</b> dni i godziny, w których słuchasz najwięcej.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <img src="docs/media/stats_heatmap_year.webp" alt="Kalendarz słuchania z całego roku" width="100%" />
      <br /><sub><b>Słuchanie dzień po dniu:</b> rok z muzyką, z seriami dni i najbardziej aktywnym dniem.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/stats_tempo_keys.webp" alt="Rozkład tempa i koło Camelot z tonacjami" width="100%" />
      <br /><sub><b>Tempo i tonacje:</b> jak szybka jest Twoja muzyka i jakie ma tonacje na kole Camelot.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/stats_genres_eras.webp" alt="Słuchanie według gatunków i dekad" width="100%" />
      <br /><sub><b>Gatunki i epoki:</b> czego słuchasz i kiedy to wydano.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <img src="docs/media/stats_audio_quality.webp" alt="Słuchanie według formatu, próbkowania i użycia DSP" width="100%" />
      <br /><sub><b>Jakość dźwięku:</b> udział Hi-Res, formaty, częstotliwości próbkowania i używane DSP.</sub>
    </td>
  </tr>
</table>

</details>

<a id="build"></a>
## Budowanie ze źródeł

Potrzebujesz **Node.js 24 LTS** (24.15 lub nowszy, wyłącznie npm) oraz **Rust 1.100.1**, który wybiera za Ciebie `rust-toolchain.toml`.

### Wymagania systemowe

**Arch Linux**
```bash
sudo pacman -Syu --needed base-devel pkgconf openssl glib2 gtk3 webkit2gtk-4.1 \
  libappindicator-gtk3 librsvg gstreamer gst-plugins-base gst-plugins-good \
  gst-plugins-bad gst-plugins-ugly gst-libav gst-plugin-pipewire \
  rubberband soundtouch alsa-lib
```

<a id="build-gentoo"></a>
**Gentoo** (ustaw `media-video/pipewire gstreamer` w `/etc/portage/package.use`; zainstaluj Rusta przez [rustup](https://rustup.rs), aby zgadzał się z `rust-toolchain.toml`)
```bash
sudo emerge --ask --noreplace virtual/pkgconfig dev-libs/openssl dev-libs/glib \
  x11-libs/gtk+:3 net-libs/webkit-gtk:4.1 dev-libs/libayatana-appindicator gnome-base/librsvg \
  media-libs/gstreamer media-libs/gst-plugins-base media-libs/gst-plugins-good \
  media-libs/gst-plugins-bad media-libs/gst-plugins-ugly media-plugins/gst-plugins-libav \
  media-plugins/gst-plugins-flac media-plugins/gst-plugins-opus media-plugins/gst-plugins-mpg123 \
  media-video/pipewire media-libs/rubberband media-libs/libsoundtouch media-libs/alsa-lib \
  net-libs/nodejs
```

*(Listy pakietów dla Ubuntu/Debian, Fedora/RHEL, openSUSE Tumbleweed i Gentoo znajdują się w [`DEVELOPMENT.md`](DEVELOPMENT.md#1-system-prerequisites).)*

### Krok po kroku
```bash
# 1. Klonowanie repozytorium:
git clone https://github.com/Das-Letzte-Kemonomimi/Aura-Lune.git
cd Aura-Lune

# 2. Instalacja zależności frontendu:
npm install

# 3. Podlinkowanie współdzielonych skilli AI lokalnie (offline, opcjonalnie):
npm run skills:check || npm run skills:install

# 4. Uruchomienie w trybie deweloperskim (Tauri 2 + Vite HMR):
npm run tauri dev
```

### Budowanie paczek wydaniowych (AppImage, `.deb` i przenośny `.tar.gz`)
```bash
npm run tauri build -- --bundles appimage,deb
# Przenośne archiwum ze zbudowanego AppImage:
bash packaging/portable/build-portable.sh target/release/bundle/appimage/Auralune_*_amd64.AppImage dist <wersja>
```
Wygenerowane paczki znajdują się w katalogach `target/release/bundle/appimage/` oraz `target/release/bundle/deb/`.

<details>
<summary><b>Testy i jakość kodu</b></summary>

Auralune dostarcza pojedynczy **7-etapowy runner zgodny z CI** (`./tests/run_all_tests.sh`) oraz komendy szczegółowe:

```bash
# Pełny zestaw CI-parity (rustfmt -> oxlint + Vitest -> tsc + vite build -> clippy -> cargo test -> smoke test -> bash -n)
./tests/run_all_tests.sh --fix

# Szybki tryb (formatowanie, lint, typy i clippy bez długich testów audio)
./tests/run_all_tests.sh --fast

# Poszczególne sprawdzenia Rust
cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test --workspace -- --test-threads=1

# Frontend, skrypty i kontrakty
npm run lint                  # oxlint
npm run typecheck             # tsc -b
npm test                      # Vitest (frontend + testy scripts/)
npm run build                 # tsc -b && vite build
npm run gen:commands          # Odświeżenie src/api/commands.generated.ts po zmianach IPC
npm run changelog:validate    # Walidacja src/data/changelog/ (en + pl)
npm run skills:check          # Weryfikacja współdzielonych skilli Claude Code i Antigravity
```

</details>

<a id="architecture"></a>
<a id="docs"></a>
## Dokumentacja i architektura

```mermaid
flowchart LR
    UI["React 19 + TypeScript + Tailwind v4<br/>(Widoki, Wizualizacje Canvas, Modale)"] -->|"Typowane IPC Tauri 2"| Host["Natywny Host Tauri 2 (auralune-desktop)<br/>Komendy, Cykl życia, Ticker i Updater"]
    Host --> Engine["audio-engine (GStreamer 0.25)<br/>Bezblokujący Wątek Audio Real-Time"]
    Engine --> DSP["dsp-rubberband / dsp-soundtouch<br/>Tempo, Tonacja, EQ, Dynamika i Stemy"]
    Host --> Storage["storage (SQLite / SQLx WAL)<br/>Biblioteka, Playlisty, Statystyki i Presety"]
    Host --> Meta["metadata & downloads<br/>MusicBrainz, AcoustID, LRCLIB, Modele"]
    Host --> Desktop["desktop-integration<br/>MPRIS v2, Waybar JSON, FIFO/Socket, RPC"]
```

- **Środowisko, kompilacja i testy**: [`DEVELOPMENT.md`](DEVELOPMENT.md)
- **Zasady historii zmian (Changelog)**: [`CHANGELOG.md`](CHANGELOG.md) (wpisy znajdują się w [`src/data/changelog/`](src/data/changelog/) oraz w **Ustawieniach → Aktualizacje i zmiany**)
- **Macierz funkcjonalności**: [`docs/FEATURE_MATRIX.md`](docs/FEATURE_MATRIX.md)
- **Indeks dokumentacji deweloperskiej**: [`docs/developer/README.md`](docs/developer/README.md) (`architecture-guide.md`, `rust-architecture.md`, `tauri-commands.md`, `frontend-architecture.md`, `testing.md`)
- **Zautomatyzowane pipeline'y**: [`docs/developer/agent-pipelines.md`](docs/developer/agent-pipelines.md) (codzienna praca) oraz [`docs/developer/release-pipeline.md`](docs/developer/release-pipeline.md) (`npm run release:prepare` + automatyczne wydania po pushu; omówienie w [`docs/RELEASING.pl.md`](docs/RELEASING.pl.md))
- **Główna architektura systemu**: [`docs/architecture.md`](docs/architecture.md)

<details>
<summary><b>Katalog decyzji architektonicznych (ADR 0001–0036)</b></summary>

- [ADR 0001: Integracja potoku GStreamer i silników DSP](docs/adr/0001-dsp-engine-integration.md)
- [ADR 0002: Kodeki Bluetooth Pro Audio i bezpieczeństwo plików](docs/adr/0002-pro-audio-bluetooth-codecs-and-file-safety.md)
- [ADR 0003: Skaner biblioteki i schemat SQLite](docs/adr/0003-library-scanner-and-sqlite-schema.md)
- [ADR 0004: Adaptery silników Rubber Band i SoundTouch](docs/adr/0004-rubberband-soundtouch-dsp-engines.md)
- [ADR 0005: Integracja systemowa MPRIS przez D-Bus](docs/adr/0005-mpris-dbus-desktop-integration.md)
- [ADR 0006: System motywów anime i bezpieczne tła](docs/adr/0006-anime-theme-engine-and-custom-backgrounds.md)
- [ADR 0007: MusicBrainz oraz Cover Art Archive](docs/adr/0007-musicbrainz-and-cover-art-archive.md)
- [ADR 0008: Kolejka odtwarzania i zarządzanie playlistami](docs/adr/0008-playback-queue-and-playlists.md)
- [ADR 0009: Pakietowanie Arch Linux (PKGBUILD) i AppImage](docs/adr/0009-packaging-arch-pkgbuild-and-appimage.md)
- [ADR 0010: Korektor graficzny i wizualizator FFT](docs/adr/0010-equalizer-and-spectrum-visualizer.md)
- [ADR 0011: Stabilność DSP, odporność na underrun i Unicode](docs/adr/0011-dsp-stability-reverb-unicode-safety-and-recap.md)
- [ADR 0012: Analiza Muzyczna (Akordy, Nuty i Separacja Stemów)](docs/adr/0012-music-analysis-chords-notes-and-stem-separation.md)
- [ADR 0013: Projekty Stemów w stylu Moises i kaskadowa separacja](docs/adr/0013-stem-projects-fine-grained-cascaded-separation.md)
- [ADR 0014: Katalog AutoEQ i dopasowanie do silnika](docs/adr/0014-autoeq-catalog-and-engine-matching.md)
- [ADR 0015: Odtwarzanie sterowane przez backend](docs/adr/0015-backend-playback-ticker.md)
- [ADR 0016: Jeden własny element DSP w GStreamerze](docs/adr/0016-single-custom-gstreamer-dsp-element.md)
- [ADR 0017: Ustawienia wątku audio bez blokad](docs/adr/0017-lock-free-audio-thread-settings.md)
- [ADR 0018: Stronicowanie i wyszukiwanie biblioteki w SQLite](docs/adr/0018-library-queries-in-sqlite.md)
- [ADR 0019: Zasady sieciowe WebView i protokół mediów](docs/adr/0019-webview-network-and-media-protocol.md)
- [ADR 0020: Łączenie utworów: gapless i crossfade](docs/adr/0020-gapless-concat-and-crossfade-audiomixer.md)
- [ADR 0021: Moduły platformowe dla obsługi Windows](docs/adr/0021-platform-modules-for-windows.md)
- [ADR 0022: Wspólny interfejs źródeł muzyki i pobierany yt-dlp](docs/adr/0022-music-provider-interface-and-managed-yt-dlp.md)
- [ADR 0023: Model podobieństwa brzmienia w aplikacji](docs/adr/0023-in-process-sound-similarity-model.md)
- [ADR 0024: Ręcznie pisane migracje SQLite](docs/adr/0024-hand-written-sqlite-migrations.md)
- [ADR 0025: Tonacja i tempo przed kolejką wyjściową, pozostałe efekty za nią](docs/adr/0025-effects-after-output-queue.md)
- [ADR 0026: Szybko zmienny stan poza stanem Reacta](docs/adr/0026-fast-state-outside-react.md)
- [ADR 0027: Własny analizator zamiast elementu spectrum z GStreamera](docs/adr/0027-own-visualizer-analyser.md)
- [ADR 0028: Sprawdzany kontrakt między frontendem a komendami backendu](docs/adr/0028-typed-ipc-contract.md)
- [ADR 0029: Brakujący plik to nie usunięty plik](docs/adr/0029-missing-files-are-kept.md)
- [ADR 0030: Zapis odsłuchów jako zdarzeń w backendzie](docs/adr/0030-play-events-recorded-by-backend.md)
- [ADR 0031: Separacja stemów tylko wbudowanym DSP](docs/adr/0031-stems-use-built-in-dsp.md)
- [ADR 0032: Jeden kanał wydań, publikowany przez wypchnięcie `main`](docs/adr/0032-single-release-channel.md)
- [ADR 0033: Samodzielna aktualizacja tylko zarządzanych instalacji](docs/adr/0033-self-update-only-managed-installs.md)
- [ADR 0034: Archiwum przenośne i Flatpak wśród pakietów dla Linuksa](docs/adr/0034-portable-archive-and-flatpak.md)
- [ADR 0035: Wykonawcy i albumy ustalani na podstawie całej biblioteki](docs/adr/0035-library-wide-artist-grouping.md)
- [ADR 0036: Resetowanie i przywracanie przy następnym uruchomieniu](docs/adr/0036-maintenance-at-next-start.md)

</details>

## Tłumaczenia

Interfejs jest w pełni przetłumaczony na 11 języków: English, Polski, Deutsch, Suomi, Latina, Español, Português (Brasil), Français, Русский, 日本語 i 简体中文.

## Od autorki

- [**Das Letzte Kemonomimi**](https://dasletztekemonomimi.bandcamp.com/): autorska muzyka folk-rockowa i w stylu anime twórczyni Auralune, w tym utwór startowy *Skrzydła Białe*.
- [**Sorta**](https://sortaofficial.lovable.app/): aplikacja webowa dla osób z ADHD i AuDHD, która dzieli przytłaczające zadania na małe, łagodne kroki.

<a id="license"></a>
## Licencja

Auralune to wolne oprogramowanie na licencji [GNU General Public License w wersji 3 lub nowszej](LICENSE).

Korzysta z bibliotek Rubber Band (GPL-2.0-or-later) i SoundTouch (LGPL-2.1-or-later). Zobacz [licencje innych projektów](docs/third-party-licenses.md) (po angielsku).
