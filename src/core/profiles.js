import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

/**
 * Built-in Vortex Game Profiles.
 * Each profile models how Vortex's game extension detects mod types,
 * runs prioritized installers, and deploys files into {gamePath}.
 *
 * Developers can also supply custom JSON profiles or inspect locally installed
 * Vortex extensions in %APPDATA%\Vortex\plugins.
 */
export const BUILTIN_PROFILES = {
  generic: {
    id: 'generic',
    name: 'Generic / Any Vortex Game',
    shortName: 'Generic',
    description: 'Universal Vortex packaging rules: FOMOD support, clean folder layout, ReShade & root hygiene, and Nexus ToS checks.',
    defaultModPath: '.',
    binariesPath: '.',
    rootFolders: ['bin', 'x64', 'Binaries', 'Data', 'Mods', 'plugins'],
    ignoreConflicts: ['CHANGELOG.md', 'README.txt', 'README.md', 'LICENSE', 'LICENSE.txt'],
    modTypes: [
      { id: 'generic-default', name: 'Default Game Mod', targetPath: '{gamePath}', priority: 50 },
      { id: 'generic-binaries', name: 'Binaries / Engine Injector', targetPath: '{gamePath}', priority: 60 },
    ],
    installers: [
      {
        id: 'generic-fomod',
        name: 'FOMOD Installer',
        priority: 10,
        kind: 'fomod',
        modType: 'generic-default',
      },
      {
        id: 'generic-root',
        name: 'Standard Root / Subfolder Mod',
        priority: 30,
        kind: 'rootFolders',
        folders: ['bin', 'x64', 'Binaries', 'Data', 'Mods', 'plugins'],
        modType: 'generic-default',
      },
    ],
  },

  middleearthshadowofwar: {
    id: 'middleearthshadowofwar',
    name: 'Middle-earth: Shadow of War',
    shortName: 'Shadow of War',
    description: 'Matches ChemBoy1 Shadow of War Vortex Extension (v2.5+): .arch06 load order, x64/plugins DLLs, Packet Loader, MEML, and x64/game root.',
    defaultModPath: 'x64\\plugins',
    binariesPath: 'x64',
    rootFolders: ['game', 'x64'],
    ignoreConflicts: ['CHANGELOG.md', 'readme.txt', 'README.txt', 'ReadMe.txt', 'Readme.txt'],
    modTypes: [
      { id: 'middleearthshadowofwar-arch06mod', name: '.arch06 Mod', targetPath: '{gamePath}\\Mods', priority: 25 },
      { id: 'middleearthshadowofwar-pluginsandpackets', name: 'Plugins / Packets', targetPath: '{gamePath}\\x64\\plugins', priority: 26 },
      { id: 'middleearthshadowofwar-root', name: 'Root Folder', targetPath: '{gamePath}', priority: 27 },
      { id: 'middleearthshadowofwar-binaries', name: 'Binaries (Engine Injector)', targetPath: '{gamePath}\\x64', priority: 28 },
      { id: 'middleearthshadowofwar-packetloader', name: 'Packet Loader', targetPath: '{gamePath}\\x64\\plugins', priority: 79 },
      { id: 'middleearthshadowofwar-dllloader', name: 'DLL Loader', targetPath: '{gamePath}\\x64', priority: 80 },
      { id: 'middleearthshadowofwar-modloader', name: 'Middle-Earth-Mod-Loader', targetPath: '{gamePath}\\x64', priority: 81 },
    ],
    installers: [
      {
        id: 'middleearthshadowofwar-packetloader',
        name: 'Packet Loader Installer',
        priority: 25,
        kind: 'fileExact',
        files: ['ShadowOfWarPacketLoader.dll'],
        modType: 'middleearthshadowofwar-packetloader',
        hasRootDotQuirk: true,
      },
      {
        id: 'middleearthshadowofwar-dllloader',
        name: 'DLL Loader Installer',
        priority: 27,
        kind: 'fileExact',
        files: ['ShadowOfWarDllLoader.dll'],
        modType: 'middleearthshadowofwar-dllloader',
        hasRootDotQuirk: true,
      },
      {
        id: 'middleearthshadowofwar-modloader',
        name: 'Middle-Earth-Mod-Loader Installer',
        priority: 29,
        kind: 'fileAndFolder',
        file: 'bink2w64.dll',
        folder: 'modloader',
        modType: 'middleearthshadowofwar-modloader',
        hasRootDotQuirk: true,
      },
      {
        id: 'middleearthshadowofwar-arch06mod',
        name: '.arch06 Mod Installer',
        priority: 31,
        kind: 'extensions',
        extensions: ['.arch06'],
        flatten: true,
        supportsMultiChoice: true,
        modType: 'middleearthshadowofwar-arch06mod',
      },
      {
        id: 'middleearthshadowofwar-pluginsandpackets',
        name: 'Plugins / Packets Installer',
        priority: 33,
        kind: 'sowPlugins',
        extensions: ['.dll'],
        subfolders: ['PacketLoader'],
        packetSubfolders: ['Internal'],
        modType: 'middleearthshadowofwar-pluginsandpackets',
        hasRootDotQuirk: true,
      },
      {
        id: 'middleearthshadowofwar-root',
        name: 'Root Folder Installer',
        priority: 35,
        kind: 'rootFolders',
        folders: ['game', 'x64'],
        modType: 'middleearthshadowofwar-root',
        hasRootDotQuirk: true,
      },
    ],
    layoutRules: {
      reshadeTargetSubdir: 'x64',
      wrapInTopFolder: true,
      note: 'Loose .ini files (like ReShade presets) hit the fallback installer into x64\\plugins unless wrapped under x64\\.',
    },
  },

  bethesda: {
    id: 'bethesda',
    name: 'Bethesda (Skyrim SE / Fallout 4 / Starfield)',
    shortName: 'Bethesda Data',
    description: 'Standard Creation Engine Data/ layout (.esp/.esm/.esl, meshes, textures, scripts, SKSE/F4SE/SFSE plugins, ENB/ReShade root).',
    defaultModPath: 'Data',
    binariesPath: '.',
    rootFolders: ['Data'],
    ignoreConflicts: ['README.txt', 'README.md', 'CHANGELOG.md'],
    modTypes: [
      { id: 'bethesda-data', name: 'Data Folder Mod', targetPath: '{gamePath}\\Data', priority: 25 },
      { id: 'bethesda-root', name: 'Engine Injector / Root (ENB/SKSE/ReShade)', targetPath: '{gamePath}', priority: 50 },
    ],
    installers: [
      {
        id: 'bethesda-data-folder',
        name: 'Data Folder Installer',
        priority: 25,
        kind: 'stripFolder',
        folder: 'Data',
        modType: 'bethesda-data',
      },
      {
        id: 'bethesda-plugins',
        name: 'Bethesda Plugin / Loose Asset Installer',
        priority: 30,
        kind: 'bethesdaData',
        extensions: ['.esp', '.esm', '.esl', '.bsa', '.ba2'],
        folders: ['meshes', 'textures', 'scripts', 'sound', 'music', 'interface', 'seq', 'skse', 'f4se', 'sfse', 'strings', 'materials', 'vis', 'lodsettings'],
        modType: 'bethesda-data',
      },
      {
        id: 'bethesda-root',
        name: 'Engine / Root Injector',
        priority: 40,
        kind: 'fileExact',
        files: ['d3d11.dll', 'd3dcompiler_46e.dll', 'enblocal.ini', 'enbseries.ini', 'skse64_loader.exe', 'f4se_loader.exe', 'sfse_loader.exe'],
        modType: 'bethesda-root',
      },
    ],
    layoutRules: {
      reshadeTargetSubdir: '',
      wrapInTopFolder: false,
      note: 'Standard Bethesda mods place .esp/.bsa and meshes/textures directly at archive root (or inside a single Data/ folder).',
    },
  },

  cyberpunk2077: {
    id: 'cyberpunk2077',
    name: 'Cyberpunk 2077',
    shortName: 'Cyberpunk 2077',
    description: 'Cyberpunk 2077 Vortex layout: archive/pc/mod (.archive), r6/scripts, r6/tweaks, red4ext/plugins, CET (bin/x64/plugins/cyber_engine_tweaks/mods), mods/ (REDmod).',
    defaultModPath: '.',
    binariesPath: 'bin\\x64',
    rootFolders: ['archive', 'bin', 'engine', 'mods', 'r6', 'red4ext'],
    ignoreConflicts: ['README.txt', 'README.md', 'CHANGELOG.md'],
    modTypes: [
      { id: 'cyberpunk2077-root', name: 'Game Root Mod', targetPath: '{gamePath}', priority: 25 },
      { id: 'cyberpunk2077-archive', name: 'Archive Mod', targetPath: '{gamePath}\\archive\\pc\\mod', priority: 30 },
      { id: 'cyberpunk2077-redmod', name: 'REDmod', targetPath: '{gamePath}\\mods', priority: 35 },
    ],
    installers: [
      {
        id: 'cyberpunk2077-root',
        name: 'Cyberpunk Root Folder Installer',
        priority: 25,
        kind: 'rootFolders',
        folders: ['archive', 'bin', 'engine', 'mods', 'r6', 'red4ext'],
        modType: 'cyberpunk2077-root',
      },
      {
        id: 'cyberpunk2077-archive',
        name: '.archive Mod Installer',
        priority: 30,
        kind: 'extensions',
        extensions: ['.archive'],
        flatten: true,
        modType: 'cyberpunk2077-archive',
      },
    ],
    layoutRules: {
      reshadeTargetSubdir: 'bin/x64',
      wrapInTopFolder: false,
      note: 'Place folders matching game root (archive/pc/mod, r6/scripts, red4ext/plugins, bin/x64).',
    },
  },

  baldursgate3: {
    id: 'baldursgate3',
    name: "Baldur's Gate 3",
    shortName: 'BG3',
    description: "BG3 Vortex layout: .pak mods (Mods/), NativeMods (bin/NativeMods), and loose Data/ overrides.",
    defaultModPath: 'Mods',
    binariesPath: 'bin',
    rootFolders: ['bin', 'Data'],
    ignoreConflicts: ['README.txt', 'README.md', 'info.json'],
    modTypes: [
      { id: 'bg3-pak', name: 'BG3 .pak Mod', targetPath: '{localAppData}\\Larian Studios\\Baldur\'s Gate 3\\Mods', priority: 25 },
      { id: 'bg3-root', name: 'Game Root / Native Mod', targetPath: '{gamePath}', priority: 35 },
    ],
    installers: [
      {
        id: 'bg3-pak',
        name: 'BG3 .pak Installer',
        priority: 25,
        kind: 'extensions',
        extensions: ['.pak'],
        flatten: true,
        modType: 'bg3-pak',
      },
      {
        id: 'bg3-root',
        name: 'BG3 Root / Native Mod Installer',
        priority: 35,
        kind: 'rootFolders',
        folders: ['bin', 'Data'],
        modType: 'bg3-root',
      },
    ],
    layoutRules: {
      reshadeTargetSubdir: 'bin',
      wrapInTopFolder: false,
      note: 'Place .pak files at archive root (optionally alongside info.json) or NativeMods under bin/NativeMods/.',
    },
  },

  unreal: {
    id: 'unreal',
    name: 'Unreal Engine 4 / 5 (Pak + UE4SS)',
    shortName: 'UE4/UE5',
    description: 'Unreal Engine Vortex layout: ~mods (.pak/.ucas/.utoc), LogicMods, and UE4SS Lua/C++ Mods.',
    defaultModPath: 'Content\\Paks\\~mods',
    binariesPath: 'Binaries\\Win64',
    rootFolders: ['Binaries', 'Content', 'Mods', 'LogicMods', '~mods'],
    ignoreConflicts: ['README.txt', 'README.md'],
    modTypes: [
      { id: 'ue-pak', name: 'UE Pak Mod (~mods)', targetPath: '{gamePath}\\<Game>\\Content\\Paks\\~mods', priority: 25 },
      { id: 'ue-ue4ss', name: 'UE4SS Mod', targetPath: '{gamePath}\\<Game>\\Binaries\\Win64\\Mods', priority: 30 },
      { id: 'ue-root', name: 'Engine Root / Binaries', targetPath: '{gamePath}', priority: 40 },
    ],
    installers: [
      {
        id: 'ue-pak',
        name: 'UE Pak / IoStore Installer',
        priority: 25,
        kind: 'extensions',
        extensions: ['.pak', '.ucas', '.utoc'],
        flatten: false,
        modType: 'ue-pak',
      },
      {
        id: 'ue-ue4ss',
        name: 'UE4SS Lua Mod Installer',
        priority: 30,
        kind: 'fileExact',
        files: ['main.lua', 'enabled.txt'],
        modType: 'ue-ue4ss',
      },
      {
        id: 'ue-root',
        name: 'UE Root Folder Installer',
        priority: 40,
        kind: 'rootFolders',
        folders: ['Binaries', 'Content', 'Mods', 'LogicMods', '~mods'],
        modType: 'ue-root',
      },
    ],
    layoutRules: {
      reshadeTargetSubdir: 'Binaries/Win64',
      wrapInTopFolder: false,
      note: 'Keep matching .pak/.ucas/.utoc triplets together with identical base filenames.',
    },
  },

  'unity-bepinex': {
    id: 'unity-bepinex',
    name: 'Unity (BepInEx / MelonLoader)',
    shortName: 'Unity / BepInEx',
    description: 'Unity game modding layout: BepInEx/plugins, BepInEx/patchers, BepInEx/config, or MelonLoader Mods/.',
    defaultModPath: 'BepInEx\\plugins',
    binariesPath: '.',
    rootFolders: ['BepInEx', 'Mods', 'Plugins', 'UserLibs'],
    ignoreConflicts: ['README.txt', 'README.md', 'CHANGELOG.md', 'manifest.json', 'icon.png'],
    modTypes: [
      { id: 'bepinex-root', name: 'BepInEx Root Mod', targetPath: '{gamePath}', priority: 25 },
      { id: 'bepinex-plugin', name: 'BepInEx Plugin', targetPath: '{gamePath}\\BepInEx\\plugins', priority: 30 },
    ],
    installers: [
      {
        id: 'bepinex-root',
        name: 'BepInEx / MelonLoader Root Installer',
        priority: 25,
        kind: 'rootFolders',
        folders: ['BepInEx', 'Mods', 'Plugins', 'UserLibs'],
        modType: 'bepinex-root',
      },
      {
        id: 'bepinex-plugin',
        name: 'Unity Plugin DLL Installer',
        priority: 30,
        kind: 'extensions',
        extensions: ['.dll'],
        flatten: false,
        modType: 'bepinex-plugin',
      },
    ],
    layoutRules: {
      reshadeTargetSubdir: '',
      wrapInTopFolder: false,
      note: 'Structure plugins under BepInEx/plugins/<YourMod>/ so configs and assets stay organized.',
    },
  },
};

export function getProfile(profileId) {
  return BUILTIN_PROFILES[profileId] || null;
}

export function listProfiles() {
  return Object.values(BUILTIN_PROFILES).map((p) => ({
    id: p.id,
    name: p.name,
    shortName: p.shortName,
    description: p.description,
    defaultModPath: p.defaultModPath,
    binariesPath: p.binariesPath,
    rootFolders: p.rootFolders,
    modTypes: p.modTypes,
  }));
}

export async function loadCustomProfile(jsonPath) {
  const raw = await fs.readFile(jsonPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (!parsed.id || !parsed.name) {
    throw new Error('Custom profile JSON must include "id" and "name"');
  }
  return {
    ...BUILTIN_PROFILES.generic,
    ...parsed,
    custom: true,
  };
}

/**
 * Discovers locally installed Vortex extensions (Windows %APPDATA%\Vortex\plugins)
 * and extracts basic metadata (game id, name, modPath, rootFolders, modTypes) by static inspection.
 */
export async function discoverLocalVortexExtensions() {
  const results = [];
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const pluginsDir = path.join(appData, 'Vortex', 'plugins');

  let entries;
  try {
    entries = await fs.readdir(pluginsDir, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const extDir = path.join(pluginsDir, entry.name);
    const infoPath = path.join(extDir, 'info.json');
    const indexPath = path.join(extDir, 'index.js');

    try {
      const [infoRaw, indexRaw] = await Promise.all([
        fs.readFile(infoPath, 'utf8').catch(() => null),
        fs.readFile(indexPath, 'utf8').catch(() => null),
      ]);
      const info = infoRaw ? JSON.parse(infoRaw) : {};
      let gameId = null;
      let modPath = null;
      let binariesPath = null;
      let rootFolders = [];

      if (indexRaw) {
        const gameIdMatch = indexRaw.match(/const\s+GAME_ID\s*=\s*['"]([^'"]+)['"]/);
        const modPathMatch = indexRaw.match(/const\s+MOD_PATH(?:_DEFAULT)?\s*=\s*['"]([^'"]+)['"]/);
        const binMatch = indexRaw.match(/const\s+BINARIES_PATH\s*=\s*['"]([^'"]+)['"]/);
        const rootMatch = indexRaw.match(/const\s+ROOT_FOLDERS\s*=\s*\[([^\]]+)\]/);
        if (gameIdMatch) gameId = gameIdMatch[1];
        if (modPathMatch) modPath = modPathMatch[1];
        if (binMatch) binariesPath = binMatch[1];
        if (rootMatch) {
          rootFolders = rootMatch[1]
            .split(',')
            .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
            .filter(Boolean);
        }
      }

      results.push({
        folderName: entry.name,
        path: extDir,
        name: info.name || entry.name,
        version: info.version || 'unknown',
        author: info.author || 'unknown',
        gameId,
        modPath,
        binariesPath,
        rootFolders,
        hasBuiltinProfile: Boolean(gameId && BUILTIN_PROFILES[gameId]),
      });
    } catch {
      // Skip unreadable plugin directories
    }
  }

  return results;
}
