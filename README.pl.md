<div align="center">
  <p>
    <a href="README.md">🇬🇧 English</a> &nbsp;|&nbsp; <strong>🇵🇱 Polski</strong>
  </p>
  <img src="src-tauri/icons/128x128.png" alt="Auralune Logo" width="128" height="128" />
  <h1>Auralune (Kitsune Player) 🌸🎧</h1>
  <p><strong>Natywny, wysoce konfigurowalny odtwarzacz muzyki dla Linuksa łączący wygodę Powerampa, elastyczność foobar2000, wymienny silnik DSP w czasie rzeczywistym i estetykę anime.</strong></p>

  <p>
    <a href="https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/tag/v2.4.0"><img src="https://img.shields.io/badge/wersja-2.4.0_„Hyperdrive_%26_Recap”-f43f5e.svg?style=for-the-badge" alt="Wersja" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/licencja-GPL--3.0--or--later-a855f7.svg?style=for-the-badge" alt="Licencja" /></a>
    <a href="#"><img src="https://img.shields.io/badge/platforma-Linux_%7C_Wayland_%7C_X11-06b6d4.svg?style=for-the-badge" alt="Platforma" /></a>
    <a href="#"><img src="https://img.shields.io/badge/backend-Rust_%7C_Tauri_2-fb923c.svg?style=for-the-badge" alt="Rust Tauri 2" /></a>
    <a href="#"><img src="https://img.shields.io/badge/audio-PipeWire_%7C_GStreamer-3b82f6.svg?style=for-the-badge" alt="PipeWire GStreamer" /></a>
  </p>

  <p>
    <a href="#quick-install"><b>Szybka instalacja</b></a> ·
    <a href="#features"><b>Funkcje</b></a> ·
    <a href="#installation"><b>Instalacja</b></a> ·
    <a href="#build"><b>Budowanie</b></a> ·
    <a href="#docs"><b>Dokumentacja</b></a> ·
    <a href="#license"><b>Licencja</b></a>
  </p>
</div>

---

## 🌟 O projekcie

**Auralune** (roboczo *Kitsune Player*) to nowoczesny desktopowy odtwarzacz muzyczny dla Linuksa. Został stworzony z myślą o audiofilach, entuzjastach precyzyjnego przetwarzania dźwięku oraz osobach ceniących głęboką personalizację wizualną w stylu anime/glassmorphism.

Aplikacja łączy modularny workspace **Rust** oraz host **Tauri 2** z responsywnym frontendem **React 19 + TypeScript + Tailwind CSS v4 + Vite**, ściśle izolując wątek audio czasu rzeczywistego (**GStreamer / PipeWire**) od interfejsu, bazy **SQLite** i operacji sieciowych. Interfejs jest dostępny w **11 językach** (polski, angielski, niemiecki, fiński, łacina, hiszpański, portugalski brazylijski, francuski, rosyjski, japoński, chiński uproszczony), a pliki audio użytkownika pozostają **ściśle tylko do odczytu** poza jawną edycją tagów lub zmianą nazwy.

---

## 💖 Autorka & Projekty Pokrewne

| Projekt | Opis | Odnośnik |
| :--- | :--- | :--- |
| **🎵 Das Letzte Kemonomimi** | Autorska muzyka twórczyni Auralune (w tym oficjalny utwór startowy *„Skrzydła Białe”*, folk-rock / anime soundtrack). Posłuchaj wydań i wesprzyj twórczość! | [**Odwiedź Bandcamp**](https://dasletztekemonomimi.bandcamp.com/) |
| **🧠 Sorta (AuDHD Focus)** | Aplikacja webowa stworzona z myślą o osobach z **AuDHD & ADHD**. Pomaga rozbijać paraliż zadaniowy na bezstresowe mikrokroki, redukuje chaos myśli i wspiera z empatią bez przytłoczenia. | [**Wypróbuj aplikację Sorta**](https://sortaofficial.lovable.app/) |


---

<a id="quick-install"></a>
## ⚡ Szybka instalacja

| Twój system | Zalecana metoda | Polecenie |
| :--- | :--- | :--- |
| **Dowolna dystrybucja Linuksa** | Instalator jednym poleceniem (bez roota, aktualizuje się sam) | `curl -fsSL https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/main/install.sh \| bash` |
| **Arch / CachyOS / EndeavourOS / Manjaro** | AUR | `yay -S auralune-bin` |
| **Debian / Ubuntu / Mint / Pop!_OS** | Pakiet `.deb` | `sudo apt install ./auralune_*_amd64.deb` |
| **Fedora / openSUSE / Bazzite / Steam Deck** | AppImage lub instalator | `chmod +x Auralune_*_amd64.AppImage && ./Auralune_*_amd64.AppImage` |
| **Gentoo** | Przenośne archiwum ([szczegóły](#gentoo)) | `tar xzf auralune-*-x86_64.tar.gz && ./auralune-*-x86_64/auralune` |
| **Bez FUSE / systemy niezmienne / kontenery** | Przenośne archiwum | `tar xzf auralune-*-x86_64.tar.gz && ./auralune-*-x86_64/auralune` |

Pobieranie: **[najnowsze wydanie](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/latest)** · Wymaga dystrybucji **x86_64 z glibc** (musl nie jest obsługiwany) oraz **PipeWire** lub **PulseAudio**. Pełne instrukcje, odinstalowanie i sumy kontrolne: [Instalacja](#installation).


---

<a id="features"></a>
## ✨ Główne funkcjonalności

<table>
  <tr>
    <td width="33%" valign="top"><b>🎛️ DSP czasu rzeczywistego</b><br/>Niezależne tempo i wysokość dźwięku, Rubber Band / SoundTouch / bit-perfect bypass, korektor 10- i 32-pasmowy, 160+ profili słuchawek AutoEQ, dynamika i harmoniczny Auto-DJ.</td>
    <td width="33%" valign="top"><b>🔊 Pro Audio i Linux</b><br/>Niskolatencyjne wyjście PipeWire, gapless hi-res FLAC, Bluetooth LDAC / aptX HD, MPRIS, zasobnik, IPC dla Waybar / Hyprland, Discord i scrobbling.</td>
    <td width="33%" valign="top"><b>🌸 Estetyka anime</b><br/>Akrylowe motywy glassmorphism, własne tapety, efekty klimatu, 15 wizualizacji FFT, VU-meter, gramofon i magnetofon. 11 języków interfejsu.</td>
  </tr>
  <tr>
    <td valign="top"><b>📚 Biblioteka i tagi</b><br/>Szybka biblioteka SQLite z fasetami w stylu foobar2000, edytor tagów, MusicBrainz / AcoustID, teksty LRC z Romaji, radio internetowe i transkoder.</td>
    <td valign="top"><b>🎼 Analiza muzyczna</b><br/>Wykrywanie akordów, transkrypcja piano-roll z eksportem MIDI, separacja na 4 stemy (HTDemucs v4) i projekty stemów w stylu Moises.</td>
    <td valign="top"><b>⏱️ Narzędzia odtwarzacza</b><br/>Pętla A-B, zakładki, wyłącznik czasowy, mini-odtwarzacz, tryb kinowy, paleta komend (<code>Ctrl+K</code>) i Auralune Recap.</td>
  </tr>
</table>

<details>
<summary><b>🎛️ Zaawansowany procesor DSP czasu rzeczywistego i kształtowanie brzmienia</b></summary>

- **Niezależne sterowanie parametrami**:
  - **Tempo**: zmiana tempa od `0.15x` do `4.00x` bez zmiany wysokości dźwięku.
  - **Pitch**: transpozycja wysokości dźwięku w półtonach (`-12.0 st` do `+12.0 st`) z precyzją co do centa.
  - **Playback Rate**: jednoczesna analogowa zmiana tempa i wysokości oraz **Tap Tempo** z detekcją BPM i synchronizacją DSP na żywo.
- **Wymienne silniki DSP**:
  - **Direct Bit-Perfect Bypass**: bezstratny strumień passthrough przy wyłączonym DSP i EQ.
  - **Rubber Band**: jakość studyjna, zachowanie formantów wokalnych, precyzyjne time-stretching.
  - **SoundTouch**: ultra-niski narzut CPU, błyskawiczna reakcja w czasie rzeczywistym.
- **Płynne przełączanie w locie**: dynamiczna zmiana silnika i presetów bez zatrzymywania muzyki i bez trzasków (presety globalne, per album lub per utwór).
- **Korekcja barwy, AutoEQ i Studio Dynamiki**:
  - **10-pasmowy Korektor Graficzny** (`31 Hz`–`16 kHz`) oraz **32-pasmowy Korektor Parametryczny (PEQ Studio)** z interaktywną krzywą i importem/eksportem **EqualizerAPO / AutoEQ** (`.txt`).
  - **160+ wbudowanych profili słuchawkowych AutoEQ** (Harman Target, Sennheiser, Sony, Moondrop, Beyerdynamic, HiFiMAN i inne).
  - **Studio Dynamiki** (kompresor, saturator lampowy/taśmowy, limiter True-Peak), **Stereo Widener (M/S)**, **Crossfeed (BS2B)**, pogłos **Freeverb** oraz **ReplayGain 2.0** (Track/Album + wbudowany skaner).
- **Miksowanie DJ i Auto-DJ Harmoniczny**: przejścia crossfade dopasowane do bitu, asystent koła **Camelot Wheel** oraz ciągła kolejka **Smart Auto-DJ / Infinity Queue**.

</details>

<details>
<summary><b>🔊 Architektura Pro Audio i integracja z pulpitem Linuksa</b></summary>

- **PipeWire & GStreamer**: bezpośrednie, niskolatencyjne wyjście do PipeWire z buforem adaptacyjnym, fallbackiem ALSA/PulseAudio, interaktywnym **Inspektorem Toru Audio**, **Diagnostyką Systemu Audio** i **przycinaniem ciszy (Silence Trimming)**.
- **Bezstratny FLAC & Hi-Res**: odtwarzanie gapless formatów 24-bit/96kHz+ FLAC, WAV, Opus, Ogg Vorbis, MP3 oraz AAC/M4A.
- **Bluetooth Pro Audio Codecs**: dynamiczny wybór kodeków wysokiej rozdzielczości (`LDAC`, `aptX HD`, `AAC`, `SBC-XQ`).
- **Pulpit, Ricing i Scrobbling**:
  - **MPRIS v2 (D-Bus)** i ikona w **zasobniku systemowym** (KDE Plasma, GNOME, klawisze multimedialne).
  - **Waybar / Hyprland / Sway IPC**: atomowy status JSON (`$XDG_RUNTIME_DIR/auralune/auralune.json`) oraz kanały sterowania FIFO i Unix socket.
  - **Discord Rich Presence**, scrobbling **Last.fm i ListenBrainz**, **dwa tryby regulacji głośności** (Natychmiastowy / Płynny) oraz **kopia zapasowa profilu**.
- **Automatyczne aktualizacje w aplikacji**: zarządzane aktualizacje AppImage z osobnymi kanałami `stable` i `dev`, podglądem zmian oraz weryfikacją sumy SHA-256.

</details>

<details>
<summary><b>🌸 Estetyka Anime, Wizualizacje i Lokalizacja</b></summary>

- **Akrylowy Glassmorphism i Motywy**: półprzezroczysty interfejs z regulacją rozmycia (`blur`) i przyciemnienia, własne tła anime z ochroną kontrastu, efekty **Anime Ambience FX** (sakura, świetliki, deszcz, śnieg), przełącznik stylu ikon (*Classic* / *Lineout Neon*), **skalowanie interfejsu (`100%`–`130%` / Ultra Wide)** oraz import/eksport motywów JSON.
- **Interaktywne wizualizacje**:
  - **4-stylowy Waveform Canvas**: przewijanie przeciąganiem z podglądem czasu na żywo, płynne dwuetapowe przewijanie na wszystkich suwakach oraz znaczniki pętli `[A]`/`[B]` i zakładek.
  - **15 wizualizacji widma FFT** (32 pasma na kanał przy 20 Hz: klasyczny i ognisty analizator, matryca LED, podział stereo, miernik szczytowy, spektrogram, grzbiety, synthwave, iskry i więcej), **analogowy wskaźnik stereo VU-Meter**, interaktywny **gramofon Hi-Fi** oraz **magnetofon szpulowy** z symulatorem szumu płyty i taśmy Lo-Fi.
- **Pełne wsparcie 11 języków**: **Polski (`pl`)**, **English (`en`)**, **Deutsch (`de`)**, **Suomi (`fi`)**, **Latina (`la`)**, **Español (`es`)**, **Português (Brasil) (`pt-BR`)**, **Français (`fr`)**, **Русский (`ru`)**, **日本語 (`ja`)** i **简体中文 (`zh-CN`)**.

</details>

<details>
<summary><b>📚 Biblioteka, Tagi, Teksty, Radio i Eksport</b></summary>

- **Biblioteka SQLite i organizacja**: szybkie skanowanie przyrostowe (`sqlx` WAL), **3-kolumnowy panel fasetowy** (Gatunek → Wykonawca → Album), inteligentne playlisty, wyszukiwarka duplikatów, playlisty M3U/M3U8, arkusze CUE oraz natywny Drag & Drop.
- **Metadane i narzędzia plikowe**: **Edytor Tagów** w stylu foobar2000, wyszukiwanie **MusicBrainz**, fingerprinting akustyczny **Chromaprint / AcoustID**, okładki z **Cover Art Archive** i wzorcowy **Renamer Plików**.
- **Zsynchronizowane teksty LRC**: pobieranie z **LRCLIB**, edytor znaczników czasu, konwersja **japońskiego Romaji** (*Oryginał* / *Romaji* / *Dual*) oraz **pływający tekst na pulpicie**.
- **Radio, Pejzaże i Transkoder**: stacje Web Radio (Anime/J-Pop/Lo-Fi + własne strumienie), **Generator pejzaży dźwiękowych**, asynchroniczny **Transkoder** (Opus, FLAC, WAV z opcją wypalenia DSP i przycięcia A-B), importer URL (`yt-dlp`) oraz **Centrum Pobierania**.

</details>

<details>
<summary><b>🎼 Studio Analizy Muzycznej</b></summary>

- **Progresja Akordów & Siatka Rytmiczna**: chronologiczna detekcja akordów na osi czasu zsynchronizowana z beat gridem; dynamiczna transpozycja przy Pitch Shifcie; eksport do ChordPro, tekstu i JSON; ręczna edycja akordów.
- **Polifoniczna Transkrypcja Nut & Piano-Roll**: odświeżony widok HTML5 Canvas z trybem podążania i swobodnym, przybliżaniem czasu/wysokości nut, siatką taktów, podświetlaniem aktywnych klawiszy, klikalną minimapą i eksportem do Standard MIDI (`.mid`).
- **Separacja Ścieżek & Mikser Stemów**: podział na 4 stemy (`Vocals`, `Drums`, `Bass`, `Other`) silnikiem STFT/HPSS lub modelem głębokiego uczenia (**HTDemucs v4**); próbkowo zgodny mikser GStreamer `audiomixer` podłączony pod główny tor DSP z funkcjami Solo/Mute i trybami Karaoke / Minus-One.
- **Moises-Style Stem Projects Studio**: tworzenie zaawansowanych projektów stemów (wokal główny/chórki, składowe perkusji, gitary akustyczne/elektryczne, fortepian/pady, smyczki/dęte) z zachowaniem składnika resztkowego ($\sum \text{stemy} = \text{oryginał} \pm 10^{-6}$); studyjny mikser z suwakami 0–100% (`75%` domyślnie = `0 dB` unity gain, `+6 dB` headroom boost), natychmiastowe presety, zapisywane miksy w SQLite, zgrywanie do FLAC/WAV oraz eksport do archiwum ZIP.
- **Menedżer Modeli AI (Model Manager)**: lokalny, pozbawiony telemetrii menedżer modeli w Ustawieniach z weryfikacją sum kontrolnych SHA-256 i autodetekcją GPU (NVIDIA CUDA, AMD ROCm/Vulkan).

</details>

<details>
<summary><b>⏱️ Narzędzia Odtwarzacza</b></summary>

- **Pętla A-B**: powtarzanie dowolnego fragmentu utworu z dokładnością do milisekund.
- **Zakładki odtwarzania (Bookmarks)**: zapisywanie nazwanych pozycji w utworze z możliwością skoku 1-kliknięciem.
- **Elastyczny Sleep Timer**: wyłącznik czasowy z szybkimi presetami, suwakiem, ręcznym wpisywaniem minut (`1–720 min`) oraz łagodnym wygaszaniem głośności.
- **Mini-Player (PiP) i Tryb kinowy (`F11`)**: pływające okno Picture-in-Picture oraz widok pełnoekranowy z okładką, waveformem, wskaźnikiem VU-Meter/FFT i plakietką akordu.
- **Paleta Komend (`Ctrl+K`) i Auralune Recap**: błyskawiczna nawigacja z klawiatury oraz tygodniowe, miesięczne i roczne statystyki odsłuchów.

</details>

---

<a id="installation"></a>
## 📦 Instalacja i Uruchomienie

Wszystkie paczki oraz plik `SHA256SUMS` znajdziesz w **[GitHub Releases](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/latest)**. Wersje deweloperskie są w **[GitHub Pre-releases (tag: `dev-build`)](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/tag/dev-build)**. Sprawdzenie pobranego pliku:
```bash
sha256sum -c SHA256SUMS --ignore-missing
```

### 1. Instalator jednym poleceniem (dowolna dystrybucja)
Instaluje lub aktualizuje Auralune w katalogu `~/.local`, bez uprawnień roota:
```bash
curl -fsSL https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/main/install.sh | bash
```
Instalator pobiera najnowszy AppImage, konfiguruje ikonę, wpis menu (`auralune.desktop`) oraz launcher z automatycznym fallbackiem FUSE 2 i wykrywaniem wtyczek GStreamera. To jedyna metoda, przy której aplikacja aktualizuje się sama. Odinstalowanie: `auralune --uninstall` (biblioteka i ustawienia zostają).

<details>
<summary>🧪 <sub>Opcjonalnie: Wersje deweloperskie i testowe (Pre-releases)</sub></summary>

> [!NOTE]
> Wersja deweloperska instaluje się osobno do `~/.local/bin/auralune-dev` z własną ikoną i profilem, obok wersji stabilnej i bez jej nadpisywania. Przeznaczona dla testerów i deweloperów.
> ```bash
> curl -fsSL https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/dev/install.sh | bash -s -- --dev
> ```
> Samodzielne paczki deweloperskie są publikowane po każdym pushu na `dev` w sekcji **[GitHub Pre-releases (tag: `dev-build`)](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/tag/dev-build)**.
</details>

### 2. AppImage (dowolna dystrybucja)
```bash
chmod +x Auralune_*_amd64.AppImage
./Auralune_*_amd64.AppImage
```
Wymaga FUSE 2 (`libfuse.so.2`). Jeśli go brakuje, użyj przenośnego archiwum albo instalatora, który sam przełącza się na tryb bez FUSE.

### 3. Debian / Ubuntu / Linux Mint / Pop!_OS (`.deb`)
```bash
sudo apt install ./auralune_*_amd64.deb
sudo apt remove auralune   # odinstalowanie
```

### 4. Przenośne archiwum (dowolna dystrybucja, bez FUSE i dodatkowych pakietów)
```bash
tar xzf auralune-*-x86_64.tar.gz
./auralune-*-x86_64/auralune
./auralune-*-x86_64/install-desktop-entry.sh             # opcjonalnie: dodaje wpis do menu aplikacji
ln -s "$PWD"/auralune-*-x86_64/auralune ~/.local/bin/    # opcjonalnie: polecenie `auralune` z dowolnego miejsca
```
Samowystarczalne (zawiera WebKitGTK i GStreamera). Aktualizacje ręczne: rozpakuj nowsze archiwum, uruchom jego `auralune` i usuń stary katalog (ponownie uruchom `install-desktop-entry.sh`, jeśli z niego korzystasz; `install-desktop-entry.sh --uninstall` usuwa wpis z menu).

### 5. Arch Linux / EndeavourOS / CachyOS (AUR)
```bash
# Za pomocą dowolnego AUR helpera:
yay -S auralune-bin
# lub
paru -S auralune-bin
```

<a id="gentoo"></a>
### 6. Gentoo
Nie ma ebuilda. Zalecaną metodą jest **przenośne archiwum**, które nie wymaga niczego dodatkowego z Portage. Instalacja systemowa w `/opt`:
```bash
VERSION=X.Y.Z   # pobrana wersja
sudo tar xzf auralune-$VERSION-x86_64.tar.gz -C /opt
sudo ln -sfn /opt/auralune-$VERSION-x86_64 /opt/auralune
sudo ln -sf /opt/auralune/auralune /usr/local/bin/auralune
/opt/auralune/install-desktop-entry.sh   # wpis w menu dla Twojego użytkownika
```
Aktualizacja: rozpakuj nowe archiwum do `/opt`, uruchom ponownie linię `ln -sfn` z nową wersją i usuń stary katalog. Polecenie, wpis w menu i ikona prowadzą przez `/opt/auralune`, więc dalej działają. Uwagi:
- **Tylko profile z glibc.** Pliki binarne są zbudowane pod glibc, więc profile musl ich nie uruchomią.
- **AppImage lub instalator** zamiast archiwum: najpierw zainstaluj FUSE 2 poleceniem `sudo emerge --ask sys-fs/fuse:0`.
- **Wyjście PipeWire**: włącz `USE="gstreamer"` dla `media-video/pipewire`, aby korzystać z bezpośredniego wyjścia PipeWire. W przeciwnym razie Auralune użyje PulseAudio / ALSA.
- **Budowanie ze źródeł**: zobacz [listę zależności dla Gentoo](#build-gentoo) poniżej.

---

<a id="build"></a>
## 🔧 Budowanie ze źródeł (Development)

Wymaga **Node.js 22 LTS** (≥ 22.20, `.nvmrc`, **wyłącznie npm**) oraz **Rust stable** (`rust-toolchain.toml` z `rustfmt` i `clippy`).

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
<summary><b>🧪 Testy i jakość kodu</b></summary>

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
npm run changelog:validate    # Walidacja src/data/changelog.json (en + pl)
npm run skills:check          # Weryfikacja współdzielonych skilli Claude Code i Antigravity
```

</details>

---

<a id="docs"></a>
## 📐 Dokumentacja, Pipeline'y i Architektura

- **Środowisko, kompilacja i testy**: [`DEVELOPMENT.md`](DEVELOPMENT.md)
- **Zasady historii zmian (Changelog)**: [`CHANGELOG.md`](CHANGELOG.md) (wpisy znajdują się w [`src/data/changelog.json`](src/data/changelog.json) oraz w **Ustawieniach → Aktualizacje i zmiany**)
- **Macierz funkcjonalności**: [`docs/FEATURE_MATRIX.md`](docs/FEATURE_MATRIX.md)
- **Indeks dokumentacji deweloperskiej**: [`docs/developer/README.md`](docs/developer/README.md) (`architecture-guide.md`, `rust-architecture.md`, `tauri-commands.md`, `frontend-architecture.md`, `testing.md`)
- **Zautomatyzowane pipeline'y**: [`docs/developer/agent-pipelines.md`](docs/developer/agent-pipelines.md) (codzienna praca) oraz [`docs/developer/release-pipeline.md`](docs/developer/release-pipeline.md) (`npm run release:prepare` + automatyczne wydania po pushu; omówienie w [`docs/RELEASING.pl.md`](docs/RELEASING.pl.md))
- **Główna architektura systemu**: [`docs/architecture.md`](docs/architecture.md)

<details>
<summary><b>Katalog decyzji architektonicznych (ADR 0001–0013)</b></summary>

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

</details>

---

<a id="license"></a>
## 📜 Licencja

Projekt udostępniany na warunkach **GNU General Public License v3.0 or later** ([`LICENSE`](LICENSE)).  
Zgodny z wymogami licencyjnymi włączanych bibliotek DSP (Rubber Band na licencji GPL-2.0-or-later, SoundTouch na LGPL-2.1-or-later).

**Autorka**: Das Letzte Kemonomimi 🌸  
*Stworzone z pasją do muzyki, dźwięku wysokiej rozdzielczości i wolnego oprogramowania.*
