export function mountCreatorSheet() {
  const card = document.querySelector('[data-creator-card]');
  const sheet = document.querySelector('[data-creator-sheet]');
  const panel = sheet?.querySelector('[data-creator-sheet-panel]');
  const handle = sheet?.querySelector('[data-creator-sheet-handle]');
  const scrim = sheet?.querySelector('[data-creator-sheet-scrim]');
  const title = sheet?.querySelector('[data-creator-sheet-title]');

  if (!card || !sheet || !panel || !handle || !scrim || !title) return null;

  let startY = 0;
  let delta = 0;
  let dragging = false;
  let hideTimer = 0;

  function resetPanel() {
    panel.style.transition = '';
    panel.style.transform = '';
    delta = 0;
  }

  function open() {
    window.clearTimeout(hideTimer);
    sheet.hidden = false;
    document.documentElement.classList.add('md3-sheet-open');
    requestAnimationFrame(() => sheet.classList.add('is-open'));
    title.focus({ preventScroll: true });
  }

  function close() {
    if (sheet.hidden) return;
    sheet.classList.remove('is-open');
    resetPanel();
    document.documentElement.classList.remove('md3-sheet-open');
    hideTimer = window.setTimeout(() => {
      if (!sheet.classList.contains('is-open')) sheet.hidden = true;
    }, 250);
    card.focus({ preventScroll: true });
  }

  card.addEventListener('click', (event) => {
    event.preventDefault();
    open();
  });

  handle.addEventListener('pointerdown', (event) => {
    dragging = true;
    startY = event.clientY;
    panel.style.transition = 'none';
    handle.setPointerCapture(event.pointerId);
  });

  handle.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    delta = Math.max(0, event.clientY - startY);
    panel.style.transform = `translateY(${delta}px)`;
  });

  function endDrag() {
    if (!dragging) return;
    dragging = false;
    if (delta > 80) close();
    else resetPanel();
  }

  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);
  handle.addEventListener('click', close);
  scrim.addEventListener('click', close);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !sheet.hidden) close();
  });

  return { open, close };
}
