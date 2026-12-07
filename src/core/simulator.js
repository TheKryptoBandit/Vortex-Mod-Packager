import path from 'node:path';

/**
 * Simulates Vortex's file list format on Windows:
 * relative backslash paths, including explicit directory entries ending in '\'.
 */
export function buildVortexFileList(archiveEntries) {
  const dirs = new Set();
  const files = [];

  for (const entry of archiveEntries) {
    const norm = entry.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!norm) continue;
    if (norm.endsWith('/')) {
      dirs.add(norm.slice(0, -1));
      continue;
    }
    files.push(norm);
    const parts = norm.split('/');
    let acc = '';
    for (let i = 0; i < parts.length - 1; i++) {
      acc = acc ? `${acc}/${parts[i]}` : parts[i];
      dirs.add(acc);
    }
  }

  const out = [];
  for (const d of Array.from(dirs).sort()) {
    out.push(d.replace(/\//g, '\\') + '\\');
  }
  for (const f of files.sort()) {
    out.push(f.replace(/\//g, '\\'));
  }
  return out;
}

function hasFomodConfig(vortexFiles) {
  return vortexFiles.some((file) => {
    const clean = file.endsWith('\\') ? file.slice(0, -1) : file;
    const base = path.win32.basename(clean).toLowerCase();
    const dir = path.win32.basename(path.win32.dirname(clean)).toLowerCase();
    return base === 'moduleconfig.xml' && dir === 'fomod';
  });
}

function runSingleInstaller(installer, vortexFiles, profile) {
  const findModTypeTarget = (modTypeId) => {
    const mt = (profile.modTypes || []).find((m) => m.id === modTypeId);
    return mt ? mt.targetPath : `{gamePath}\\${profile.defaultModPath || ''}`;
  };

  const standardCopyFromAnchor = (anchorFile, extraPrefix = '') => {
    const base = path.win32.basename(anchorFile);
    const idx = anchorFile.indexOf(base);
    const rootPath = path.win32.dirname(anchorFile);
    const rootDotTriggered = rootPath === '.';

    const filtered = vortexFiles.filter((f) => {
      if (f.endsWith('\\')) return false;
      if (installer.hasRootDotQuirk && rootDotTriggered) {
        return f.indexOf('.') !== -1; // Mirrors exact ChemBoy1 quirk: rootPath === '.' skips extensionless files!
      }
      return rootDotTriggered ? true : f.indexOf(rootPath) !== -1;
    });

    const skippedByDotQuirk = (installer.hasRootDotQuirk && rootDotTriggered)
      ? vortexFiles.filter((f) => !f.endsWith('\\') && f.indexOf('.') === -1)
      : [];

    const copies = filtered.map((f) => {
      const dest = extraPrefix
        ? path.win32.join(extraPrefix, f.slice(idx))
        : path.win32.join(f.slice(idx));
      return { source: f, destination: dest };
    });

    return { copies, rootDotTriggered, skippedByDotQuirk };
  };

  switch (installer.kind) {
    case 'fileExact': {
      const match = vortexFiles.find((f) => !f.endsWith('\\') && installer.files.includes(path.win32.basename(f)));
      if (!match) return null;
      const res = standardCopyFromAnchor(match);
      return {
        matched: true,
        installerId: installer.id,
        installerName: installer.name,
        priority: installer.priority,
        modType: installer.modType,
        targetPath: findModTypeTarget(installer.modType),
        ...res,
      };
    }

    case 'fileAndFolder': {
      const matchFile = vortexFiles.find((f) => !f.endsWith('\\') && path.win32.basename(f) === installer.file);
      const matchFolder = vortexFiles.some((f) => path.win32.basename(f) === installer.folder);
      if (!matchFile || !matchFolder) return null;
      const res = standardCopyFromAnchor(matchFile);
      return {
        matched: true,
        installerId: installer.id,
        installerName: installer.name,
        priority: installer.priority,
        modType: installer.modType,
        targetPath: findModTypeTarget(installer.modType),
        ...res,
      };
    }

    case 'extensions': {
      const matches = vortexFiles.filter(
        (f) => !f.endsWith('\\') && installer.extensions.includes(path.win32.extname(f).toLowerCase())
      );
      if (matches.length === 0) return null;

      let copies;
      if (installer.flatten) {
        copies = matches.map((f) => ({ source: f, destination: path.win32.basename(f) }));
      } else {
        const res = standardCopyFromAnchor(matches[0]);
        copies = res.copies;
      }

      return {
        matched: true,
        installerId: installer.id,
        installerName: installer.name,
        priority: installer.priority,
        modType: installer.modType,
        targetPath: findModTypeTarget(installer.modType),
        copies,
        multiChoiceDialog: Boolean(installer.supportsMultiChoice && matches.length > 1),
        rootDotTriggered: false,
        skippedByDotQuirk: [],
      };
    }

    case 'sowPlugins': {
      let modFile = vortexFiles.find((f) => !f.endsWith('\\') && (installer.extensions || []).includes(path.win32.extname(f).toLowerCase()));
      let extraPrefix = '';
      if (!modFile) {
        modFile = vortexFiles.find((f) => (installer.subfolders || []).includes(path.win32.basename(f)));
      }
      if (!modFile) {
        modFile = vortexFiles.find((f) => (installer.packetSubfolders || []).includes(path.win32.basename(f)));
        if (modFile) extraPrefix = 'PacketLoader';
      }
      if (!modFile) {
        modFile = vortexFiles.find((f) => {
          const b = path.win32.basename(f);
          return b.includes('PLG') && b.includes('Packets');
        });
        if (modFile) extraPrefix = 'PacketLoader';
      }
      if (!modFile) return null;

      const res = standardCopyFromAnchor(modFile, extraPrefix);
      return {
        matched: true,
        installerId: installer.id,
        installerName: installer.name,
        priority: installer.priority,
        modType: installer.modType,
        targetPath: findModTypeTarget(installer.modType),
        ...res,
      };
    }

    case 'rootFolders': {
      const match = vortexFiles.find((f) => (installer.folders || []).includes(path.win32.basename(f)));
      if (!match) return null;
      const folderName = path.win32.basename(match);
      const rootIdxStr = `${folderName}\\`;
      const idx = match.indexOf(rootIdxStr);
      const rootPath = path.win32.dirname(match);
      const rootDotTriggered = rootPath === '.';

      const filtered = vortexFiles.filter((f) => {
        if (f.endsWith('\\')) return false;
        if (installer.hasRootDotQuirk && rootDotTriggered) {
          return f.indexOf('.') !== -1;
        }
        return rootDotTriggered ? true : f.indexOf(rootPath) !== -1;
      });

      const copies = filtered.map((f) => ({
        source: f,
        destination: path.win32.join(idx >= 0 ? f.slice(idx) : f),
      }));

      return {
        matched: true,
        installerId: installer.id,
        installerName: installer.name,
        priority: installer.priority,
        modType: installer.modType,
        targetPath: findModTypeTarget(installer.modType),
        copies,
        rootDotTriggered,
        skippedByDotQuirk: [],
      };
    }

    case 'stripFolder': {
      const target = (installer.folder || 'Data').toLowerCase();
      const match = vortexFiles.find((f) => f.endsWith('\\') && path.win32.basename(f).toLowerCase() === target);
      if (!match) return null;
      const prefix = match;
      const copies = vortexFiles
        .filter((f) => !f.endsWith('\\') && f.toLowerCase().startsWith(prefix.toLowerCase()))
        .map((f) => ({ source: f, destination: f.slice(prefix.length) }));
      return {
        matched: true,
        installerId: installer.id,
        installerName: installer.name,
        priority: installer.priority,
        modType: installer.modType,
        targetPath: findModTypeTarget(installer.modType),
        copies,
        rootDotTriggered: false,
        skippedByDotQuirk: [],
      };
    }

    case 'bethesdaData': {
      const isMatch = vortexFiles.some((f) => {
        if (f.endsWith('\\')) {
          return (installer.folders || []).includes(path.win32.basename(f).toLowerCase());
        }
        return (installer.extensions || []).includes(path.win32.extname(f).toLowerCase());
      });
      if (!isMatch) return null;
      const copies = vortexFiles
        .filter((f) => !f.endsWith('\\'))
        .map((f) => ({ source: f, destination: f }));
      return {
        matched: true,
        installerId: installer.id,
        installerName: installer.name,
        priority: installer.priority,
        modType: installer.modType,
        targetPath: findModTypeTarget(installer.modType),
        copies,
        rootDotTriggered: false,
        skippedByDotQuirk: [],
      };
    }

    default:
      return null;
  }
}

/**
 * Simulates how Vortex will install and deploy the archive for the chosen game profile.
 */
export function simulateVortexInstall(archivePaths, profile) {
  const vortexFiles = buildVortexFileList(archivePaths);
  const fomodDetected = hasFomodConfig(vortexFiles);

  if (fomodDetected) {
    const defaultTarget = profile.defaultModPath && profile.defaultModPath !== '.'
      ? `{gamePath}\\${profile.defaultModPath}`
      : '{gamePath}';
    return {
      isFomod: true,
      reachedFallback: false,
      installerId: 'vortex-fomod-installer',
      installerName: 'Vortex Built-in FOMOD Installer (ModuleConfig.xml)',
      priority: 10,
      modType: 'fomod-driven',
      targetPath: defaultTarget,
      copies: vortexFiles
        .filter((f) => !f.endsWith('\\') && !f.toLowerCase().startsWith('fomod\\'))
        .map((f) => ({ source: f, destination: f })),
      deployedPaths: vortexFiles
        .filter((f) => !f.endsWith('\\') && !f.toLowerCase().startsWith('fomod\\'))
        .map((f) => path.win32.join(defaultTarget, f)),
      rootDotTriggered: false,
      skippedByDotQuirk: [],
      multiChoiceDialog: false,
    };
  }

  const installers = [...(profile.installers || [])]
    .filter((i) => i.kind !== 'fomod')
    .sort((a, b) => (a.priority ?? 50) - (b.priority ?? 50));

  for (const installer of installers) {
    const result = runSingleInstaller(installer, vortexFiles, profile);
    if (result && result.matched) {
      return {
        isFomod: false,
        reachedFallback: false,
        ...result,
        deployedPaths: result.copies.map((c) => path.win32.join(result.targetPath, c.destination)),
      };
    }
  }

  // Fallback installer reached!
  const fallbackTarget = profile.defaultModPath && profile.defaultModPath !== '.'
    ? `{gamePath}\\${profile.defaultModPath}`
    : '{gamePath}';
  const copies = vortexFiles
    .filter((f) => !f.endsWith('\\'))
    .map((f) => ({ source: f, destination: f }));

  return {
    isFomod: false,
    reachedFallback: true,
    installerId: `${profile.id}-fallback`,
    installerName: 'Fallback Installer (Unrecognized Layout)',
    priority: 99,
    modType: 'default',
    targetPath: fallbackTarget,
    copies,
    deployedPaths: copies.map((c) => path.win32.join(fallbackTarget, c.destination)),
    rootDotTriggered: false,
    skippedByDotQuirk: [],
    multiChoiceDialog: false,
  };
}
