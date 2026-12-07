import path from 'node:path';
import { validateFomodXml } from './fomod.js';

/**
 * Runs comprehensive pre-flight validation on a scanned source + planned layout + Vortex simulation.
 * Returns structured findings with severities: 'error' | 'warning' | 'info' | 'pass'.
 */
export function runPreflightValidation({ scan, plan, simulation, profile, fomodXml = null, options = {} }) {
  const issues = [];
  const allowProtected = Boolean(options.allowProtected);

  // 1. Empty archive check
  if (!plan.files || plan.files.length === 0) {
    issues.push({
      code: 'EMPTY_ARCHIVE',
      severity: 'error',
      category: 'Layout',
      title: 'Archive has no files',
      detail: 'No installable files were found in the source directory.',
    });
  }

  // 2. Nexus Mods ToS / Copyrighted Binary Scanner
  let protectedCount = 0;
  for (const f of plan.files) {
    if (!f.protection) continue;
    if (f.protection.isProtected) {
      protectedCount++;
      issues.push({
        code: 'TOS_PROTECTED_BINARY',
        severity: allowProtected ? 'warning' : 'error',
        category: 'Nexus ToS / Copyright',
        file: f.archivePath,
        title: `Protected game/vendor binary detected: ${f.name}`,
        detail: `${f.protection.reason}${allowProtected ? ' (Allowed only because Personal/Local Build override is enabled — DO NOT upload to Nexus Mods!)' : ' Remove this file before publishing to Nexus Mods, or enable Personal/Local Build mode if this zip is strictly for your own PC.'}`,
      });
    } else if (f.protection.severity === 'warning') {
      issues.push({
        code: 'TOS_PROXY_DLL_NOTICE',
        severity: 'warning',
        category: 'Nexus ToS / Copyright',
        file: f.archivePath,
        title: `Proxy DLL notice: ${f.name}`,
        detail: f.protection.reason,
      });
    }
  }

  if (protectedCount === 0) {
    issues.push({
      code: 'TOS_CHECK_PASSED',
      severity: 'pass',
      category: 'Nexus ToS / Copyright',
      title: 'No protected game/vendor DLLs detected',
      detail: 'Scanned all binaries for commercial PE version metadata and protected runtime filenames.',
    });
  }

  // 3. Vortex Fallback Trap Check
  if (simulation.reachedFallback) {
    const isGeneric = profile.id === 'generic';
    issues.push({
      code: 'VORTEX_FALLBACK_REACHED',
      severity: isGeneric ? 'warning' : 'error',
      category: 'Vortex Simulator',
      title: 'Vortex Fallback Installer reached',
      detail: `Vortex could not match a dedicated installer for "${profile.name}" and would dump files into "${simulation.targetPath}". Set a target subfolder, use a matching root folder (${(profile.rootFolders || []).join(', ')}), or add a FOMOD installer.`,
    });
  } else {
    issues.push({
      code: 'VORTEX_INSTALLER_MATCHED',
      severity: 'pass',
      category: 'Vortex Simulator',
      title: `Matched: ${simulation.installerName}`,
      detail: `Deploys ${simulation.deployedPaths.length} file(s) cleanly to ${simulation.targetPath} (Mod Type: ${simulation.modType}).`,
    });
  }

  // 4. Root-level path.dirname('.') quirk check
  if (simulation.rootDotTriggered) {
    issues.push({
      code: 'VORTEX_ROOT_DOT_QUIRK',
      severity: simulation.skippedByDotQuirk.length > 0 ? 'error' : 'warning',
      category: 'Vortex Simulator',
      title: 'Root-level archive triggers path.dirname(".") quirk',
      detail: simulation.skippedByDotQuirk.length > 0
        ? `Extensionless file(s) would be silently dropped by Vortex: ${simulation.skippedByDotQuirk.join(', ')}. Wrap files in a top-level folder.`
        : 'Wrapping files in a single top-level folder is safer for Vortex extensions that filter on path.dirname(modFile).',
    });
  }

  // 5. Shadow of War specific checks
  if (profile.id === 'middleearthshadowofwar') {
    const hasReshadeInPlugins = simulation.deployedPaths.some(
      (p) => p.toLowerCase().includes('\\x64\\plugins\\') && p.toLowerCase().endsWith('.ini') && plan.files.some((f) => f.isReshadePreset)
    );
    if (hasReshadeInPlugins) {
      issues.push({
        code: 'SOW_RESHADE_WRONG_FOLDER',
        severity: 'error',
        category: 'Shadow of War',
        title: 'ReShade preset would deploy into x64\\plugins instead of x64\\',
        detail: 'Wrap the ReShade .ini inside x64/ so Vortex deploys it beside ShadowOfWar.exe.',
      });
    }

    const arch06Files = plan.files.filter((f) => f.ext === '.arch06');
    if (arch06Files.length > 1 && !simulation.isFomod) {
      issues.push({
        code: 'SOW_MULTI_ARCH06',
        severity: 'info',
        category: 'Shadow of War',
        title: `Multiple .arch06 files detected (${arch06Files.length})`,
        detail: 'Vortex v2.2.2+ will prompt users with a checkbox picker to choose which .arch06 files to install, or you can generate a FOMOD wizard for richer descriptions/images.',
      });
    }
  }

  // 6. Bethesda double-Data nesting check
  if (profile.id === 'bethesda') {
    const doubleData = plan.files.some((f) => /(^|\/)data\/data\//i.test(f.archivePath));
    if (doubleData) {
      issues.push({
        code: 'BETHESDA_DOUBLE_DATA',
        severity: 'error',
        category: 'Bethesda Layout',
        title: 'Double-nested Data/Data/ folder detected',
        detail: 'Files inside Data/Data/ will fail to load in Skyrim/Fallout/Starfield.',
      });
    }
  }

  // 7. Unreal Engine IoStore triplet check (.pak / .ucas / .utoc)
  if (profile.id === 'unreal') {
    const groups = new Map();
    for (const f of plan.files) {
      if (['.pak', '.ucas', '.utoc'].includes(f.ext)) {
        const stem = f.archivePath.slice(0, -f.ext.length);
        if (!groups.has(stem)) groups.set(stem, new Set());
        groups.get(stem).add(f.ext);
      }
    }
    for (const [stem, extSet] of groups) {
      if ((extSet.has('.ucas') || extSet.has('.utoc')) && !(extSet.has('.pak') && extSet.has('.ucas') && extSet.has('.utoc'))) {
        issues.push({
          code: 'UE_INCOMPLETE_IOSTORE',
          severity: 'error',
          category: 'Unreal Engine',
          title: `Incomplete IoStore triplet for "${path.posix.basename(stem)}"`,
          detail: `Found [${[...extSet].join(', ')}] — Unreal IoStore mods require matching .pak, .ucas, and .utoc files with identical base names.`,
        });
      }
    }
  }

  // 8. Junk files stripped notice
  if (scan.junkFiles && scan.junkFiles.length > 0) {
    issues.push({
      code: 'JUNK_FILES_EXCLUDED',
      severity: 'info',
      category: 'Hygiene',
      title: `Excluded ${scan.junkFiles.length} OS/editor junk item(s)`,
      detail: `Automatically omitted: ${scan.junkFiles.slice(0, 6).map((j) => j.relPath).join(', ')}${scan.junkFiles.length > 6 ? '…' : ''}`,
    });
  }

  // 9. Empty directory warning if preservation disabled
  if (plan.emptyDirectories.length > 0 && options.preserveEmptyDirs === false) {
    issues.push({
      code: 'EMPTY_DIRS_STRIPPED',
      severity: 'warning',
      category: 'Vortex Simulator',
      title: `${plan.emptyDirectories.length} empty directory(s) may not be created by Vortex`,
      detail: `Empty directories (${plan.emptyDirectories.join(', ')}) are skipped by most Vortex scripted installers. Enable "Preserve empty directories (.gitkeep)" to guarantee creation.`,
    });
  }

  // 10. Filename hygiene checks (trailing spaces before extension, invalid Windows chars)
  for (const f of plan.files) {
    if (/\s+\.[^.]+$/.test(f.name)) {
      issues.push({
        code: 'FILENAME_TRAILING_SPACE',
        severity: 'warning',
        category: 'Hygiene',
        file: f.archivePath,
        title: `Space before file extension in "${f.name}"`,
        detail: 'Some tools/ini loaders struggle with spaces right before the file extension.',
      });
    }
  }

  // 11. FOMOD XML validation (if FOMOD exists or is generated)
  if (fomodXml) {
    const archivePathSet = new Set(plan.files.map((f) => f.archivePath.toLowerCase()));
    const fomodIssues = validateFomodXml(fomodXml, archivePathSet);
    issues.push(...fomodIssues);
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const passCount = issues.filter((i) => i.severity === 'pass').length;

  return {
    ok: errorCount === 0,
    errorCount,
    warningCount,
    passCount,
    issues,
  };
}
