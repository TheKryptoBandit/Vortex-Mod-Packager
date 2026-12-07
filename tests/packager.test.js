import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ZipBuilder, parseZipBuffer, readZipEntries } from '../src/core/zip.js';
import { analyzeProject, buildPackage, inspectArchive } from '../src/core/packager.js';
import { generateFomodModuleConfigXml, validateFomodXml } from '../src/core/fomod.js';
import { saveManifest, loadManifest, formatReleaseFilename } from '../src/core/manifest.js';

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vmp-test-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('ZipBuilder creates valid standard ZIP with directories and deflated content', () => {
  const zip = new ZipBuilder();
  zip.addBuffer('MyMod/hello.txt', Buffer.from('Hello Vortex! '.repeat(200), 'utf8'));
  zip.addBuffer('MyMod/sub/empty.keep', Buffer.alloc(0));
  const buf = zip.toBuffer();

  const entries = parseZipBuffer(buf);
  const names = entries.map((e) => e.name);
  assert.ok(names.includes('MyMod/'));
  assert.ok(names.includes('MyMod/sub/'));
  assert.ok(names.includes('MyMod/hello.txt'));
  assert.ok(names.includes('MyMod/sub/empty.keep'));

  const hello = entries.find((e) => e.name === 'MyMod/hello.txt');
  assert.equal(hello.method, 8); // Deflated
  assert.equal(hello.readData().toString('utf8'), 'Hello Vortex! '.repeat(200));
});

test('Shadow of War ReShade preset is auto-wrapped into x64/ and avoids fallback trap', async () => {
  await withTempDir(async (tmp) => {
    const src = path.join(tmp, 'MyReshade');
    const out = path.join(tmp, 'dist');
    await fs.mkdir(src, { recursive: true });
    await fs.writeFile(path.join(src, 'Preset.ini'), 'Techniques=Curves@Curves.fx,Vibrance@Vibrance.fx\n[Curves.fx]\nContrast=0.2\n');

    const result = await buildPackage({
      sourceDir: src,
      outputDir: out,
      gameProfile: 'middleearthshadowofwar',
      name: 'Epic Reshade',
      version: '1.2.0',
    });

    assert.equal(result.validation.ok, true);
    assert.equal(result.simulation.reachedFallback, false);
    assert.equal(result.simulation.installerId, 'middleearthshadowofwar-root');
    assert.ok(result.simulation.deployedPaths.includes('{gamePath}\\x64\\Preset.ini'));
    assert.ok(result.build.path.endsWith('Epic-Reshade-v1.2.0-Vortex.zip'));

    const entries = await readZipEntries(result.build.path);
    assert.ok(entries.some((e) => e.name === 'Epic-Reshade/x64/Preset.ini'));
    assert.ok(entries.some((e) => e.name === 'Epic-Reshade/README.txt'));
  });
});

test('Shadow of War .arch06 mod deploys to Mods and preserves empty dirs with .gitkeep', async () => {
  await withTempDir(async (tmp) => {
    const src = path.join(tmp, 'ArchMod');
    await fs.mkdir(path.join(src, 'logs'), { recursive: true });
    await fs.writeFile(path.join(src, 'BloodMod.arch06'), Buffer.from('ARCH06DATA'));
    await fs.writeFile(path.join(src, 'Thumbs.db'), Buffer.from('junk'));

    const analysis = await analyzeProject({
      sourceDir: src,
      gameProfile: 'middleearthshadowofwar',
      name: 'BloodMod',
    });

    assert.equal(analysis.validation.ok, true);
    assert.equal(analysis.simulation.modType, 'middleearthshadowofwar-arch06mod');
    assert.ok(analysis.simulation.deployedPaths.includes('{gamePath}\\Mods\\BloodMod.arch06'));
    assert.ok(analysis.plan.files.some((f) => f.archivePath.endsWith('logs/.gitkeep')));
    assert.equal(analysis.scan.junkCount, 1);
  });
});

test('Nexus ToS binary validator blocks protected game DLLs by default and allows local override', async () => {
  await withTempDir(async (tmp) => {
    const src = path.join(tmp, 'BadMod');
    const out = path.join(tmp, 'dist');
    await fs.mkdir(src, { recursive: true });
    // Simulated PE binary with MZ header and RAD Game Tools UTF-16LE metadata
    const fakePe = Buffer.concat([
      Buffer.from('MZ' + '\0'.repeat(62)),
      Buffer.from('CompanyName\0\0RAD Game Tools, Inc.\0ProductName\0\0Bink and Smacker\0', 'utf16le'),
    ]);
    await fs.writeFile(path.join(src, 'bink2w64_.dll'), fakePe);
    await fs.writeFile(path.join(src, 'MyPlugin.dll'), Buffer.from('MZ' + '\0'.repeat(64)));

    await assert.rejects(
      () => buildPackage({ sourceDir: src, outputDir: out, gameProfile: 'middleearthshadowofwar', name: 'BadMod' }),
      /TOS_PROTECTED_BINARY/
    );

    const localBuild = await buildPackage({
      sourceDir: src,
      outputDir: out,
      gameProfile: 'middleearthshadowofwar',
      name: 'LocalMod',
      allowProtected: true,
    });
    assert.equal(localBuild.validation.ok, true);
    assert.ok(localBuild.validation.issues.some((i) => i.code === 'TOS_PROTECTED_BINARY' && i.severity === 'warning'));
  });
});

test('Cyberpunk 2077 auto-places loose .archive into archive/pc/mod/', async () => {
  await withTempDir(async (tmp) => {
    const src = path.join(tmp, 'CoolJacket');
    await fs.mkdir(src, { recursive: true });
    await fs.writeFile(path.join(src, 'cool_jacket.archive'), Buffer.from('CP77'));

    const analysis = await analyzeProject({
      sourceDir: src,
      gameProfile: 'cyberpunk2077',
      name: 'CoolJacket',
    });

    assert.equal(analysis.validation.ok, true);
    assert.ok(analysis.plan.files.some((f) => f.archivePath === 'archive/pc/mod/cool_jacket.archive'));
    assert.equal(analysis.simulation.reachedFallback, false);
  });
});

test('Unreal Engine catches incomplete IoStore .pak/.ucas/.utoc triplets', async () => {
  await withTempDir(async (tmp) => {
    const src = path.join(tmp, 'UeMod');
    await fs.mkdir(src, { recursive: true });
    await fs.writeFile(path.join(src, 'Skin_P.pak'), Buffer.from('pak'));
    await fs.writeFile(path.join(src, 'Skin_P.utoc'), Buffer.from('utoc'));
    // Missing Skin_P.ucas!

    const analysis = await analyzeProject({ sourceDir: src, gameProfile: 'unreal', name: 'UeMod' });
    assert.equal(analysis.validation.ok, false);
    assert.ok(analysis.validation.issues.some((i) => i.code === 'UE_INCOMPLETE_IOSTORE'));
  });
});

test('FOMOD generator produces valid ModuleConfig.xml and catches missing source paths', async () => {
  await withTempDir(async (tmp) => {
    const src = path.join(tmp, 'FomodTest');
    await fs.mkdir(path.join(src, 'OptionA'), { recursive: true });
    await fs.mkdir(path.join(src, 'OptionB'), { recursive: true });
    await fs.writeFile(path.join(src, 'OptionA', 'mod.esp'), Buffer.from('ESP'));
    await fs.writeFile(path.join(src, 'OptionB', 'mod.esp'), Buffer.from('ESP'));

    const fomodConfig = {
      enabled: true,
      moduleName: 'My FOMOD Mod',
      requiredFiles: [],
      steps: [
        {
          name: 'Choose Variant',
          groups: [
            {
              name: 'Edition',
              type: 'SelectExactlyOne',
              options: [
                { name: 'Standard', description: 'Standard version', pluginType: 'Recommended', files: [{ type: 'folder', source: 'OptionA', destination: '' }] },
                { name: 'Hardcore', description: 'Hardcore version', pluginType: 'Optional', files: [{ type: 'folder', source: 'OptionB', destination: '' }] },
              ],
            },
          ],
        },
      ],
    };

    const result = await buildPackage({
      sourceDir: src,
      outputDir: path.join(tmp, 'dist'),
      gameProfile: 'bethesda',
      name: 'MyFomod',
      version: '2.0.0',
      fomod: fomodConfig,
    });

    assert.equal(result.validation.ok, true);
    assert.equal(result.simulation.isFomod, true);
    assert.ok(result.validation.issues.some((i) => i.code === 'FOMOD_VALID'));

    // Verify validator catches broken FOMOD source path
    const brokenXml = generateFomodModuleConfigXml({
      moduleName: 'Broken',
      steps: [{
        name: 'S1',
        groups: [{ name: 'G1', type: 'SelectExactlyOne', options: [{ name: 'O1', files: [{ type: 'folder', source: 'NonExistentFolder', destination: '' }] }] }],
      }],
    });
    const brokenIssues = validateFomodXml(brokenXml, new Set(['optiona/mod.esp']));
    assert.ok(brokenIssues.some((i) => i.code === 'FOMOD_MISSING_SOURCE' && i.severity === 'error'));
  });
});

test('Manifest save/load and version-stamped filename formatting work cleanly', async () => {
  await withTempDir(async (tmp) => {
    const mPath = path.join(tmp, 'vortex-package.json');
    const saved = await saveManifest(mPath, { name: 'Dark Mordor', version: '3.1.4', gameProfile: 'middleearthshadowofwar' });
    const loaded = await loadManifest(mPath);
    assert.equal(loaded.name, saved.name);
    assert.equal(loaded.version, '3.1.4');
    assert.equal(formatReleaseFilename(loaded), 'Dark-Mordor-v3.1.4-Vortex.zip');
  });
});
