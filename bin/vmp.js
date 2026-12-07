#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { listProfiles, discoverLocalVortexExtensions } from '../src/core/profiles.js';
import { analyzeProject, buildPackage, inspectArchive } from '../src/core/packager.js';
import { MANIFEST_FILENAME, createDefaultManifest, loadManifest, saveManifest } from '../src/core/manifest.js';
import { startGuiServer } from '../src/gui/server.js';

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
};

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('-')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg.startsWith('-') && arg.length === 2) {
      const shortMap = { g: 'game', o: 'out', n: 'name', v: 'version', a: 'author', p: 'port', f: 'force', h: 'help' };
      const key = shortMap[arg[1]] || arg[1];
      const next = argv[i + 1];
      if (next && !next.startsWith('-') && key !== 'force' && key !== 'help') {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function printHelp() {
  console.log(`
${C.bold}${C.cyan}Vortex Mod Packager (vmp)${C.reset}
Package, validate, simulate, and FOMOD-enable mods for Vortex Mod Manager.

${C.bold}USAGE${C.reset}
  vmp gui [--port 4780] [--no-open]          Launch interactive Desktop GUI
  vmp init [dir] [options]                   Create a vortex-package.json manifest
  vmp inspect <dir|zip> [--game <id>]        Inspect an existing archive/folder as-is
  vmp validate [dir|manifest] [options]      Dry-run auto-layout, Vortex simulation & ToS checks
  vmp build [dir|manifest] [options]         Build a validated Vortex-ready release .zip
  vmp profiles [--local]                     List built-in game profiles (& local Vortex plugins)

${C.bold}OPTIONS${C.reset}
  -g, --game <id>          Game profile (generic, middleearthshadowofwar, bethesda,
                           cyberpunk2077, baldursgate3, unreal, unity-bepinex)
  --profile-file <json>    Load a custom JSON game profile
  -n, --name <name>        Mod name
  -v, --version <semver>   Mod version (e.g. 1.2.0)
  -a, --author <author>    Author name
  -o, --out <path>         Output directory or explicit .zip path
  --subdir <path>          Force a target subfolder inside archive (e.g. x64)
  --no-readme              Skip auto-generating README.txt
  --changelog              Include generated CHANGELOG.md
  --allow-protected        Downgrade protected game DLL errors to warnings (LOCAL USE ONLY)
  -f, --force              Build even if pre-flight validation reports errors
  --json                   Output machine-readable JSON (for CI/scripts)
`);
}

function printIssues(validation) {
  console.log(`\n${C.bold}Pre-flight Validation:${C.reset} ${validation.ok ? `${C.green}PASS${C.reset}` : `${C.red}FAILED${C.reset}`} (${validation.errorCount} error(s), ${validation.warningCount} warning(s))`);
  for (const issue of validation.issues) {
    const icon = issue.severity === 'error'
      ? `${C.red}[ERROR]${C.reset}`
      : issue.severity === 'warning'
        ? `${C.yellow}[WARN] ${C.reset}`
        : issue.severity === 'pass'
          ? `${C.green}[PASS] ${C.reset}`
          : `${C.cyan}[INFO] ${C.reset}`;
    console.log(`  ${icon} ${C.bold}${issue.title}${C.reset} ${C.dim}(${issue.category})${C.reset}`);
    if (issue.detail) console.log(`          ${C.dim}${issue.detail}${C.reset}`);
  }
}

async function loadConfigFromTarget(target, flags) {
  let base = {};
  const resolved = target ? path.resolve(target) : process.cwd();
  const stat = await fs.stat(resolved).catch(() => null);

  if (stat?.isFile() && resolved.toLowerCase().endsWith('.json')) {
    base = await loadManifest(resolved);
    const manifestDir = path.dirname(resolved);
    base.sourceDir = path.resolve(manifestDir, base.sourceDir || '.');
    base.outputDir = path.resolve(manifestDir, base.outputDir || './dist');
  } else if (stat?.isDirectory()) {
    const maybeManifest = path.join(resolved, MANIFEST_FILENAME);
    const hasManifest = await fs.stat(maybeManifest).then((s) => s.isFile()).catch(() => false);
    if (hasManifest) {
      base = await loadManifest(maybeManifest);
      base.sourceDir = path.resolve(resolved, base.sourceDir || '.');
      base.outputDir = path.resolve(resolved, base.outputDir || './dist');
    } else {
      base = createDefaultManifest({
        name: path.basename(resolved),
        sourceDir: resolved,
        outputDir: path.join(path.dirname(resolved), 'dist'),
      });
    }
  } else if (stat?.isFile() && resolved.toLowerCase().endsWith('.zip')) {
    base = createDefaultManifest({
      name: path.basename(resolved, '.zip'),
      sourceDir: resolved,
      outputDir: path.dirname(resolved),
    });
  } else {
    throw new Error(`Target path not found: ${resolved}`);
  }

  if (flags.game) base.gameProfile = flags.game;
  if (flags['profile-file']) base.customProfilePath = path.resolve(flags['profile-file']);
  if (flags.name) base.name = flags.name;
  if (flags.version) base.version = flags.version;
  if (flags.author) base.author = flags.author;
  if (flags.subdir) base.targetSubdir = flags.subdir;
  if (flags['no-readme']) base.includeReadme = false;
  if (flags.changelog) base.includeChangelog = true;
  if (flags['allow-protected']) base.allowProtected = true;
  if (flags.force) base.force = true;

  if (flags.out) {
    const outRes = path.resolve(flags.out);
    if (outRes.toLowerCase().endsWith('.zip')) {
      base.outputPath = outRes;
      base.outputDir = path.dirname(outRes);
    } else {
      base.outputDir = outRes;
    }
  }

  return base;
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  let cmd = positional[0];

  // When double-clicked as a standalone .exe with no arguments, launch the Desktop GUI automatically
  if (!cmd && !flags.help && globalThis.__VMP_IS_SEA__) {
    cmd = 'gui';
  }

  if (!cmd || flags.help || cmd === 'help') {
    printHelp();
    process.exit(0);
  }

  if (cmd === 'gui') {
    const port = flags.port ? Number(flags.port) : 4780;
    await startGuiServer({ port, openBrowser: !flags['no-open'] });
    return;
  }

  if (cmd === 'profiles') {
    const profiles = listProfiles();
    if (flags.json) {
      const local = flags.local ? await discoverLocalVortexExtensions() : undefined;
      console.log(JSON.stringify({ profiles, localVortexExtensions: local }, null, 2));
      return;
    }
    console.log(`\n${C.bold}Built-in Vortex Game Profiles:${C.reset}`);
    for (const p of profiles) {
      console.log(`  ${C.cyan}${p.id.padEnd(24)}${C.reset} ${C.bold}${p.name}${C.reset}`);
      console.log(`  ${' '.repeat(24)} ${C.dim}${p.description}${C.reset}`);
    }
    if (flags.local) {
      const local = await discoverLocalVortexExtensions();
      console.log(`\n${C.bold}Locally Installed Vortex Extensions (${local.length}):${C.reset}`);
      for (const ext of local) {
        console.log(`  ${C.green}${ext.name}${C.reset} v${ext.version} ${C.dim}(gameId: ${ext.gameId || 'n/a'}, modPath: ${ext.modPath || 'n/a'})${C.reset}`);
      }
    }
    return;
  }

  if (cmd === 'init') {
    const dir = path.resolve(positional[1] || process.cwd());
    const manifestPath = path.join(dir, MANIFEST_FILENAME);
    const manifest = createDefaultManifest({
      name: flags.name || path.basename(dir),
      version: flags.version || '1.0.0',
      author: flags.author || '',
      gameProfile: flags.game || 'generic',
      sourceDir: '.',
      outputDir: './dist',
    });
    await saveManifest(manifestPath, manifest);
    console.log(`${C.green}Created${C.reset} ${manifestPath}`);
    return;
  }

  if (cmd === 'inspect') {
    const target = positional[1];
    if (!target) {
      console.error(`${C.red}Error:${C.reset} Specify a directory or .zip file to inspect.`);
      process.exit(1);
    }
    const result = await inspectArchive(path.resolve(target), flags.game || 'generic', {
      allowProtected: Boolean(flags['allow-protected']),
      customProfilePath: flags['profile-file'] ? path.resolve(flags['profile-file']) : null,
    });
    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`\n${C.bold}Inspecting:${C.reset} ${result.sourcePath}`);
      console.log(`${C.bold}Profile:${C.reset}    ${result.profile.name}`);
      console.log(`${C.bold}Installer:${C.reset}  ${result.simulation.installerName} -> ${C.cyan}${result.simulation.targetPath}${C.reset}`);
      console.log(`${C.bold}Deployed Files (${result.simulation.deployedPaths.length}):${C.reset}`);
      for (const dp of result.simulation.deployedPaths.slice(0, 25)) {
        console.log(`  - ${dp}`);
      }
      if (result.simulation.deployedPaths.length > 25) {
        console.log(`  ${C.dim}... and ${result.simulation.deployedPaths.length - 25} more${C.reset}`);
      }
      printIssues(result.validation);
    }
    process.exit(result.validation.ok ? 0 : 1);
  }

  if (cmd === 'validate') {
    const config = await loadConfigFromTarget(positional[1], flags);
    const analysis = await analyzeProject(config);
    const { _internalFiles, ...pub } = analysis;
    if (flags.json) {
      console.log(JSON.stringify(pub, null, 2));
    } else {
      console.log(`\n${C.bold}Detected:${C.reset}   ${pub.plan.detectedLabel}`);
      console.log(`${C.bold}Profile:${C.reset}    ${pub.profile.name}`);
      console.log(`${C.bold}Installer:${C.reset}  ${pub.simulation.installerName} -> ${C.cyan}${pub.simulation.targetPath}${C.reset}`);
      console.log(`${C.bold}Output ZIP:${C.reset} ${pub.outputPath}`);
      if (pub.plan.actions.length > 0) {
        console.log(`\n${C.bold}Auto-Layout Adjustments:${C.reset}`);
        for (const a of pub.plan.actions) console.log(`  * ${a}`);
      }
      printIssues(pub.validation);
    }
    process.exit(pub.validation.ok ? 0 : 1);
  }

  if (cmd === 'build') {
    const config = await loadConfigFromTarget(positional[1], flags);
    const result = await buildPackage(config);
    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`\n${C.green}${C.bold}Built Vortex package successfully!${C.reset}`);
      console.log(`  File:      ${C.cyan}${result.build.path}${C.reset}`);
      console.log(`  Size:      ${(result.build.size / 1024).toFixed(1)} KB (${result.build.entryCount} ZIP entries)`);
      console.log(`  Installer: ${result.simulation.installerName} -> ${result.simulation.targetPath}`);
      printIssues(result.validation);
    }
    return;
  }

  console.error(`${C.red}Unknown command:${C.reset} ${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error(`${C.red}Error:${C.reset} ${err.message}`);
  process.exit(1);
});
