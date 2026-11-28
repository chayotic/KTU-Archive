import { buildCatalog } from '../archive/catalog.js';
import { selectionPath } from '../archive/paths.js';
import { fetchCatalog, fetchNotes, fetchPapers } from '../../services/archive.js';
import { readPapersPrefetch } from './cache.js';
import { createZip } from './zip.js';

const MONTH_PATTERN =
  /\b(JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUN(?:E)?|JUL(?:Y)?|AUG(?:UST)?|SEP(?:TEMBER)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)\s*(\d{4})\b/i;

function paperMeta(title) {
  const value = (title ?? '').trim();
  if (!value) return { primary: 'Question Paper', tags: [] };

  const tags = [];
  const remainder = value
    .replace(/\(([^)]*)\)/g, (_, tag) => {
      const cleaned = tag.trim();
      if (cleaned) tags.push(`(${cleaned})`);
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .replace(/^[,;:\-–—\s]+|[,;:\-–—\s]+$/g, '')
    .trim();

  if (!remainder && tags.length === 1 && tags[0].toUpperCase() === '(MOD)') {
    return { primary: 'MODEL PAPER', tags: [] };
  }

  const match = remainder.match(MONTH_PATTERN);
  const primary = match ? `${match[1].toUpperCase()} ${match[2]}` : remainder;

  return {
    primary: primary || (tags.length === 0 ? 'Question Paper' : ''),
    tags,
  };
}

function createPaper(paper, kind, code, index, subjectName, semester) {
  const notes = kind === 'notes';
  const meta = notes
    ? {
        primary: cleanNotesTitle(paper.title, paper.module_number, code),
        tags: [],
      }
    : paperMeta(paper.title);
  const described = [meta.primary, ...meta.tags].filter(Boolean).join(' ') || 'item';

  const item = document.createElement('li');
  item.className = 'md3-paper';

  if (notes) item.classList.add('md3-paper--notes');

  const check = document.createElement('div');
  check.className = 'beer md3-paper__check';

  const labelElement = document.createElement('label');
  labelElement.className = 'checkbox';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.value = paper.url;
  input.dataset.paperSelect = '';
  input.dataset.downloadName = notes
    ? `${safeFileName(`${code}-${meta.primary || `Module ${paper.module_number}`}`)}.pdf`
    : fileName(paper.url, index);
  input.setAttribute('aria-label', `Select ${described}`);

  const mark = document.createElement('span');
  labelElement.append(input, mark);
  check.append(labelElement);

  const info = document.createElement('span');
  info.className = 'md3-paper__meta';

  if (meta.primary) {
    const date = document.createElement('span');
    date.className = 'md3-paper__date';
    date.textContent = meta.primary;
    info.append(date);
  }

  if (meta.tags.length > 0) {
    const tags = document.createElement('span');
    tags.className = 'md3-paper__tags';

    meta.tags.forEach((tag) => {
      const tagElement = document.createElement('span');
      tagElement.className = 'md3-paper__tag';
      tagElement.textContent = tag;
      tags.append(tagElement);
    });

    info.append(tags);
  }

  item.append(check, info);

  const moduleNumber = notes
    ? String(paper.module_number ?? '').match(/\d+/)?.[0]
    : null;

  if (moduleNumber) {
    const moduleLabel = document.createElement('span');
    moduleLabel.className = 'md3-paper__module';
    moduleLabel.textContent = `M${moduleNumber}`;
    item.append(moduleLabel);
  }

  const preview = document.createElement('button');
  preview.type = 'button';
  preview.className = 'material-symbols-outlined md3-paper__preview';
  preview.textContent = 'visibility';
  preview.setAttribute('aria-label', `Preview ${described}`);
  preview.addEventListener('click', (event) => {
    event.stopPropagation();
    document.dispatchEvent(
      new CustomEvent('paperspreview', {
        bubbles: true,
        detail: {
          url: paper.url,
          title: described,
          code,
          semester,
          subjectName,
          kind: notes ? 'notes' : 'pyq',
        },
      }),
    );
  });
  item.append(preview);

  item.addEventListener('click', (event) => {
    const target = event.target;
    if (target instanceof Element && target.closest('input, label, a, button')) return;
    input.click();
  });

  return item;
}

function createEmpty(message) {
  const empty = document.createElement('div');
  empty.className = 'md3-paper-empty';
  empty.textContent = message;
  return empty;
}

function setPaperProgress(item, state) {
  if (!item) return null;
  const preview = item.querySelector('.md3-paper__preview');
  if (!preview) return null;

  item.classList.toggle('is-downloading', state === 'loading');
  item.setAttribute('aria-busy', String(state === 'loading'));

  if (state === 'loading') {
    const wrap = document.createElement('span');
    wrap.className = 'beer md3-paper__progress';
    wrap.setAttribute('aria-hidden', 'true');

    const progress = document.createElement('progress');
    progress.className = 'circle wavy';
    progress.max = 100;
    progress.value = 0;
    progress.style.setProperty('--_value', '0');
    wrap.append(progress);
    preview.replaceChildren(wrap);
    return progress;
  }

  if (state === 'done') {
    const check = document.createElement('span');
    check.className = 'material-symbols-rounded md3-paper__done-icon';
    check.setAttribute('aria-hidden', 'true');
    check.textContent = 'check';
    preview.replaceChildren(check);
    return null;
  }

  preview.textContent = 'visibility';
  return null;
}

function updatePaperProgress(progress, received, total, startedAt) {
  if (!progress) return;
  const elapsed = performance.now() - startedAt;
  const estimated = Math.min(95, 100 * (1 - Math.exp(-elapsed / 700)));
  const percent = total > 0 ? Math.min((received / total) * 100, 100) : estimated;
  paintPaperProgress(progress, percent);
}

function paintPaperProgress(progress, percent) {
  if (!progress) return;
  const value = Math.max(0, Math.min(Math.round(percent), 100));
  progress.value = value;
  progress.style.setProperty('--_value', String(value));
}

function cleanNotesTitle(title, moduleNumber, code) {
  const value = (title ?? '').replace(/^M\d+[\s-]*/i, '').trim();
  return value || (moduleNumber != null ? `Module ${moduleNumber}` : '') || code || '';
}

function safeFileName(name) {
  return name.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim() || 'notes';
}

function fileName(url, index) {
  try {
    const segment = new URL(url).pathname.split('/').filter(Boolean).pop();
    if (segment) return decodeURIComponent(segment);
  } catch {}
  return `paper-${index + 1}.pdf`;
}

function triggerDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function fetchBlob(url, onProgress) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(String(response.status));
  if (!response.body || !onProgress) return response.blob();

  const lengthHeader = Number(response.headers.get('content-length'));
  const total = Number.isFinite(lengthHeader) && lengthHeader > 0 ? lengthHeader : 0;
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    onProgress(received, total);
  }

  return new Blob(chunks, { type: response.headers.get('content-type') || '' });
}

export function mountPapers(root = document) {
  const view = root.querySelector('[data-papers]');
  if (!view) return null;

  const back = view.querySelector('.md3-page__back');
  const eyebrow = view.querySelector('[data-papers-eyebrow]');
  const title = view.querySelector('[data-papers-title]');
  const code = view.querySelector('[data-papers-code]');
  const card = view.querySelector('[data-papers-card]');
  const sectionTitle = view.querySelector('.md3-page__section-title');
  const actions = view.querySelector('[data-paper-actions]');
  const selectAllButton = view.querySelector('[data-paper-select-all]');
  const zipButton = view.querySelector('[data-paper-zip]');
  const download = view.querySelector('[data-paper-download]');
  const downloadLabel = view.querySelector('[data-paper-download-label]');

  if (
    !back ||
    !eyebrow ||
    !title ||
    !code ||
    !card ||
    !actions ||
    !selectAllButton ||
    !zipButton ||
    !download ||
    !downloadLabel
  ) {
    return null;
  }

  let zipMode = false;
  let busy = false;
  let activeCode = '';
  let activeSemester = '';
  let activeKind = 'pyq';
  let openToken = 0;
  let lastRenderedKey = '';
  let lastTitle = '';

  function trackDownload(zip, count) {
    if (typeof window.gtag !== 'function' || count <= 0) return;
    window.gtag('event', 'paper_download', {
      subject_code: activeCode,
      semester: activeSemester,
      kind: activeKind,
      zip_mode: zip,
      file_count: count,
    });
  }

  function paperInputs() {
    return [...card.querySelectorAll('[data-paper-select]')];
  }

  function selectedInputs() {
    return paperInputs().filter((input) => input.checked);
  }

  function updateDownloadLabel() {
    const total = selectedInputs().length;
    if (total === 0) {
      downloadLabel.textContent = 'Download';
      return;
    }
    downloadLabel.textContent = zipMode ? `Download as ZIP (${total})` : `Download (${total})`;
  }

  function updateSelection() {
    const inputs = paperInputs();
    const total = inputs.length;
    const selected = inputs.filter((input) => input.checked);

    inputs.forEach((input) => {
      input.closest('.md3-paper')?.classList.toggle('is-selected', input.checked);
    });

    selectAllButton.setAttribute(
      'aria-pressed',
      String(total > 0 && selected.length === total),
    );
    download.disabled = selected.length === 0 || busy;
    updateDownloadLabel();
  }

  function showActions(canSelect, canDownload) {
    actions.hidden = !canSelect;
    download.hidden = !canDownload;
  }

  card.addEventListener('change', (event) => {
    const target = event.target;
    if (target instanceof Element && target.matches('[data-paper-select]')) {
      updateSelection();
    }
  });

  selectAllButton.addEventListener('click', () => {
    const inputs = paperInputs();
    const allSelected = inputs.length > 0 && inputs.every((input) => input.checked);
    inputs.forEach((input) => {
      input.checked = !allSelected;
    });
    updateSelection();
  });

  zipButton.addEventListener('click', () => {
    zipMode = !zipMode;
    zipButton.setAttribute('aria-pressed', String(zipMode));
    updateDownloadLabel();
  });

  download.addEventListener('click', async () => {
    const selected = selectedInputs();
    if (selected.length === 0 || busy) return;

    busy = true;
    download.classList.add('is-loading');
    download.disabled = true;
    const asZip = zipMode;
    downloadLabel.textContent = asZip
      ? 'Preparing ZIP'
      : activeKind === 'notes'
        ? 'Preparing notes'
        : 'Preparing papers';

    const total = selected.length;
    let saved = 0;

    try {
      const rows = selected.map((input) => ({
        input,
        item: input.closest('.md3-paper'),
        progress: null,
        startedAt: 0,
      }));
      rows.forEach((row) => {
        row.progress = setPaperProgress(row.item, 'loading');
      });

      if (asZip) {
        const files = [];
        for (const [index, row] of rows.entries()) {
          try {
            row.startedAt = performance.now();
            const blob = await fetchBlob(row.input.value, (received, currentTotal) => {
              updatePaperProgress(row.progress, received, currentTotal, row.startedAt);
            });
            files.push({
              name: row.input.dataset.downloadName || fileName(row.input.value, index),
              data: new Uint8Array(await blob.arrayBuffer()),
            });
            paintPaperProgress(row.progress, 100);
            await delay(220);
            saved += 1;
            setPaperProgress(row.item, 'done');
          } catch {
            setPaperProgress(row.item, 'idle');
          }
        }
        if (files.length > 0) {
          const zipName = activeKind === 'notes' ? `${activeCode}-Notes.zip` : `${activeCode}.zip`;
          triggerDownload(createZip(files), zipName);
        }
      } else {
        for (const [index, row] of rows.entries()) {
          try {
            row.startedAt = performance.now();
            const blob = await fetchBlob(row.input.value, (received, currentTotal) => {
              updatePaperProgress(row.progress, received, currentTotal, row.startedAt);
            });
            triggerDownload(
              blob,
              row.input.dataset.downloadName || fileName(row.input.value, index),
            );
            paintPaperProgress(row.progress, 100);
            await delay(220);
            saved += 1;
            setPaperProgress(row.item, 'done');
          } catch {
            setPaperProgress(row.item, 'idle');
          }
          if (index < total - 1) await delay(400);
        }
      }
    } finally {
      if (saved > 0) trackDownload(asZip, saved);
      selected.forEach((input) => setPaperProgress(input.closest('.md3-paper'), 'idle'));
      busy = false;
      download.classList.remove('is-loading');
      updateSelection();
    }
  });

  back.addEventListener('click', (event) => {
    event.preventDefault();
    close();
  });

  function render(subjectName, items, kind) {
    const notes = kind === 'notes';
    const label = notes ? 'KTU Notes' : 'KTU Previous Year Question Papers';

    title.textContent = subjectName;
    if (sectionTitle) sectionTitle.textContent = notes ? 'Notes' : 'Question Papers';
    document.title =
      subjectName === activeCode
        ? `${activeCode} · ${label}`
        : `${subjectName} (${activeCode}) · ${label}`;
    lastTitle = document.title;

    const seen = new Set();
    const uniqueItems = (Array.isArray(items) ? items : []).filter((item) => {
      if (!item?.url || seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    });

    if (!items) {
      showActions(false, false);
      card.replaceChildren(createEmpty(notes ? 'Failed to fetch notes' : 'Failed to fetch papers'));
      return;
    }

    if (uniqueItems.length === 0) {
      showActions(false, false);
      card.replaceChildren(createEmpty(notes ? 'No notes found' : 'No papers found'));
      return;
    }

    const list = document.createElement('ul');
    list.className = 'md3-paper-list';
    uniqueItems.forEach((item, index) =>
      list.append(createPaper(item, kind, activeCode, index, subjectName, activeSemester)),
    );
    card.replaceChildren(list);
    lastRenderedKey = `${activeSemester}|${activeCode}|${activeKind}`;
    showActions(true, true);
    updateSelection();
  }

  function show(route, fromHistory = false) {
    const { semester, code: subjectCode, subjectName: routeName } = route;
    const notes = route.kind === 'notes';

    activeCode = subjectCode;
    activeSemester = semester;
    activeKind = notes ? 'notes' : 'pyq';

    if (
      fromHistory &&
      lastRenderedKey === `${semester}|${subjectCode}|${activeKind}` &&
      card.querySelector('.md3-paper-list')
    ) {
      document.documentElement.dataset.view = 'papers';
      document.title = lastTitle;
      window.scrollTo({ top: 0, left: 0 });
      return;
    }

    const token = ++openToken;

    back.href = selectionPath(semester, subjectCode, activeKind);
    eyebrow.textContent = `Semester ${semester}`;
    code.textContent = subjectCode;
    if (sectionTitle) sectionTitle.textContent = notes ? 'Notes' : 'Question Papers';
    zipMode = false;
    busy = false;
    zipButton.setAttribute('aria-pressed', 'false');
    download.classList.remove('is-loading');

    document.documentElement.dataset.view = 'papers';
    window.scrollTo({ top: 0, left: 0 });

    const prefetched = readPapersPrefetch(semester, subjectCode);
    if (prefetched && prefetched.kind === activeKind) {
      render(prefetched.subjectName ?? routeName ?? subjectCode, prefetched.items, activeKind);
      return;
    }

    showActions(false, false);
    card.replaceChildren(createEmpty(notes ? 'Loading notes' : 'Loading papers'));

    if (notes) {
      fetchNotes(subjectCode, semester)
        .then((rows) => {
          if (token !== openToken) return;
          render(routeName || rows?.[0]?.subject_name || subjectCode, rows, 'notes');
        })
        .catch(() => {
          if (token !== openToken) return;
          render(routeName || subjectCode, null, 'notes');
        });
      return;
    }

    Promise.allSettled([
      fetchCatalog(),
      fetchPapers(subjectCode, semester),
    ]).then(([catalogResult, papersResult]) => {
      if (token !== openToken) return;

      let catalog = [];
      if (catalogResult.status === 'fulfilled' && catalogResult.value) {
        try {
          catalog = buildCatalog(catalogResult.value);
        } catch {
          catalog = [];
        }
      }

      const semesterEntry = catalog.find((entry) => entry.value === semester) ?? null;
      const subjectEntry =
        semesterEntry?.subjects.find((entry) => entry.value === subjectCode) ?? null;

      const papers = papersResult.status === 'fulfilled' ? papersResult.value : null;
      const subjectName =
        subjectEntry?.label ?? papers?.[0]?.subject_name ?? routeName ?? subjectCode;

      render(subjectName, papers, 'pyq');
    });
  }

  function hide() {
    openToken += 1;
    lastRenderedKey = '';
    lastTitle = '';
    document.documentElement.dataset.view = '';
    document.title = 'KTU Archive';
    window.scrollTo({ top: 0, left: 0 });
  }

  function open(route) {
    if (!route) return;
    window.history.pushState({ ktuView: 'papers', route }, '', window.location.href);
    show(route);
  }

  function close() {
    if (window.history.state?.ktuView === 'papers') {
      window.history.back();
      return;
    }
    hide();
  }

  window.addEventListener('popstate', (event) => {
    if (event.state?.ktuView === 'papers') {
      show(event.state.route, true);
    } else if (!event.state?.ktuView) {
      hide();
    }
  });

  return { open };
}
