# Vortex Mod Packager (`vmp`)

A lightweight **Desktop GUI + CLI** tool that helps mod authors package, validate, simulate, and FOMOD-enable mods for **Vortex Mod Manager** before uploading to Nexus Mods or GitHub.

- **Nexus Mods Page:** https://www.nexusmods.com/site/mods/2689
- **GitHub Repository:** https://github.com/TheKryptoBandit/Vortex-Mod-Packager
- **Privacy & Security:** Runs 100% locally (`127.0.0.1`) with zero telemetry, zero external runtime dependencies, and no outbound network requests.

## Key Features
- **Auto-Detect & Layout Fixer:** Automatically recognizes mod types and fixes common Vortex packaging mistakes (routes loose ReShade `.ini` presets into the right binaries directory, organizes loose `.archive` / BepInEx `.dll` plugins, preserves empty folders with `.gitkeep`, strips OS/editor junk like `Thumbs.db`/`.DS_Store`/`__MACOSX`, and prevents root-level `path.dirname(".")` bugs).
- **Built-in Vortex Installer Simulator:** Dry-runs Vortex's prioritized installers and previews exact `{gamePath}\...` deployed paths—catching **Fallback Installer traps**, double-nested `Data/Data/` folders, and incomplete Unreal Engine IoStore (`.pak`/`.ucas`/`.utoc`) triplets.
- **Pre-Flight & Nexus Mods ToS Binary Scanner:** Inspects PE version metadata (`CompanyName`, `ProductName`, `LegalCopyright`) and protected runtime filenames (`bink2w64_.dll`, `steam_api64.dll`, `oo2core_*.dll`, etc.) to prevent accidental redistribution of copyrighted game files.
- **Interactive FOMOD Wizard Builder & Validator:** Visual builder for `fomod/info.xml` and `fomod/ModuleConfig.xml` with live XML preview and source-path validation.
- **Reproducible Manifests & Version-Stamped Releases:** Save/load `vortex-package.json`, auto-generate `README.txt` / `CHANGELOG.md`, and build standardized `.zip` releases locally or in CI.

## Built-in Game Profiles
- `generic` — Generic / Any Vortex Game
- `middleearthshadowofwar` — Middle-earth: Shadow of War (matches ChemBoy1 Extension v2.5+)
- `bethesda` — Skyrim SE / Fallout 4 / Starfield (`Data/` + ENB/SKSE)
- `cyberpunk2077` — Cyberpunk 2077 (`archive/pc/mod`, `r6`, `red4ext`, `bin/x64`)
- `baldursgate3` — Baldur's Gate 3 (`.pak` + `bin/NativeMods`)
- `unreal` — Unreal Engine 4/5 (`~mods` + IoStore triplet checks + UE4SS)
- `unity-bepinex` — Unity (`BepInEx/plugins` + MelonLoader)
- Custom JSON profiles via `--profile-file <path.json>`

---

## Running from Source (Zero Runtime Dependencies)

Requires **Node.js 18+** (no `npm install` needed to run from source).

### Desktop GUI
Double-click **`Launch-GUI.bat`**, or run:
```bash
node bin/vmp.js gui
```

### CLI
```bash
# List built-in game profiles & locally installed Vortex extensions
node bin/vmp.js profiles --local

# Create a vortex-package.json manifest in your mod repository
node bin/vmp.js init ./MyMod --game middleearthshadowofwar --name "My Mod" --version 1.0.0

# Inspect an existing .zip or folder as-is
node bin/vmp.js inspect ./MyMod.zip --game middleearthshadowofwar

# Dry-run auto-layout, Vortex simulation & Nexus ToS checks
node bin/vmp.js validate ./MyMod --game bethesda

# Build a validated Vortex-ready release .zip
node bin/vmp.js build ./MyMod --game middleearthshadowofwar --out ./dist
```

### Run Automated Tests
```bash
npm test
```

---

## Building the Standalone Windows `.exe` from Source

Requires **Windows 64-bit**, **Node.js 22+**, and Windows SDK `signtool.exe` (optional, used to remove Node's original Authenticode signature before SEA injection).

```bash
# 1. Install dev-only build tools (esbuild, rcedit, postject)
npm install

# 2. Build dist/VortexModPackager.exe and dist/VortexModPackager-v1.0.0-win64.zip
npm run build:exe
```

`scripts/build-exe.js` bundles the source and GUI static assets (`index.html`, `styles.css`, `app.js`, `logo.png`, `favicon.ico`) via `esbuild`, builds a Node.js Single Executable Application (SEA) blob (`node --experimental-sea-config`), embeds `assets/logo.ico` and PE version metadata via `rcedit`, injects the SEA blob via `postject`, and packages `VortexModPackager.exe` + `README.md` into `dist/VortexModPackager-v1.0.0-win64.zip`.

---

## License
MIT — see [LICENSE](LICENSE).
