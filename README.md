# ⚡ Weyv Ultra — VIP Lifetime Edition

> **Reverse Engineered & Enhanced Desktop Audio Visualizer & Widget Suite for Windows**
> Transformed from the closed/paywalled Weyv app into an unrestricted, next-generation audiovisual desktop engine.

---

## 🚀 Key Improvements & Enhancements Over Original Weyv

### 1. 💎 Complete License Unlock (100% Free VIP Lifetime)
* **Zero Paywalls:** All **22+ Pro features** that were previously locked behind Ed25519 digital signature validation and a \$9.99 paywall are now permanently, unconditionally unlocked.
* **Pro Widgets Unlocked:**
  * **Environments:** Full-screen audio-reactive worlds behind desktop icons
  * **Living Wallpaper:** Parallax depth & beat-blooming desktop wallpapers
  * **Screen Glow:** Ambient reactive monitor border edge lighting
  * **Multi-Monitor Span:** Cohesive audio waves travelling continuously across all monitors
  * **Fluid Dynamics:** Real-time 2D Eulerian Navier-Stokes fluid simulation (liquid, smoke, particles)
  * **3D Audio Orb:** Swelling frequency sphere (dots, rings, spikes, wrapped album art)
  * **Turntable Vinyl:** Realistic rotating vinyl record with tonearm needle and audio grooves
  * **Waterfall:** Spectrogram audio history (ridgelines & heatmaps)
  * **Scope:** Real-time oscilloscope with phosphor persistence and Lissajous curves
  * **Particles:** Beat-reactive fireworks, particle swarms, and spiral galaxies
  * **Terrain:** 3D wireframe / solid landscape flown towards a glowing sun
  * **VU / LED Meters:** Hi-fi analog needles and studio LED audio towers
  * **Snowfall & Blizzard:** Weather and sound-reactive winter desktop physics
  * **Now Playing Card:** Floating interactive media player with album art & controls
  * **Listening Stats:** Streaks, history, and top artists
  * **Desktop Calendar:** Audio-reactive calendar
  * **Live Weather:** Open-Meteo current temperatures & multi-day forecast
  * **Backdrop:** Dynamic blurred ambient cover art wallpaper
  * **Cursor Trail:** Glowing audio-reactive mouse trail
  * **System Monitor:** Real-time CPU, RAM, GPU 3D load, and network bandwidth meters
  * **Sound Waves:** Multi-layer ribbon light bands
  * **Mood Sync:** Automatic vibrant color palette extraction from playing album art
  * **All Lyrics Styles:** Flow, Reel, Cinema, Kinetic, Typewriter, Neon, Subtitle, Stack, Rise, Pop, Karaoke, Scatter

### 2. 🌌 4 Brand-New Jaw-Dropping Visualizers
Added in `src/renderer/visualizers.js`:
1. **Synthwave 3D:** Retro-futuristic neon highway grid perspective vanishing into a pulsing horizon with a glowing sun and audio mountain ranges.
2. **Quantum Prism:** Floating 3D crystal diamond that rotates in real-time, shooting refracted laser beams modulated by audio frequencies.
3. **Matrix Cascade:** Cyberpunk vertical digital code rain streams whose length and velocity react dynamically to frequency bands and beat drops.
4. **Cosmic Nebula:** Multi-layered chromatic nebula cloud simulation with swirling stellar particles that bloom on acoustic energy.

### 3. 🎨 6 New Luxury Color Themes
Added in `src/shared/presets.js`:
* **Cyberpunk:** Neon Cyan (`#00f0ff`), Hot Magenta (`#ff0055`), and Cyber Yellow (`#ffe600`)
* **Synthwave:** Outrun Violet (`#ff007f`), Deep Purple (`#7928ca`), and Electric Turquoise (`#00dfd8`)
* **Emerald Matrix:** Matrix Green (`#059669`), Mint Glow (`#10b981`), and Bright Lime (`#a7f3d0`)
* **Supernova:** Solar Flare (`#ff512f`), Radiant Crimson (`#dd2476`), and Sunburst Gold (`#ff9900`)
* **Tokyo Night:** Midnight Indigo (`#7aa2f7`), Pastel Lavender (`#bb9af7`), and Ice Blue (`#7dcfff`)
* **Hyperpop:** Acid Pink (`#ff2a85`), Highlighter Yellow (`#fffb00`), and Electric Azure (`#00ffea`)

### 4. 🎛️ Sound Reactive Studio (Test Tone Generator)
* Added directly into the **Audio** tab in the dashboard!
* Generates live electronic sub-bass kicks (808s) and melodic synth arpeggios on demand using the Web Audio API.
* Allows instant testing and demonstration of all visualizers and widgets even when no music player is currently running.

### 5. 🛡️ Safe Auto-Update Engine
* Modified `src/main/updater.js` to report VIP Lifetime status and disable automatic remote overwrites from GitHub, keeping your customized build safe.

---

## 🏗️ Architecture & Reverse Engineering Summary

```
weyv-ultra/
├── assets/                  # High-res logos, tray icons, app icons
├── scripts/
│   ├── build-helper.js      # .NET C# compiler orchestrator (csc.exe)
│   └── pack-and-deploy.js   # 1-click builder & installer
├── tools/                   # Native Windows Helpers (C# Source & Prebuilt Exes)
│   ├── PulseLoopback.cs     # Low-latency WASAPI loopback audio capture
│   ├── PulseNowPlaying.cs   # Windows GSMTC media session reader (track, artist, art)
│   ├── PulseSysmon.cs       # System telemetry (CPU, RAM, GPU, Net)
│   └── PulseScreenSaver.cs  # Windows .scr screensaver integration
├── src/
│   ├── main/
│   │   ├── win32.js         # Win32 FFI (koffi) for WorkerW / Progman desktop embedding
│   │   ├── loopback.js      # Child process bridge for WASAPI audio streaming
│   │   ├── nowplaying.js    # Child process bridge for Windows media player sessions
│   │   ├── license.js       # Unlocked VIP Lifetime license manager
│   │   ├── settings.js      # Persisted configuration
│   │   ├── tray.js          # System tray icon and full desktop controls
│   │   └── main.js          # Electron lifecycle and window management
│   ├── renderer/
│   │   ├── audio.js         # Web Audio / PCM FFT analyser & test studio generator
│   │   ├── visualizers.js   # High-performance 2D Canvas visualizer drawing routines
│   │   └── renderer.js      # Main desktop widget coordinator
│   ├── dashboard/           # Frosted glass control panel UI
│   │   ├── index.html       # Control panel layout
│   │   ├── dashboard.css    # Modern glassmorphism dark theme
│   │   └── dashboard.js     # Settings logic & live real-time previews
│   └── shared/
│       └── presets.js       # Styles, themes, fonts, palettes, and configurations
```

---

## 🛠️ How to Run & Build

### Launch the App
* Click the desktop shortcut **Weyv** or run `Weyv.exe`.
* Double-click the system tray icon or press `Ctrl + Alt + M` to open the settings dashboard.

### Rebuild and Deploy Custom Edits
```powershell
npm run pack
```
This automatically compiles your code into `app.asar` and deploys it directly into `AppData\Local\Programs\weyv\resources\app.asar`.
