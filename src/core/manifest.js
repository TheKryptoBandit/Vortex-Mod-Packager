import fs from 'node:fs/promises';
import path from 'node:path';

export const MANIFEST_FILENAME = 'vortex-package.json';

export function createDefaultManifest(overrides = {}) {
  return {
    schemaVersion: 1,
    name: overrides.name || 'My-Awesome-Mod',
    version: overrides.version || '1.0.0',
    author: overrides.author || '',
    description: overrides.description || '',
    website: overrides.website || '',
    license: overrides.license || 'MIT',
    gameProfile: overrides.gameProfile || 'generic',
    sourceDir: overrides.sourceDir || '.',
    outputDir: overrides.outputDir || './dist',
    outputPattern: overrides.outputPattern || '{safeName}-v{version}-Vortex.zip',
    targetSubdir: overrides.targetSubdir || '',
    wrapInTopFolder: overrides.wrapInTopFolder ?? null,
    preserveEmptyDirs: overrides.preserveEmptyDirs ?? true,
    includeReadme: overrides.includeReadme ?? true,
    includeChangelog: overrides.includeChangelog ?? false,
    allowProtected: overrides.allowProtected ?? false,
    requirements: overrides.requirements || [],
    fomod: overrides.fomod || {
      enabled: false,
      moduleName: overrides.name || 'My Awesome Mod',
      moduleImage: '',
      requiredFiles: [],
      steps: [],
    },
  };
}

export async function loadManifest(manifestPath) {
  const raw = await fs.readFile(manifestPath, 'utf8');
  const parsed = JSON.parse(raw);
  return createDefaultManifest(parsed);
}

export async function saveManifest(manifestPath, manifest) {
  const clean = createDefaultManifest(manifest);
  await fs.mkdir(path.dirname(manifestPath), { recursive: true });
  await fs.writeFile(manifestPath, JSON.stringify(clean, null, 2) + '\n', 'utf8');
  return clean;
}

export function formatReleaseFilename(manifest) {
  const safeName = (manifest.name || 'VortexMod')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '') || 'VortexMod';
  const version = (manifest.version || '1.0.0').replace(/[^0-9A-Za-z._-]/g, '');
  const pattern = manifest.outputPattern || '{safeName}-v{version}-Vortex.zip';
  let out = pattern
    .replace(/\{safeName\}/g, safeName)
    .replace(/\{name\}/g, safeName)
    .replace(/\{version\}/g, version)
    .replace(/\{game\}/g, manifest.gameProfile || 'generic');
  if (!out.toLowerCase().endsWith('.zip')) out += '.zip';
  return out;
}

export function generateReadmeText(manifest, profile, simulation, plan) {
  const dateStr = new Date().toISOString().slice(0, 10);
  const lines = [
    '============================================================',
    `${manifest.name || 'Vortex Mod'}  (v${manifest.version || '1.0.0'})`,
    '============================================================',
    '',
  ];
  if (manifest.author) lines.push(`Author:   ${manifest.author}`);
  lines.push(`Game:     ${profile.name}`);
  lines.push(`Date:     ${dateStr}`);
  if (manifest.license) lines.push(`License:  ${manifest.license}`);
  if (manifest.website) lines.push(`Homepage: ${manifest.website}`);
  lines.push('');

  if (manifest.description) {
    lines.push('DESCRIPTION');
    lines.push('-----------');
    lines.push(manifest.description);
    lines.push('');
  }

  if (Array.isArray(manifest.requirements) && manifest.requirements.length > 0) {
    lines.push('REQUIREMENTS');
    lines.push('------------');
    for (const req of manifest.requirements) {
      lines.push(`- ${req}`);
    }
    lines.push('');
  }

  lines.push('INSTALLATION (VORTEX — RECOMMENDED)');
  lines.push('-----------------------------------');
  lines.push('1. Open Vortex Mod Manager and select the game.');
  lines.push('2. Click "Mod Manager Download" on Nexus Mods, or drag-and-drop this .zip');
  lines.push('   onto the "Drop File(s)" bar at the bottom of the Mods tab.');
  if (simulation.isFomod) {
    lines.push('3. Follow the interactive FOMOD installer prompts to choose your options.');
    lines.push('4. Enable the mod and click "Deploy Mods".');
  } else {
    lines.push('3. Enable the mod and click "Deploy Mods".');
    lines.push(`   (Vortex auto-installs via "${simulation.installerName}" -> ${simulation.targetPath})`);
  }
  lines.push('');
  lines.push('PACKAGED FILES');
  lines.push('--------------');
  for (const f of plan.files.slice(0, 60)) {
    lines.push(`- ${f.archivePath}`);
  }
  if (plan.files.length > 60) {
    lines.push(`... and ${plan.files.length - 60} more file(s)`);
  }
  lines.push('');
  lines.push('Packaged with Vortex Mod Packager (vmp).');
  return lines.join('\r\n') + '\r\n';
}

export function generateChangelogText(manifest) {
  const dateStr = new Date().toISOString().slice(0, 10);
  return [
    `# Changelog — ${manifest.name || 'Mod'}`,
    '',
    `## [${manifest.version || '1.0.0'}] - ${dateStr}`,
    '- Initial Vortex-ready release package.',
    '',
  ].join('\r\n');
}
