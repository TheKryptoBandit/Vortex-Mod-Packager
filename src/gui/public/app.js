const $ = (id) => document.getElementById(id);

const state = {
  profiles: [],
  localExtensions: [],
  lastAnalysis: null,
  lastBuiltPath: null,
  fomod: {
    enabled: false,
    moduleName: '',
    moduleImage: '',
    requiredFiles: [],
    steps: [],
  },
};

function showToast(msg, isError = false) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.toggle('error', isError);
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 3800);
}

function fmtSize(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function escapeHtml(s = '') {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function api(url, body = null) {
  const res = await fetch(url, body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  } : undefined);
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.data = data;
    throw err;
  }
  return data;
}

function collectConfig() {
  const reqLines = $('modRequirements').value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    sourceDir: $('sourceDir').value.trim(),
    gameProfile: $('gameProfile').value,
    name: $('modName').value.trim() || 'MyMod',
    version: $('modVersion').value.trim() || '1.0.0',
    author: $('modAuthor').value.trim(),
    license: $('modLicense').value.trim(),
    website: $('modWebsite').value.trim(),
    description: $('modDescription').value.trim(),
    requirements: reqLines,
    outputDir: $('outputDir').value.trim(),
    outputPattern: $('outputPattern').value.trim() || '{safeName}-v{version}-Vortex.zip',
    targetSubdir: $('targetSubdir').value.trim(),
    preserveEmptyDirs: $('preserveEmptyDirs').checked,
    includeReadme: $('includeReadme').checked,
    includeChangelog: $('includeChangelog').checked,
    allowProtected: $('allowProtected').checked,
    fomod: {
      ...state.fomod,
      enabled: $('fomodEnabled').checked,
      moduleName: $('fomodModuleName').value.trim() || $('modName').value.trim() || 'My Mod',
      moduleImage: $('fomodBanner').value.trim(),
    },
  };
}

function applyManifest(m) {
  if (m.sourceDir) $('sourceDir').value = m.sourceDir;
  if (m.gameProfile) $('gameProfile').value = m.gameProfile;
  if (m.name) $('modName').value = m.name;
  if (m.version) $('modVersion').value = m.version;
  if (m.author !== undefined) $('modAuthor').value = m.author;
  if (m.license !== undefined) $('modLicense').value = m.license;
  if (m.website !== undefined) $('modWebsite').value = m.website;
  if (m.description !== undefined) $('modDescription').value = m.description;
  if (Array.isArray(m.requirements)) $('modRequirements').value = m.requirements.join('\n');
  if (m.outputDir) $('outputDir').value = m.outputDir;
  if (m.outputPattern) $('outputPattern').value = m.outputPattern;
  if (m.targetSubdir !== undefined) $('targetSubdir').value = m.targetSubdir;
  $('preserveEmptyDirs').checked = m.preserveEmptyDirs !== false;
  $('includeReadme').checked = m.includeReadme !== false;
  $('includeChangelog').checked = Boolean(m.includeChangelog);
  $('allowProtected').checked = Boolean(m.allowProtected);

  if (m.fomod) {
    state.fomod = {
      enabled: Boolean(m.fomod.enabled),
      moduleName: m.fomod.moduleName || '',
      moduleImage: m.fomod.moduleImage || '',
      requiredFiles: m.fomod.requiredFiles || [],
      steps: m.fomod.steps || [],
    };
    $('fomodEnabled').checked = state.fomod.enabled;
    $('fomodModuleName').value = state.fomod.moduleName;
    $('fomodBanner').value = state.fomod.moduleImage;
    renderFomodBuilder();
  }
  updateProfileDescription();
}

function updateProfileDescription() {
  const p = state.profiles.find((x) => x.id === $('gameProfile').value);
  $('profileDesc').textContent = p ? `${p.description} (Default path: ${p.defaultModPath})` : '';
}

function renderAnalysis(data) {
  state.lastAnalysis = data;

  // Pill + Layout Actions
  const pill = $('detectedPill');
  pill.textContent = data.plan.detectedLabel;
  pill.className = 'pill ' + (data.validation.ok ? 'pill-pass' : '');

  const actionsEl = $('layoutActions');
  if (data.plan.actions.length > 0) {
    actionsEl.innerHTML = '<strong>Auto-Layout Adjustments:</strong><ul>' +
      data.plan.actions.map((a) => `<li>${escapeHtml(a)}</li>`).join('') + '</ul>';
    actionsEl.classList.remove('hidden');
  } else {
    actionsEl.classList.add('hidden');
  }

  // Layout Table
  const tbody = $('layoutTableBody');
  tbody.innerHTML = data.plan.files.map((f) => {
    const tags = [
      f.generated ? '<span class="tag-gen">GENERATED</span>' : '',
      f.protection?.isProtected ? '<span class="tag-tos">ToS / COPYRIGHT</span>' : '',
    ].join('');
    return `<tr>
      <td><code>${escapeHtml(f.archivePath)}</code>${tags}</td>
      <td>${escapeHtml(f.generated ? (f.reason || 'Generated') : (f.sourceRelPath || ''))}</td>
      <td>${fmtSize(f.size)}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="3" class="empty-cell">No files found.</td></tr>';

  // Validation Badge + List
  const v = data.validation;
  const badge = $('badgeValidation');
  if (v.errorCount > 0) {
    badge.textContent = `${v.errorCount} ERR`;
    badge.className = 'badge badge-error';
  } else if (v.warningCount > 0) {
    badge.textContent = `${v.warningCount} WARN`;
    badge.className = 'badge badge-warn';
  } else {
    badge.textContent = 'PASS';
    badge.className = 'badge badge-pass';
  }

  const sumEl = $('validationSummary');
  sumEl.textContent = v.ok
    ? `Ready to package — 0 errors, ${v.warningCount} warning(s), ${v.passCount} check(s) passed.`
    : `Blocked — ${v.errorCount} error(s) and ${v.warningCount} warning(s) must be resolved before publishing.`;
  sumEl.className = 'summary-bar ' + (v.ok ? 'pass' : 'fail');

  $('issuesList').innerHTML = v.issues.map((i) => `
    <div class="issue ${i.severity}">
      <div class="issue-head">
        <span>${escapeHtml(i.title)}</span>
        <span class="issue-cat">${escapeHtml(i.category)} &bull; ${i.severity.toUpperCase()}</span>
      </div>
      <div class="issue-detail">${escapeHtml(i.detail || '')}</div>
    </div>
  `).join('');

  // Simulation panel
  const sim = data.simulation;
  $('simInstaller').textContent = sim.installerName;
  $('simModType').textContent = sim.modType;
  $('simTarget').textContent = sim.targetPath;

  $('deployTableBody').innerHTML = sim.deployedPaths.map((p) =>
    `<tr><td><code>${escapeHtml(p)}</code></td></tr>`
  ).join('') || '<tr><td class="empty-cell">No files deployed.</td></tr>';

  // FOMOD XML Preview
  if (data.fomodPreview?.moduleConfigXml) {
    $('fomodXmlPreview').textContent = data.fomodPreview.moduleConfigXml;
  } else {
    $('fomodXmlPreview').textContent = 'Enable FOMOD to generate and preview fomod/ModuleConfig.xml…';
  }
}

async function runAnalyze() {
  const cfg = collectConfig();
  if (!cfg.sourceDir) {
    showToast('Select or drop a mod source folder or .zip first.', true);
    return null;
  }
  try {
    const data = await api('/api/analyze', cfg);
    renderAnalysis(data);
    return data;
  } catch (err) {
    showToast(err.message, true);
    return null;
  }
}

async function runBuild() {
  const cfg = collectConfig();
  if (!cfg.sourceDir) {
    showToast('Select or drop a mod source folder first.', true);
    return;
  }
  try {
    const data = await api('/api/build', cfg);
    renderAnalysis(data);
    state.lastBuiltPath = data.build.path;
    $('buildResultText').innerHTML = `<strong>Built successfully:</strong> <code>${escapeHtml(data.build.path)}</code> (${fmtSize(data.build.size)}, ${data.build.entryCount} ZIP entries)`;
    $('buildResultBox').classList.remove('hidden');
    showToast(`Built ${data.releaseFilename}!`);
    switchTab('release');
  } catch (err) {
    if (err.data?.validation) {
      await runAnalyze();
      switchTab('validate');
    }
    showToast(err.message, true);
  }
}

function switchTab(tabId) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tabId));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabId}`));
}

// ---------- FOMOD Builder UI ----------
function renderFomodBuilder() {
  const reqContainer = $('requiredFilesList');
  reqContainer.innerHTML = state.fomod.requiredFiles.length === 0
    ? '<small class="hint">No required core files configured.</small>'
    : state.fomod.requiredFiles.map((rf, idx) => `
      <div class="builder-box">
        <div class="builder-box-head">
          <select data-req-type="${idx}" style="width:100px">
            <option value="folder" ${rf.type !== 'file' ? 'selected' : ''}>Folder</option>
            <option value="file" ${rf.type === 'file' ? 'selected' : ''}>File</option>
          </select>
          <input type="text" data-req-src="${idx}" value="${escapeHtml(rf.source)}" placeholder="Source path in archive (e.g. Core)" />
          <input type="text" data-req-dst="${idx}" value="${escapeHtml(rf.destination || '')}" placeholder="Dest (blank = root)" />
          <button class="btn btn-sm btn-danger" data-req-del="${idx}">✕</button>
        </div>
      </div>
    `).join('');

  const stepsContainer = $('fomodStepsList');
  stepsContainer.innerHTML = state.fomod.steps.length === 0
    ? '<small class="hint">Click "+ Add Step" or "Auto-Fill from Top Folders" to build your FOMOD wizard.</small>'
    : state.fomod.steps.map((step, sIdx) => `
      <div class="builder-box">
        <div class="builder-box-head">
          <input type="text" data-step-name="${sIdx}" value="${escapeHtml(step.name)}" placeholder="Step Name (e.g. Main Edition)" />
          <button class="btn btn-sm btn-secondary" data-add-group="${sIdx}">+ Group</button>
          <button class="btn btn-sm btn-danger" data-del-step="${sIdx}">✕</button>
        </div>
        <div class="builder-sub">
          ${(step.groups || []).map((grp, gIdx) => `
            <div class="builder-box">
              <div class="builder-box-head">
                <input type="text" data-grp-name="${sIdx}:${gIdx}" value="${escapeHtml(grp.name)}" placeholder="Group Name" />
                <select data-grp-type="${sIdx}:${gIdx}" style="width:170px">
                  ${['SelectExactlyOne', 'SelectAny', 'SelectAtLeastOne', 'SelectAtMostOne', 'SelectAll'].map((t) =>
                    `<option value="${t}" ${grp.type === t ? 'selected' : ''}>${t}</option>`
                  ).join('')}
                </select>
                <button class="btn btn-sm btn-secondary" data-add-opt="${sIdx}:${gIdx}">+ Option</button>
                <button class="btn btn-sm btn-danger" data-del-grp="${sIdx}:${gIdx}">✕</button>
              </div>
              <div class="builder-sub">
                ${(grp.options || []).map((opt, oIdx) => {
                  const firstFile = (opt.files && opt.files[0]) || { type: 'folder', source: '', destination: '' };
                  return `
                  <div class="builder-box">
                    <div class="builder-box-head">
                      <input type="text" data-opt-name="${sIdx}:${gIdx}:${oIdx}" value="${escapeHtml(opt.name)}" placeholder="Option Name" />
                      <select data-opt-ptype="${sIdx}:${gIdx}:${oIdx}" style="width:140px">
                        ${['Recommended', 'Optional', 'Required', 'CouldBeUsable', 'NotUsable'].map((t) =>
                          `<option value="${t}" ${opt.pluginType === t ? 'selected' : ''}>${t}</option>`
                        ).join('')}
                      </select>
                      <button class="btn btn-sm btn-danger" data-del-opt="${sIdx}:${gIdx}:${oIdx}">✕</button>
                    </div>
                    <input type="text" data-opt-desc="${sIdx}:${gIdx}:${oIdx}" value="${escapeHtml(opt.description || '')}" placeholder="Option description shown to users in Vortex" style="margin-bottom:6px" />
                    <div class="input-group">
                      <select data-opt-ftype="${sIdx}:${gIdx}:${oIdx}" style="width:95px">
                        <option value="folder" ${firstFile.type !== 'file' ? 'selected' : ''}>Folder</option>
                        <option value="file" ${firstFile.type === 'file' ? 'selected' : ''}>File</option>
                      </select>
                      <input type="text" data-opt-src="${sIdx}:${gIdx}:${oIdx}" value="${escapeHtml(firstFile.source || '')}" placeholder="Source path in archive" />
                      <input type="text" data-opt-dst="${sIdx}:${gIdx}:${oIdx}" value="${escapeHtml(firstFile.destination || '')}" placeholder="Deploy dest (optional)" />
                    </div>
                  </div>`;
                }).join('')}
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `).join('');

  bindFomodEvents();
}

function bindFomodEvents() {
  document.querySelectorAll('[data-req-type]').forEach((el) => el.onchange = () => { state.fomod.requiredFiles[+el.dataset.reqType].type = el.value; });
  document.querySelectorAll('[data-req-src]').forEach((el) => el.oninput = () => { state.fomod.requiredFiles[+el.dataset.reqSrc].source = el.value; });
  document.querySelectorAll('[data-req-dst]').forEach((el) => el.oninput = () => { state.fomod.requiredFiles[+el.dataset.reqDst].destination = el.value; });
  document.querySelectorAll('[data-req-del]').forEach((el) => el.onclick = () => { state.fomod.requiredFiles.splice(+el.dataset.reqDel, 1); renderFomodBuilder(); });

  document.querySelectorAll('[data-step-name]').forEach((el) => el.oninput = () => { state.fomod.steps[+el.dataset.stepName].name = el.value; });
  document.querySelectorAll('[data-del-step]').forEach((el) => el.onclick = () => { state.fomod.steps.splice(+el.dataset.delStep, 1); renderFomodBuilder(); });
  document.querySelectorAll('[data-add-group]').forEach((el) => el.onclick = () => {
    state.fomod.steps[+el.dataset.addGroup].groups.push({ name: 'Options', type: 'SelectExactlyOne', options: [] });
    renderFomodBuilder();
  });

  document.querySelectorAll('[data-grp-name]').forEach((el) => el.oninput = () => {
    const [s, g] = el.dataset.grpName.split(':').map(Number);
    state.fomod.steps[s].groups[g].name = el.value;
  });
  document.querySelectorAll('[data-grp-type]').forEach((el) => el.onchange = () => {
    const [s, g] = el.dataset.grpType.split(':').map(Number);
    state.fomod.steps[s].groups[g].type = el.value;
  });
  document.querySelectorAll('[data-del-grp]').forEach((el) => el.onclick = () => {
    const [s, g] = el.dataset.delGrp.split(':').map(Number);
    state.fomod.steps[s].groups.splice(g, 1);
    renderFomodBuilder();
  });
  document.querySelectorAll('[data-add-opt]').forEach((el) => el.onclick = () => {
    const [s, g] = el.dataset.addOpt.split(':').map(Number);
    state.fomod.steps[s].groups[g].options.push({
      name: 'Option',
      description: '',
      pluginType: 'Optional',
      files: [{ type: 'folder', source: '', destination: '' }],
    });
    renderFomodBuilder();
  });

  const bindOpt = (attr, setter) => {
    document.querySelectorAll(`[${attr}]`).forEach((el) => {
      const handler = () => {
        const [s, g, o] = el.getAttribute(attr).split(':').map(Number);
        const opt = state.fomod.steps[s].groups[g].options[o];
        if (!opt.files || !opt.files[0]) opt.files = [{ type: 'folder', source: '', destination: '' }];
        setter(opt, el.value);
      };
      el.oninput = handler;
      el.onchange = handler;
    });
  };
  bindOpt('data-opt-name', (o, v) => { o.name = v; });
  bindOpt('data-opt-ptype', (o, v) => { o.pluginType = v; });
  bindOpt('data-opt-desc', (o, v) => { o.description = v; });
  bindOpt('data-opt-ftype', (o, v) => { o.files[0].type = v; });
  bindOpt('data-opt-src', (o, v) => { o.files[0].source = v; });
  bindOpt('data-opt-dst', (o, v) => { o.files[0].destination = v; });

  document.querySelectorAll('[data-del-opt]').forEach((el) => el.onclick = () => {
    const [s, g, o] = el.dataset.delOpt.split(':').map(Number);
    state.fomod.steps[s].groups[g].options.splice(o, 1);
    renderFomodBuilder();
  });
}

// ---------- Drag & Drop Folder/File Handling ----------
async function traverseEntry(entry, prefix = '') {
  if (entry.isFile) {
    const file = await new Promise((res, rej) => entry.file(res, rej));
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return [{ relPath: prefix + file.name, name: file.name, base64: btoa(binary) }];
  }
  if (entry.isDirectory) {
    const reader = entry.createReader();
    const entries = await new Promise((res, rej) => {
      const all = [];
      const readMore = () => reader.readEntries((batch) => {
        if (!batch.length) res(all);
        else { all.push(...batch); readMore(); }
      }, rej);
      readMore();
    });
    const out = [];
    for (const child of entries) {
      out.push(...await traverseEntry(child, prefix + entry.name + '/'));
    }
    return out;
  }
  return [];
}

function initDropZone() {
  const dz = $('dropZone');
  dz.onclick = () => $('btnPickFolder').click();
  dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('drag-over'); };
  dz.ondragleave = () => dz.classList.remove('drag-over');
  dz.ondrop = async (e) => {
    e.preventDefault();
    dz.classList.remove('drag-over');
    const items = Array.from(e.dataTransfer.items || []);
    const collected = [];
    let rootName = 'DroppedMod';

    for (const item of items) {
      const entry = item.webkitGetAsEntry?.();
      if (entry) {
        if (collected.length === 0) rootName = entry.name.replace(/\.[^.]+$/, '');
        collected.push(...await traverseEntry(entry, ''));
      }
    }
    if (collected.length === 0) return;

    showToast(`Loading ${collected.length} dropped file(s)…`);
    try {
      const res = await api('/api/upload-drop', { rootName, files: collected });
      $('sourceDir').value = res.sourceDir;
      if (!$('modName').value.trim()) $('modName').value = rootName;
      await runAnalyze();
      showToast(`Loaded ${res.fileCount} dropped file(s).`);
    } catch (err) {
      showToast(err.message, true);
    }
  };
}

// ---------- Boot ----------
async function init() {
  const { profiles, localExtensions, defaultOutDir } = await api('/api/profiles');
  state.profiles = profiles;
  state.localExtensions = localExtensions;

  $('gameProfile').innerHTML = profiles.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
  $('outputDir').value = defaultOutDir;
  updateProfileDescription();

  $('localExtensionsList').innerHTML = localExtensions.length === 0
    ? '<small class="hint">No local Vortex extensions detected in %APPDATA%\\Vortex\\plugins.</small>'
    : localExtensions.map((ext) => `
      <div class="ext-item">
        <strong>${escapeHtml(ext.name)} <span class="badge">v${escapeHtml(ext.version)}</span></strong>
        <small>gameId: <code>${escapeHtml(ext.gameId || 'n/a')}</code> &bull; modPath: <code>${escapeHtml(ext.modPath || 'n/a')}</code> &bull; rootFolders: <code>${escapeHtml((ext.rootFolders || []).join(', ') || 'none')}</code></small>
      </div>
    `).join('');

  // Tab bindings
  document.querySelectorAll('.tab').forEach((t) => {
    t.onclick = () => switchTab(t.dataset.tab);
  });

  $('gameProfile').onchange = () => { updateProfileDescription(); if ($('sourceDir').value.trim()) runAnalyze(); };
  $('btnAnalyze').onclick = runAnalyze;
  $('btnBuild').onclick = runBuild;
  $('btnRefreshFomod').onclick = runAnalyze;
  $('btnRevealOutput').onclick = () => state.lastBuiltPath && api('/api/reveal', { path: state.lastBuiltPath });

  $('btnPickFolder').onclick = async () => {
    try {
      const { path: p } = await api('/api/pick-path', { mode: 'folder' });
      if (p) {
        $('sourceDir').value = p;
        const base = p.split(/[\\/]/).filter(Boolean).pop();
        if (base) $('modName').value = base;
        await runAnalyze();
      }
    } catch (err) { showToast(err.message, true); }
  };

  $('btnPickFile').onclick = async () => {
    try {
      const { path: p } = await api('/api/pick-path', { mode: 'file' });
      if (p) {
        if (p.toLowerCase().endsWith('.json')) {
          const { manifest } = await api('/api/manifest/load', { manifestPath: p });
          applyManifest(manifest);
          showToast('Loaded manifest!');
          await runAnalyze();
        } else {
          $('sourceDir').value = p;
          const base = p.split(/[\\/]/).pop().replace(/\.zip$/i, '');
          if (base) $('modName').value = base;
          await runAnalyze();
        }
      }
    } catch (err) { showToast(err.message, true); }
  };

  $('btnPickOut').onclick = async () => {
    try {
      const { path: p } = await api('/api/pick-path', { mode: 'folder' });
      if (p) $('outputDir').value = p;
    } catch (err) { showToast(err.message, true); }
  };

  $('btnSaveManifest').onclick = async () => {
    const cfg = collectConfig();
    if (!cfg.sourceDir) return showToast('Select a source directory first.', true);
    try {
      const res = await api('/api/manifest/save', { sourceDir: cfg.sourceDir, manifest: cfg });
      showToast(`Saved ${res.path}`);
    } catch (err) { showToast(err.message, true); }
  };

  $('btnLoadManifest').onclick = async () => {
    try {
      const { path: p } = await api('/api/pick-path', { mode: 'file' });
      if (!p) return;
      const { manifest } = await api('/api/manifest/load', { manifestPath: p });
      applyManifest(manifest);
      showToast('Manifest loaded!');
      if ($('sourceDir').value.trim()) await runAnalyze();
    } catch (err) { showToast(err.message, true); }
  };

  // FOMOD builder buttons
  $('btnAddRequired').onclick = () => {
    state.fomod.requiredFiles.push({ type: 'folder', source: '', destination: '' });
    renderFomodBuilder();
  };
  $('btnAddStep').onclick = () => {
    state.fomod.steps.push({
      name: `Step ${state.fomod.steps.length + 1}`,
      groups: [{ name: 'Choose Option', type: 'SelectExactlyOne', options: [] }],
    });
    renderFomodBuilder();
  };
  $('btnAutoFomodFromDirs').onclick = () => {
    if (!state.lastAnalysis) return showToast('Analyze a source folder first.', true);
    const tops = [...new Set(
      state.lastAnalysis.plan.files
        .filter((f) => !f.generated && f.sourceRelPath && f.sourceRelPath.includes('/'))
        .map((f) => f.sourceRelPath.split('/')[0])
    )].filter((d) => d.toLowerCase() !== 'fomod');

    if (tops.length === 0) return showToast('No subfolders found to auto-populate FOMOD options.', true);
    $('fomodEnabled').checked = true;
    state.fomod.enabled = true;
    state.fomod.steps = [{
      name: 'Choose Variant',
      groups: [{
        name: 'Select Version',
        type: 'SelectExactlyOne',
        options: tops.map((dir, i) => ({
          name: dir,
          description: `Installs files from "${dir}/"`,
          pluginType: i === 0 ? 'Recommended' : 'Optional',
          files: [{ type: 'folder', source: dir, destination: '' }],
        })),
      }],
    }];
    renderFomodBuilder();
    runAnalyze();
    showToast(`Created FOMOD options from ${tops.length} folder(s)!`);
  };

  renderFomodBuilder();
  initDropZone();
}

init().catch((err) => showToast(err.message, true));
