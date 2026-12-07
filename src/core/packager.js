import fs from 'node:fs/promises';
import path from 'node:path';
import { getProfile, loadCustomProfile } from './profiles.js';
import { scanSource } from './scanner.js';
import { detectAndPlanLayout } from './detector.js';
import { simulateVortexInstall } from './simulator.js';
import { runPreflightValidation } from './validator.js';
import { generateFomodInfoXml, generateFomodModuleConfigXml } from './fomod.js';
import { ZipBuilder } from './zip.js';
import {
  createDefaultManifest,
  formatReleaseFilename,
  generateReadmeText,
  generateChangelogText,
} from './manifest.js';

async function resolveProfile(gameProfile = 'generic', customProfilePath = null) {
  if (customProfilePath) {
    return loadCustomProfile(customProfilePath);
  }
  const p = getProfile(gameProfile);
  if (!p) {
    throw new Error(`Unknown game profile "${gameProfile}". Use "vmp profiles" to list available profiles.`);
  }
  return p;
}

/**
 * Full dry-run analysis: scans source, plans Vortex-ready layout, generates FOMOD preview if enabled,
 * simulates Vortex installation, and runs pre-flight validation.
 */
export async function analyzeProject(config = {}) {
  const manifest = createDefaultManifest(config);
  const profile = await resolveProfile(manifest.gameProfile, config.customProfilePath);
  const scan = await scanSource(manifest.sourceDir);

  const plan = detectAndPlanLayout(scan, profile, {
    modName: manifest.name || scan.rootName,
    targetSubdir: manifest.targetSubdir,
    wrapInTopFolder: typeof manifest.wrapInTopFolder === 'boolean' ? manifest.wrapInTopFolder : undefined,
    preserveEmptyDirs: manifest.preserveEmptyDirs,
    fomodConfig: manifest.fomod,
  });

  // Check if FOMOD XML is generated or already present in source
  let fomodInfoXml = null;
  let fomodModuleConfigXml = null;
  const generatedExtraFiles = [];

  if (manifest.fomod?.enabled) {
    fomodInfoXml = generateFomodInfoXml({
      name: manifest.fomod.moduleName || manifest.name,
      author: manifest.author,
      version: manifest.version,
      website: manifest.website,
      description: manifest.description,
    });
    fomodModuleConfigXml = generateFomodModuleConfigXml(manifest.fomod, manifest.name);

    generatedExtraFiles.push(
      {
        archivePath: 'fomod/info.xml',
        content: Buffer.from(fomodInfoXml, 'utf8'),
        size: Buffer.byteLength(fomodInfoXml, 'utf8'),
        ext: '.xml',
        name: 'info.xml',
        generated: true,
        reason: 'Generated FOMOD metadata file',
      },
      {
        archivePath: 'fomod/ModuleConfig.xml',
        content: Buffer.from(fomodModuleConfigXml, 'utf8'),
        size: Buffer.byteLength(fomodModuleConfigXml, 'utf8'),
        ext: '.xml',
        name: 'ModuleConfig.xml',
        generated: true,
        reason: 'Generated FOMOD installer wizard configuration',
      }
    );
  } else if (scan.hasFomod) {
    const existingCfg = plan.files.find(
      (f) => f.name.toLowerCase() === 'moduleconfig.xml' && path.posix.basename(path.posix.dirname(f.archivePath)).toLowerCase() === 'fomod'
    );
    if (existingCfg) {
      if (existingCfg.diskPath) {
        fomodModuleConfigXml = await fs.readFile(existingCfg.diskPath, 'utf8').catch(() => null);
      } else if (existingCfg.zipEntry) {
        fomodModuleConfigXml = existingCfg.zipEntry.readData().toString('utf8');
      }
    }
  }

  // Filter out existing fomod/info.xml or ModuleConfig.xml if we're overwriting them with generated FOMOD
  const baseFiles = manifest.fomod?.enabled
    ? plan.files.filter((f) => {
        const lower = f.archivePath.toLowerCase();
        return lower !== 'fomod/info.xml' && lower !== 'fomod/moduleconfig.xml';
      })
    : plan.files;

  const allPlannedFiles = [...baseFiles, ...generatedExtraFiles];
  const finalPlan = { ...plan, files: allPlannedFiles };

  const archivePaths = allPlannedFiles.map((f) => f.archivePath);
  const simulation = simulateVortexInstall(archivePaths, profile);

  // Add README / CHANGELOG if requested (note: placed cleanly so they don't confuse installers)
  const docFiles = [];
  const docPrefix = (!manifest.fomod?.enabled && finalPlan.wrapTopFolder) ? `${finalPlan.safeTopFolder}/` : '';
  const existingLower = new Set(allPlannedFiles.map((f) => f.archivePath.toLowerCase()));

  if (manifest.includeReadme) {
    const readmePath = `${docPrefix}README.txt`;
    if (!existingLower.has(readmePath.toLowerCase())) {
      const text = generateReadmeText(manifest, profile, simulation, finalPlan);
      docFiles.push({
        archivePath: readmePath,
        content: Buffer.from(text, 'utf8'),
        size: Buffer.byteLength(text, 'utf8'),
        ext: '.txt',
        name: 'README.txt',
        generated: true,
        reason: 'Auto-generated Vortex installation README',
      });
    }
  }

  if (manifest.includeChangelog) {
    const clPath = `${docPrefix}CHANGELOG.md`;
    if (!existingLower.has(clPath.toLowerCase())) {
      const text = generateChangelogText(manifest);
      docFiles.push({
        archivePath: clPath,
        content: Buffer.from(text, 'utf8'),
        size: Buffer.byteLength(text, 'utf8'),
        ext: '.md',
        name: 'CHANGELOG.md',
        generated: true,
        reason: 'Auto-generated release changelog',
      });
    }
  }

  const completePlan = { ...finalPlan, files: [...allPlannedFiles, ...docFiles] };

  const validation = runPreflightValidation({
    scan,
    plan: completePlan,
    simulation,
    profile,
    fomodXml: fomodModuleConfigXml,
    options: {
      allowProtected: manifest.allowProtected,
      preserveEmptyDirs: manifest.preserveEmptyDirs,
    },
  });

  const releaseFilename = formatReleaseFilename(manifest);
  const outputPath = path.resolve(manifest.outputDir || './dist', releaseFilename);

  return {
    manifest,
    profile: {
      id: profile.id,
      name: profile.name,
      shortName: profile.shortName,
      defaultModPath: profile.defaultModPath,
      binariesPath: profile.binariesPath,
      rootFolders: profile.rootFolders,
    },
    scan: {
      sourcePath: scan.sourcePath,
      sourceKind: scan.sourceKind,
      rootName: scan.rootName,
      fileCount: scan.files.length,
      junkCount: scan.junkFiles.length,
      emptyDirectories: scan.emptyDirectories,
      hasFomod: scan.hasFomod,
      totalSize: scan.totalSize,
    },
    plan: {
      detectedKind: completePlan.detectedKind,
      detectedLabel: completePlan.detectedLabel,
      wrapTopFolder: completePlan.wrapTopFolder,
      innerPrefix: completePlan.innerPrefix,
      actions: completePlan.actions,
      files: completePlan.files.map((f) => ({
        sourceRelPath: f.sourceRelPath || null,
        archivePath: f.archivePath,
        size: f.size,
        ext: f.ext,
        name: f.name,
        generated: Boolean(f.generated),
        reason: f.reason || null,
        isReshadePreset: Boolean(f.isReshadePreset),
        peMeta: f.peMeta || null,
        protection: f.protection || null,
      })),
    },
    _internalFiles: completePlan.files,
    fomodPreview: {
      infoXml: fomodInfoXml,
      moduleConfigXml: fomodModuleConfigXml,
    },
    simulation,
    validation,
    releaseFilename,
    outputPath,
  };
}

/**
 * Inspects an existing .zip archive as-is (without re-layout) to see exactly how Vortex will install it
 * and whether it has any ToS, fallback, or layout problems.
 */
export async function inspectArchive(zipOrDirPath, gameProfile = 'generic', options = {}) {
  const profile = await resolveProfile(gameProfile, options.customProfilePath);
  const scan = await scanSource(zipOrDirPath);

  let fomodXml = null;
  if (scan.hasFomod) {
    const cfg = scan.files.find(
      (f) => f.name.toLowerCase() === 'moduleconfig.xml' && path.posix.basename(path.posix.dirname(f.relPath)).toLowerCase() === 'fomod'
    );
    if (cfg) {
      fomodXml = cfg.diskPath
        ? await fs.readFile(cfg.diskPath, 'utf8').catch(() => null)
        : cfg.zipEntry?.readData().toString('utf8');
    }
  }

  const rawPlan = {
    detectedKind: 'inspect-raw',
    detectedLabel: 'Raw Archive Inspection (Unmodified)',
    files: scan.files.map((f) => ({
      ...f,
      sourceRelPath: f.relPath,
      archivePath: f.relPath,
    })),
    emptyDirectories: scan.emptyDirectories,
  };

  const archivePaths = [
    ...scan.directories.map((d) => d + '/'),
    ...scan.files.map((f) => f.relPath),
  ];

  const simulation = simulateVortexInstall(archivePaths, profile);
  const validation = runPreflightValidation({
    scan,
    plan: rawPlan,
    simulation,
    profile,
    fomodXml,
    options: { allowProtected: Boolean(options.allowProtected), preserveEmptyDirs: false },
  });

  return {
    sourcePath: scan.sourcePath,
    profile: { id: profile.id, name: profile.name },
    fileCount: scan.files.length,
    junkCount: scan.junkFiles.length,
    emptyDirectories: scan.emptyDirectories,
    simulation,
    validation,
  };
}

/**
 * Builds the validated Vortex-ready release .zip archive on disk.
 */
export async function buildPackage(config = {}) {
  const analysis = await analyzeProject(config);

  if (!analysis.validation.ok && !config.force) {
    const errSummary = analysis.validation.issues
      .filter((i) => i.severity === 'error')
      .map((i) => `- [${i.code}] ${i.title}: ${i.detail}`)
      .join('\n');
    const err = new Error(`Pre-flight validation failed with ${analysis.validation.errorCount} error(s):\n${errSummary}`);
    err.validation = analysis.validation;
    err.analysis = analysis;
    throw err;
  }

  const zip = new ZipBuilder();
  for (const f of analysis._internalFiles) {
    if (f.generated) {
      zip.addBuffer(f.archivePath, f.content);
    } else if (f.diskPath) {
      await zip.addFile(f.archivePath, f.diskPath);
    } else if (f.zipEntry) {
      zip.addBuffer(f.archivePath, f.zipEntry.readData());
    }
  }

  const outFile = config.outputPath ? path.resolve(config.outputPath) : analysis.outputPath;
  const result = await zip.writeToFile(outFile);

  // Strip internal buffer refs from returned payload
  const { _internalFiles, ...publicAnalysis } = analysis;
  return {
    ...publicAnalysis,
    build: result,
  };
}
