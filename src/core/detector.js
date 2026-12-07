import path from 'node:path';

/**
 * Strips a redundant single top-level wrapper folder (e.g., "MyMod-1.0/...")
 * unless that top-level folder itself is a meaningful game root folder (like "x64", "Data", "BepInEx", "fomod").
 */
function stripRedundantWrapper(files, directories, protectedTopNames) {
  const topSegments = new Set();
  for (const f of files) {
    const first = f.relPath.split('/')[0];
    if (first) topSegments.add(first);
  }
  if (topSegments.size !== 1) {
    return { strippedPrefix: '', files, directories };
  }
  const [onlyTop] = topSegments;
  const allInsideFolder = files.every((f) => f.relPath.includes('/'));
  if (!allInsideFolder) {
    return { strippedPrefix: '', files, directories };
  }
  if (protectedTopNames.has(onlyTop.toLowerCase())) {
    return { strippedPrefix: '', files, directories };
  }

  const prefix = onlyTop + '/';
  return {
    strippedPrefix: onlyTop,
    files: files.map((f) => ({ ...f, relPath: f.relPath.slice(prefix.length) })),
    directories: directories
      .filter((d) => d !== onlyTop && d.startsWith(prefix))
      .map((d) => d.slice(prefix.length)),
  };
}

function sanitizeFolderName(name) {
  return (name || 'VortexMod')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '') || 'VortexMod';
}

/**
 * Auto-detects the mod category and builds a clean, Vortex-ready archive file mapping.
 */
export function detectAndPlanLayout(scan, profile, options = {}) {
  const modName = options.modName || scan.rootName || 'MyMod';
  const safeTopFolder = sanitizeFolderName(modName);
  const preserveEmptyDirs = options.preserveEmptyDirs !== false;
  const useFomod = Boolean(options.fomodConfig?.enabled || scan.hasFomod);
  const customSubdir = (options.targetSubdir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

  const protectedTops = new Set([
    'fomod',
    'modloader',
    'plugins',
    'packetloader',
    'meshes',
    'textures',
    'scripts',
    'sound',
    'interface',
    'skse',
    'f4se',
    'sfse',
    ...(profile.rootFolders || []).map((r) => r.toLowerCase()),
  ]);

  const { strippedPrefix, files: normFiles, directories: normDirs } = stripRedundantWrapper(
    scan.files,
    scan.directories,
    protectedTops
  );
  const normEmptyDirs = scan.emptyDirectories
    .map((d) => (strippedPrefix && d.startsWith(strippedPrefix + '/') ? d.slice(strippedPrefix.length + 1) : d))
    .filter((d) => d && d !== strippedPrefix);

  const actions = [];
  if (strippedPrefix) {
    actions.push(`Normalized redundant wrapper folder "${strippedPrefix}/" before layout analysis.`);
  }

  // Classify mod contents
  const exts = new Set(normFiles.map((f) => f.ext));
  const basenames = new Set(normFiles.map((f) => f.name));
  const lowerBasenames = new Set(normFiles.map((f) => f.name.toLowerCase()));
  const topFoldersLower = new Set(normFiles.filter((f) => f.relPath.includes('/')).map((f) => f.relPath.split('/')[0].toLowerCase()));
  const hasReshade = normFiles.some((f) => f.isReshadePreset);
  const onlyReshadeOrDocs = hasReshade && normFiles.every((f) =>
    f.isReshadePreset || ['.txt', '.md', '.png', '.jpg', '.jpeg', '.fx', '.fxh'].includes(f.ext)
  );

  let detectedKind = 'generic-files';
  let detectedLabel = 'Standard Mod Files';
  let innerPrefix = '';
  let wrapTopFolder = false;

  if (useFomod) {
    detectedKind = 'fomod';
    detectedLabel = 'FOMOD Guided Installer Mod';
    wrapTopFolder = false; // Vortex expects fomod/ModuleConfig.xml at archive root
  } else if (customSubdir) {
    detectedKind = 'custom-subdir';
    detectedLabel = `Custom Target Subfolder (${customSubdir}/)`;
    innerPrefix = customSubdir;
    wrapTopFolder = Boolean(profile.layoutRules?.wrapInTopFolder);
  } else if (profile.id === 'middleearthshadowofwar') {
    const hasModLoader = basenames.has('bink2w64.dll') && (topFoldersLower.has('modloader') || normDirs.some((d) => path.posix.basename(d) === 'modloader'));
    const hasPacketLoader = basenames.has('ShadowOfWarPacketLoader.dll');
    const hasDllLoader = basenames.has('ShadowOfWarDllLoader.dll');
    const hasArch06 = exts.has('.arch06');
    const hasDll = exts.has('.dll');
    const hasPacketFolder = normDirs.some((d) => path.posix.basename(d) === 'PacketLoader' || path.posix.basename(d) === 'Internal');
    const hasRootFolder = topFoldersLower.has('x64') || topFoldersLower.has('game');

    if (hasModLoader) {
      detectedKind = 'sow-modloader';
      detectedLabel = 'Shadow of War — Middle-Earth-Mod-Loader';
      wrapTopFolder = true;
      actions.push(`Wrapped in "${safeTopFolder}/" so installModLoader avoids root-level path.dirname(".") issues.`);
    } else if (hasPacketLoader) {
      detectedKind = 'sow-packetloader';
      detectedLabel = 'Shadow of War — Packet Loader';
      wrapTopFolder = true;
    } else if (hasDllLoader) {
      detectedKind = 'sow-dllloader';
      detectedLabel = 'Shadow of War — DLL Loader';
      wrapTopFolder = true;
    } else if (hasArch06) {
      detectedKind = 'sow-arch06';
      detectedLabel = 'Shadow of War — .arch06 Archive Mod (Auto Load Order)';
      wrapTopFolder = false;
    } else if (onlyReshadeOrDocs && !hasRootFolder) {
      detectedKind = 'sow-reshade';
      detectedLabel = 'Shadow of War — ReShade Preset (Auto-wrapped in x64/)';
      innerPrefix = 'x64';
      wrapTopFolder = true;
      actions.push(`Detected ReShade preset (.ini) — placed inside "${safeTopFolder}/x64/" so Vortex uses the Root Folder installer instead of falling back to x64/plugins/.`);
    } else if (hasDll || hasPacketFolder) {
      detectedKind = 'sow-plugin';
      detectedLabel = 'Shadow of War — Plugin / Packet Mod (x64/plugins)';
      wrapTopFolder = true;
      actions.push(`Wrapped in "${safeTopFolder}/" so Vortex's Plugins/Packets installer cleanly resolves rootPath.`);
    } else if (hasRootFolder) {
      detectedKind = 'sow-root';
      detectedLabel = 'Shadow of War — Root Folder Mod (x64/ or game/)';
      wrapTopFolder = true;
    } else {
      detectedKind = 'sow-unknown';
      detectedLabel = 'Shadow of War — Unclassified (may trigger fallback)';
      wrapTopFolder = true;
    }
  } else if (profile.id === 'bethesda') {
    const bethesdaExts = ['.esp', '.esm', '.esl', '.bsa', '.ba2'];
    const bethesdaFolders = ['meshes', 'textures', 'scripts', 'sound', 'music', 'interface', 'skse', 'f4se', 'sfse', 'strings', 'materials'];
    const hasDataFolder = topFoldersLower.has('data');
    const hasBethesdaContent = bethesdaExts.some((e) => exts.has(e)) || bethesdaFolders.some((d) => topFoldersLower.has(d));

    if (onlyReshadeOrDocs) {
      detectedKind = 'bethesda-reshade';
      detectedLabel = 'Bethesda — ReShade / Root Preset';
    } else if (hasDataFolder) {
      detectedKind = 'bethesda-data-wrapped';
      detectedLabel = 'Bethesda — Data/ Mod';
    } else if (hasBethesdaContent) {
      detectedKind = 'bethesda-data';
      detectedLabel = 'Bethesda — Standard Data Root Mod';
    } else if (lowerBasenames.has('enblocal.ini') || lowerBasenames.has('d3d11.dll')) {
      detectedKind = 'bethesda-engine';
      detectedLabel = 'Bethesda — ENB / Engine Injector';
    }
  } else if (profile.id === 'cyberpunk2077') {
    const cpRoots = ['archive', 'bin', 'engine', 'mods', 'r6', 'red4ext'];
    if (cpRoots.some((r) => topFoldersLower.has(r))) {
      detectedKind = 'cp2077-root';
      detectedLabel = 'Cyberpunk 2077 — Root Layout Mod';
    } else if (exts.has('.archive')) {
      detectedKind = 'cp2077-archive';
      detectedLabel = 'Cyberpunk 2077 — .archive Mod (auto-placed in archive/pc/mod/)';
      innerPrefix = 'archive/pc/mod';
      actions.push('Placed loose .archive files into "archive/pc/mod/" for clean Cyberpunk 2077 root deployment.');
    } else if (onlyReshadeOrDocs) {
      detectedKind = 'cp2077-reshade';
      detectedLabel = 'Cyberpunk 2077 — ReShade Preset (bin/x64/)';
      innerPrefix = 'bin/x64';
      actions.push('Placed ReShade preset into "bin/x64/" next to Cyberpunk2077.exe.');
    }
  } else if (profile.id === 'baldursgate3') {
    if (exts.has('.pak')) {
      detectedKind = 'bg3-pak';
      detectedLabel = "Baldur's Gate 3 — .pak Mod";
    } else if (topFoldersLower.has('bin') || topFoldersLower.has('data')) {
      detectedKind = 'bg3-root';
      detectedLabel = "Baldur's Gate 3 — Native / Data Override Mod";
    } else if (onlyReshadeOrDocs) {
      detectedKind = 'bg3-reshade';
      detectedLabel = "Baldur's Gate 3 — ReShade Preset (bin/)";
      innerPrefix = 'bin';
      actions.push('Placed ReShade preset into "bin/" next to bg3.exe / bg3_dx11.exe.');
    }
  } else if (profile.id === 'unreal') {
    if (exts.has('.pak') || exts.has('.ucas') || exts.has('.utoc')) {
      detectedKind = 'ue-pak';
      detectedLabel = 'Unreal Engine — Pak / IoStore Mod (~mods)';
    } else if (lowerBasenames.has('main.lua') || lowerBasenames.has('enabled.txt')) {
      detectedKind = 'ue-ue4ss';
      detectedLabel = 'Unreal Engine — UE4SS Lua Mod';
    } else if (onlyReshadeOrDocs) {
      detectedKind = 'ue-reshade';
      detectedLabel = 'Unreal Engine — ReShade Preset (Binaries/Win64/)';
      innerPrefix = 'Binaries/Win64';
      actions.push('Placed ReShade preset into "Binaries/Win64/".');
    }
  } else if (profile.id === 'unity-bepinex') {
    if (topFoldersLower.has('bepinex') || topFoldersLower.has('mods')) {
      detectedKind = 'unity-root';
      detectedLabel = 'Unity — BepInEx / MelonLoader Mod';
    } else if (exts.has('.dll')) {
      detectedKind = 'unity-plugin';
      detectedLabel = 'Unity — BepInEx Plugin (wrapped in BepInEx/plugins/<ModName>/)';
      innerPrefix = `BepInEx/plugins/${safeTopFolder}`;
      actions.push(`Placed loose plugin DLL(s) inside "BepInEx/plugins/${safeTopFolder}/" for clean Vortex deployment.`);
    }
  } else if (onlyReshadeOrDocs && profile.layoutRules?.reshadeTargetSubdir) {
    detectedKind = 'generic-reshade';
    detectedLabel = `ReShade Preset (${profile.layoutRules.reshadeTargetSubdir}/)`;
    innerPrefix = profile.layoutRules.reshadeTargetSubdir;
  }

  // Allow explicit user override of top-level wrapping
  if (typeof options.wrapInTopFolder === 'boolean' && !useFomod) {
    wrapTopFolder = options.wrapInTopFolder;
  }

  const buildArchivePath = (relPosix) => {
    const parts = [];
    if (wrapTopFolder) parts.push(safeTopFolder);
    if (innerPrefix) parts.push(innerPrefix);
    parts.push(relPosix);
    return parts.join('/').replace(/\/+/g, '/');
  };

  // Build planned file entries
  const plannedFiles = normFiles.map((f) => ({
    sourceRelPath: f.relPath,
    diskPath: f.diskPath,
    zipEntry: f.zipEntry || null,
    archivePath: buildArchivePath(f.relPath),
    size: f.size,
    ext: f.ext,
    name: f.name,
    isReshadePreset: f.isReshadePreset,
    peMeta: f.peMeta,
    protection: f.protection,
    generated: false,
  }));

  // Inject .gitkeep placeholders for empty directories so Vortex installers (which skip dir entries) still create them
  const generatedKeepFiles = [];
  if (preserveEmptyDirs && normEmptyDirs.length > 0) {
    for (const emptyDir of normEmptyDirs) {
      const keepRel = `${emptyDir}/.gitkeep`;
      const archivePath = buildArchivePath(keepRel);
      generatedKeepFiles.push({
        sourceRelPath: keepRel,
        archivePath,
        content: Buffer.alloc(0),
        size: 0,
        ext: '.gitkeep',
        name: '.gitkeep',
        generated: true,
        reason: `Preserves empty directory "${emptyDir}/" during Vortex deployment.`,
      });
    }
    actions.push(`Added .gitkeep placeholder(s) for ${normEmptyDirs.length} empty directory(s) (${normEmptyDirs.join(', ')}) so Vortex creates them on deploy.`);
  }

  return {
    profileId: profile.id,
    modName,
    safeTopFolder,
    detectedKind,
    detectedLabel,
    wrapTopFolder,
    innerPrefix,
    strippedPrefix,
    actions,
    files: [...plannedFiles, ...generatedKeepFiles],
    emptyDirectories: normEmptyDirs,
  };
}
