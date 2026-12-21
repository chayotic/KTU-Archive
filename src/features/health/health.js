import cookieShape from 'beercss/dist/cdn/sided-cookie7.svg';
import { fetchHealth } from '../../services/health.js';

const STATUS_LABELS = {
  operational: 'Online',
  warning: 'Warning',
  down: 'Offline',
};

const STATUS_STATES = {
  operational: 'online',
  warning: 'warning',
  down: 'offline',
};

function formatCheckedAt(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value ?? '');
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function createCard(label, state, meta, statusLabel) {
  const item = document.createElement('li');
  item.className = 'md3-health__item';
  item.dataset.state = state;

  const textWrap = document.createElement('span');
  textWrap.className = 'md3-health__text';

  const name = document.createElement('span');
  name.className = 'md3-health__name';
  name.textContent = label;
  textWrap.append(name);

  if (meta) {
    const metaElement = document.createElement('span');
    metaElement.className = 'md3-health__meta';
    metaElement.textContent = meta;
    textWrap.append(metaElement);
  }

  item.append(textWrap);

  if (statusLabel) {
    const status = document.createElement('span');
    status.className = 'md3-health__status';
    status.textContent = statusLabel;
    item.append(status);
  }

  const shape = document.createElement('span');
  shape.className = 'md3-status__shape';
  shape.setAttribute('aria-hidden', 'true');
  item.append(shape);

  return item;
}

function createService(service) {
  const label = STATUS_LABELS[service.status] || 'Warning';
  const name = service.name || service.id || 'Service';
  const latency =
    typeof service.latency_ms === 'number' ? `${service.latency_ms} ms` : 'No response time';

  return createCard(
    name,
    STATUS_STATES[service.status] || 'warning',
    `${latency} · Checked ${formatCheckedAt(service.checked_at)}`,
    label,
  );
}

export function mountHealth(root = document) {
  const list = root.querySelector('[data-health-list]');
  if (!list) return;

  list.style.setProperty('--md3-status-shape', `url("${cookieShape}")`);

  let checking = false;
  let timer = null;
  let lastPayload = null;

  function render(payload) {
    const fragment = document.createDocumentFragment();
    payload.services.forEach((service) => fragment.append(createService(service)));
    list.replaceChildren(fragment);
  }

  function payloadIsStale() {
    if (!lastPayload) return true;

    const checkedAt = new Date(lastPayload.checked_at).getTime();
    return Number.isNaN(checkedAt) || Date.now() - checkedAt >= 60000;
  }

  async function refresh() {
    if (checking) return;
    checking = true;

    if (list.children.length === 0) {
      list.replaceChildren(createCard('Checking services', 'warning', '', ''));
    }

    try {
      const payload = await fetchHealth();
      if (!Array.isArray(payload?.services)) throw new Error('Unexpected health response');

      lastPayload = payload;
      render(payload);
    } catch {
      if (!lastPayload) {
        list.replaceChildren(createCard('Failed to fetch health', 'offline', '', 'Offline'));
      }
    } finally {
      checking = false;
    }
  }

  function syncAutoRefresh() {
    const active = document.documentElement.dataset.view === 'health';

    if (active && !timer) {
      if (payloadIsStale()) refresh();
      timer = window.setInterval(refresh, 65000);
    } else if (!active && timer) {
      window.clearInterval(timer);
      timer = null;
    }
  }

  const observer = new MutationObserver(syncAutoRefresh);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-view'],
  });

  syncAutoRefresh();
  if (!timer) refresh();
}
