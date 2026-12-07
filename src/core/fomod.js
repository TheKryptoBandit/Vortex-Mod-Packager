export const VALID_GROUP_TYPES = new Set([
  'SelectExactlyOne',
  'SelectAny',
  'SelectAtLeastOne',
  'SelectAtMostOne',
  'SelectAll',
]);

export const VALID_PLUGIN_TYPES = new Set([
  'Required',
  'Optional',
  'Recommended',
  'NotUsable',
  'CouldBeUsable',
]);

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normFomodSource(p = '') {
  return String(p).replace(/\//g, '\\').replace(/^\\+|\\+$/g, '');
}

/**
 * Generates standard fomod/info.xml (UTF-16LE with BOM or UTF-8 — UTF-8 is universally supported by Vortex & MO2).
 */
export function generateFomodInfoXml({ name = 'My Mod', author = '', version = '1.0.0', website = '', description = '' } = {}) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<fomod>',
    `  <Name>${escapeXml(name)}</Name>`,
    `  <Author>${escapeXml(author)}</Author>`,
    `  <Version>${escapeXml(version)}</Version>`,
    `  <Website>${escapeXml(website)}</Website>`,
    `  <Description>${escapeXml(description)}</Description>`,
    '</fomod>',
    '',
  ].join('\r\n');
}

/**
 * Generates spec-compliant fomod/ModuleConfig.xml.
 *
 * fomodConfig shape:
 * {
 *   enabled: true,
 *   moduleName: "My Mod",
 *   moduleImage: "fomod/banner.png", // optional
 *   requiredFiles: [{ type: 'folder'|'file', source: 'Core', destination: '' }],
 *   steps: [
 *     {
 *       name: "Choose Edition",
 *       groups: [
 *         {
 *           name: "Main Option",
 *           type: "SelectExactlyOne",
 *           options: [
 *             {
 *               name: "Standard",
 *               description: "Balanced vanilla-friendly preset.",
 *               image: "",
 *               pluginType: "Recommended",
 *               files: [{ type: 'folder'|'file', source: 'OptionA', destination: '', priority: 0 }]
 *             }
 *           ]
 *         }
 *       ]
 *     }
 *   ]
 * }
 */
export function generateFomodModuleConfigXml(fomodConfig = {}, fallbackName = 'My Mod') {
  const moduleName = fomodConfig.moduleName || fallbackName;
  const lines = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<config xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://qconsulting.ca/fo3/ModConfig5.0.xsd">');
  lines.push(`  <moduleName>${escapeXml(moduleName)}</moduleName>`);

  if (fomodConfig.moduleImage) {
    lines.push(`  <moduleImage path="${escapeXml(normFomodSource(fomodConfig.moduleImage))}" />`);
  }

  const requiredFiles = Array.isArray(fomodConfig.requiredFiles) ? fomodConfig.requiredFiles.filter((f) => f?.source) : [];
  if (requiredFiles.length > 0) {
    lines.push('  <requiredInstallFiles>');
    for (const rf of requiredFiles) {
      const tag = rf.type === 'file' ? 'file' : 'folder';
      const src = escapeXml(normFomodSource(rf.source));
      const dst = escapeXml(normFomodSource(rf.destination || ''));
      const prio = Number.isFinite(Number(rf.priority)) ? Number(rf.priority) : 0;
      lines.push(`    <${tag} source="${src}" destination="${dst}" priority="${prio}" />`);
    }
    lines.push('  </requiredInstallFiles>');
  }

  const steps = Array.isArray(fomodConfig.steps) ? fomodConfig.steps : [];
  if (steps.length > 0) {
    lines.push('  <installSteps order="Explicit">');
    for (const step of steps) {
      lines.push(`    <installStep name="${escapeXml(step.name || 'Options')}">`);
      lines.push('      <optionalFileGroups order="Explicit">');
      const groups = Array.isArray(step.groups) ? step.groups : [];
      for (const group of groups) {
        const gType = VALID_GROUP_TYPES.has(group.type) ? group.type : 'SelectExactlyOne';
        lines.push(`        <group name="${escapeXml(group.name || 'Select Option')}" type="${gType}">`);
        lines.push('          <plugins order="Explicit">');
        const options = Array.isArray(group.options) ? group.options : [];
        for (const opt of options) {
          const pType = VALID_PLUGIN_TYPES.has(opt.pluginType) ? opt.pluginType : 'Optional';
          lines.push(`            <plugin name="${escapeXml(opt.name || 'Option')}">`);
          lines.push(`              <description>${escapeXml(opt.description || '')}</description>`);
          if (opt.image) {
            lines.push(`              <image path="${escapeXml(normFomodSource(opt.image))}" />`);
          }
          const optFiles = Array.isArray(opt.files) ? opt.files.filter((f) => f?.source) : [];
          if (optFiles.length > 0) {
            lines.push('              <files>');
            for (const f of optFiles) {
              const tag = f.type === 'file' ? 'file' : 'folder';
              const src = escapeXml(normFomodSource(f.source));
              const dst = escapeXml(normFomodSource(f.destination || ''));
              const prio = Number.isFinite(Number(f.priority)) ? Number(f.priority) : 0;
              lines.push(`                <${tag} source="${src}" destination="${dst}" priority="${prio}" />`);
            }
            lines.push('              </files>');
          }
          lines.push('              <typeDescriptor>');
          lines.push(`                <type name="${pType}" />`);
          lines.push('              </typeDescriptor>');
          lines.push('            </plugin>');
        }
        lines.push('          </plugins>');
        lines.push('        </group>');
      }
      lines.push('      </optionalFileGroups>');
      lines.push('    </installStep>');
    }
    lines.push('  </installSteps>');
  }

  lines.push('</config>');
  lines.push('');
  return lines.join('\r\n');
}

/**
 * Validates a FOMOD ModuleConfig.xml string against archive entries.
 * Catches malformed structure, invalid group types, and missing source folders/files.
 */
export function validateFomodXml(xmlText, archivePathSetLower) {
  const issues = [];
  if (!xmlText || !xmlText.trim()) {
    issues.push({
      code: 'FOMOD_EMPTY',
      severity: 'error',
      category: 'FOMOD',
      title: 'FOMOD ModuleConfig.xml is empty',
      detail: 'Vortex cannot run an empty ModuleConfig.xml.',
    });
    return issues;
  }

  if (!/<config[\s>]/i.test(xmlText) || !/<\/config>/i.test(xmlText)) {
    issues.push({
      code: 'FOMOD_MISSING_ROOT',
      severity: 'error',
      category: 'FOMOD',
      title: 'FOMOD XML missing <config> root element',
      detail: 'ModuleConfig.xml must have an opening <config> and closing </config> tag.',
    });
  }

  if (!/<moduleName>[\s\S]*?<\/moduleName>/i.test(xmlText)) {
    issues.push({
      code: 'FOMOD_MISSING_MODULENAME',
      severity: 'warning',
      category: 'FOMOD',
      title: 'FOMOD missing <moduleName>',
      detail: 'Adding <moduleName> ensures Vortex displays your mod name cleanly in the FOMOD wizard title bar.',
    });
  }

  // Validate group types
  const groupTypeRegex = /<group\b[^>]*\btype="([^"]+)"/gi;
  let gm;
  while ((gm = groupTypeRegex.exec(xmlText)) !== null) {
    if (!VALID_GROUP_TYPES.has(gm[1])) {
      issues.push({
        code: 'FOMOD_INVALID_GROUP_TYPE',
        severity: 'error',
        category: 'FOMOD',
        title: `Invalid FOMOD group type: "${gm[1]}"`,
        detail: `Valid types are: ${Array.from(VALID_GROUP_TYPES).join(', ')}.`,
      });
    }
  }

  // Validate referenced <file source="..."> and <folder source="...">
  const refRegex = /<(file|folder)\b[^>]*\bsource="([^"]+)"/gi;
  let rm;
  let refCount = 0;
  let missingCount = 0;

  while ((rm = refRegex.exec(xmlText)) !== null) {
    refCount++;
    const kind = rm[1].toLowerCase();
    const rawSource = rm[2].replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
    if (!rawSource) continue;

    let exists = false;
    if (kind === 'file') {
      exists = archivePathSetLower.has(rawSource);
    } else {
      const prefix = rawSource + '/';
      for (const p of archivePathSetLower) {
        if (p === rawSource || p.startsWith(prefix)) {
          exists = true;
          break;
        }
      }
    }

    if (!exists) {
      missingCount++;
      issues.push({
        code: 'FOMOD_MISSING_SOURCE',
        severity: 'error',
        category: 'FOMOD',
        title: `FOMOD references missing ${kind}: "${rm[2]}"`,
        detail: `No matching ${kind} exists in the packaged archive for source="${rm[2]}". Vortex will fail or install nothing for this option.`,
      });
    }
  }

  if (issues.filter((i) => i.severity === 'error').length === 0) {
    issues.push({
      code: 'FOMOD_VALID',
      severity: 'pass',
      category: 'FOMOD',
      title: 'FOMOD ModuleConfig.xml validated',
      detail: `Checked structure and ${refCount} file/folder source reference(s) with 0 missing paths.`,
    });
  } else if (missingCount > 0) {
    // Already reported individually
  }

  return issues;
}
