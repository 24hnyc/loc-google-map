const find = id => document.getElementById(id);
const settings = find('settings');
const provinceSelect = find('province-select');
const history = find('history');
const notice = find('notice');
const table = find('rows');
const displayNumber = new Intl.NumberFormat('vi-VN');
const displayDate = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
const statuses = {
  running: 'Đang tìm kiếm', stopping: 'Đang dừng', finished: 'Hoàn thành',
  stopped: 'Đã dừng', partial: 'Hoàn thành một phần', error: 'Có lỗi', interrupted: 'Bị gián đoạn'
};
const isActive = run => ['running', 'stopping'].includes(run?.status);
const normalize = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
const normalizeProvince = text => normalize(text).trim().replace(/^(?:tp\.?|thanh pho|tinh)\s+/, '').replace(/\s+/g, ' ');

let activeId;
let viewedId;
let viewedRun;
let queueOnly = false;
let submitting = false;
let lastTableKey;
let lastHistoryKey;
let countrySelected = false;
let scopeRunId;
let pageNumber = 1;
let pageTotal = 1;
const pageSize = 50;

async function api(path, payload) {
  const options = payload === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  };
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Không đọc được dữ liệu.');
  return body;
}

function showError(value = '') {
  notice.textContent = value;
  notice.hidden = !value;
}

function syncInputs() {
  const location = find('location').value.trim();
  const fromLink = /^https?:\/\//i.test(location);
  const country = /^(?:viet nam|vietnam|toan quoc|toan viet nam|ca nuoc)$/.test(normalize(location).replace(/\s+/g, ' '));
  const selectedProvince = [...provinceSelect.options].find(option =>
    option.value && normalizeProvince(option.value) === normalizeProvince(location)
  );
  const selected = country ? 'Việt Nam' : selectedProvince?.value || '';
  if (!selected && provinceSelect.value) find('by-ward').checked = false;
  if (provinceSelect.value !== selected) provinceSelect.value = selected;
  find('keywords').disabled = fromLink;
  settings.elements.zoom.disabled = fromLink;
  find('by-ward').disabled = fromLink;
  if (country && !countrySelected) find('by-ward').checked = true;
  countrySelected = country;
  find('keyword-help').textContent = fromLink
    ? 'Từ khóa và vùng nhìn được lấy từ link Maps.' : 'Một từ khóa mỗi dòng.';
  find('location-help').textContent = country
    ? 'Mặc định tìm theo từng xã/phường trên cả nước. Bỏ chọn để tìm theo 34 tỉnh/thành.'
    : 'Nhập tên địa bàn, tọa độ hoặc link tìm kiếm Google Maps. Nhập Việt Nam để tìm trên 34 tỉnh/thành.';
}

function buttons() {
  find('start').disabled = Boolean(activeId || submitting);
  find('stop').disabled = !activeId;
  find('resume').hidden = !['stopped', 'interrupted'].includes(viewedRun?.status) || !Number.isInteger(viewedRun?.completed);
  find('resume').disabled = Boolean(activeId || submitting);
}

function options(select, initial, entries, value = '') {
  const items = [new Option(initial, ''), ...entries.map(entry => new Option(entry.label, entry.value))];
  select.replaceChildren(...items);
  select.value = entries.some(entry => entry.value === value) ? value : '';
}

function setWardOptions() {
  const province = find('province-filter').value;
  const scoped = (viewedRun?.config.targets || []).filter(target => target.wardCode && target.provinceCode === province);
  const ward = find('ward-filter');
  options(ward, province ? 'Tất cả xã/phường' : 'Chọn tỉnh/thành trước', scoped.map(target => ({
    label: target.name, value: target.wardCode
  })), ward.value);
  ward.disabled = !scoped.length;
}

function syncScopes() {
  if (scopeRunId === viewedRun.id) return;
  scopeRunId = viewedRun.id;
  pageNumber = 1;
  const targets = viewedRun.config.targets || [];
  const subdivisions = new Map(targets.map(target => [target.provinceCode, target.province]));
  options(find('province-filter'), 'Tất cả tỉnh/thành',
    [...subdivisions].map(([value, label]) => ({ value, label })));
  setWardOptions();
  find('scope-filters').hidden = !subdivisions.size;
  find('scope-filters').open = false;
}

function td(row, value) {
  const node = row.insertCell();
  node.textContent = value;
  return node;
}

function renderTable() {
  const province = find('province-filter').value;
  const ward = find('ward-filter').value;
  const key = [viewedRun?.id, viewedRun?.completed, viewedRun?.results.length, viewedRun?.releasedIds.length,
    queueOnly, find('filter').value, province, ward, pageNumber].join('|');
  if (key === lastTableKey) return;
  lastTableKey = key;
  const query = normalize(find('filter').value.trim());
  const released = new Set(viewedRun?.releasedIds);
  const selected = new Set((viewedRun?.config.targets || []).filter(target =>
    (!province || target.provinceCode === province) && (!ward || target.wardCode === ward)
  ).map(target => target.id));
  const results = (viewedRun?.results || []).filter(item => (
    (!queueOnly || released.has(item.id)) &&
    (!province && !ward || item.scopeIds?.some(id => selected.has(id))) &&
    normalize([item.name, item.address, item.category].join(' ')).includes(query)
  )).sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0) || b.reviews - a.reviews);
  pageTotal = Math.max(1, Math.ceil(results.length / pageSize));
  pageNumber = Math.min(pageNumber, pageTotal);
  find('pages').hidden = !results.length;
  find('previous-page').disabled = pageNumber === 1;
  find('next-page').disabled = pageNumber === pageTotal;
  find('page-count').textContent = 'Trang ' + pageNumber + '/' + pageTotal + ' · ' + displayNumber.format(results.length) + ' địa điểm';
  const fragment = document.createDocumentFragment();
  for (const item of results.slice((pageNumber - 1) * pageSize, pageNumber * pageSize)) {
    const row = fragment.appendChild(document.createElement('tr'));
    const name = td(row, '');
    const label = name.appendChild(document.createElement('strong'));
    label.textContent = item.name;
    if (item.category || item.searchArea && viewedRun.config.areas?.length) {
      const category = name.appendChild(document.createElement('small'));
      category.className = 'category';
      category.textContent = [item.category, viewedRun.config.areas?.length && item.searchArea
        ? 'Phạm vi tìm kiếm ' + item.searchArea : ''].filter(Boolean).join(' · ');
    }
    td(row, item.address || '—');
    td(row, item.stars === null ? '—' : displayNumber.format(item.stars));
    td(row, displayNumber.format(item.reviews));
    const map = td(row, item.mapsUrl ? '' : '—');
    if (item.mapsUrl) {
      const link = map.appendChild(document.createElement('a'));
      link.href = item.mapsUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Mở';
      link.setAttribute('aria-label', 'Mở bản đồ ' + item.name);
    }
  }
  if (!results.length) {
    const row = fragment.appendChild(document.createElement('tr'));
    const cell = td(row, query ? 'Không có kết quả khớp.' : 'Chưa có dữ liệu.');
    cell.colSpan = 5;
    cell.className = 'empty';
  }
  table.replaceChildren(fragment);
}

function updateRun(run) {
  viewedRun = run;
  syncScopes();
  const status = find('status');
  const label = statuses[run.status] || run.status;
  if (status.textContent !== label) status.textContent = label;
  status.dataset.active = String(isActive(run));
  find('raw').textContent = displayNumber.format(run.rawCount);
  find('unique').textContent = displayNumber.format(run.results.length);
  find('queued').textContent = displayNumber.format(run.releasedIds.length);
  const current = Math.max(1, run.current) + '/' + (run.config.inputCount ?? run.config.inputs.length);
  const areaIndex = Math.floor((Math.max(1, run.current) - 1) / run.config.keywords.length);
  const area = run.config.targets?.[areaIndex]?.query || run.config.areas?.[areaIndex];
  const step = run.phase === 'releasing' ? 'Đã tìm xong, đang cập nhật hàng chờ · ' :
    'Đang thu thập · Truy vấn ' + current + (area ? ' · ' + area : '') + ' · ';
  find('progress').textContent = (isActive(run) ? step : '')
    + run.config.location + ' · ' + run.config.rate + ' ứng viên/phút';
  const errorList = find('errors');
  errorList.hidden = !run.errors.length;
  if (errorList.children.length !== run.errors.length || errorList.dataset.run !== run.id) {
    errorList.replaceChildren(...run.errors.map(message => {
      const item = document.createElement('li');
      item.textContent = message;
      return item;
    }));
    errorList.dataset.run = run.id;
  }
  updateDownload();
  renderTable();
  buttons();
}

function updateDownload() {
  const download = find('download');
  download.hidden = !viewedRun?.results.length;
  if (!viewedId) return;
  const params = new URLSearchParams();
  if (queueOnly) params.set('queue', '1');
  const scope = [];
  for (const [parameter, id] of [['province', 'province-filter'], ['ward', 'ward-filter']]) {
    const select = find(id);
    if (!select.value) continue;
    params.set(parameter, select.value);
    scope.push(select.selectedOptions[0].textContent);
  }
  find('scope-selection').textContent = scope.length ? ' · ' + scope.join(' / ') : '';
  download.href = '/api/runs/' + viewedId + '/csv?' + params.toString();
}

async function refreshHistory(prefer) {
  const runs = await api('/api/runs');
  activeId = runs.find(isActive)?.id;
  const selected = prefer || viewedId || activeId || runs[0]?.id || '';
  const key = runs.map(run => run.id).join('|');
  if (runs.length && key !== lastHistoryKey) {
    history.replaceChildren(...runs.map(run => {
      const option = document.createElement('option');
      option.value = run.id;
      const location = /^https?:\/\//i.test(run.location) ? 'Link Google Maps' : run.location;
      option.textContent = displayDate.format(new Date(run.startedAt)) + ' · ' + location;
      return option;
    }));
    lastHistoryKey = key;
  }
  if (history.value !== selected) history.value = selected;
  viewedId = selected;
  buttons();
}

async function refreshRun() {
  if (!viewedId) return;
  const requested = viewedId;
  const run = await api('/api/runs/' + requested + '?dashboard=1');
  if (viewedId === requested) updateRun(run);
}

settings.addEventListener('submit', async event => {
  event.preventDefault();
  if (activeId || submitting) return;
  submitting = true;
  buttons();
  showError();
  try {
    const configuration = Object.fromEntries(new FormData(settings));
    configuration.keywords = configuration.keywords?.split(/\r?\n/) || [];
    configuration.byWard = !find('by-ward').disabled && find('by-ward').checked;
    const { id } = await api('/api/runs', configuration);
    activeId = id;
    viewedId = id;
    await refreshHistory(id);
    await refreshRun();
  } catch (error) {
    showError(error.message);
  } finally {
    submitting = false;
    buttons();
  }
});

find('stop').addEventListener('click', async () => {
  if (!activeId) return;
  showError();
  const id = activeId;
  try {
    await api('/api/runs/' + id + '/stop', {});
    await refreshHistory(id);
    await refreshRun();
  } catch (error) {
    showError(error.message);
  }
});

find('resume').addEventListener('click', async () => {
  if (activeId || !viewedId) return;
  const id = viewedId;
  showError();
  submitting = true;
  buttons();
  try {
    await api('/api/runs/' + id + '/resume', {});
    activeId = id;
    await refreshHistory(id);
    await refreshRun();
  } catch (error) {
    showError(error.message);
  } finally {
    submitting = false;
    buttons();
  }
});

history.addEventListener('change', async () => {
  viewedId = history.value;
  try { await refreshRun(); } catch (error) { showError(error.message); }
});
find('location').addEventListener('input', syncInputs);
provinceSelect.addEventListener('change', () => {
  const location = find('location');
  location.value = provinceSelect.value;
  find('by-ward').checked = Boolean(provinceSelect.value);
  syncInputs();
  if (!provinceSelect.value) location.focus();
});
find('filter').addEventListener('input', () => { pageNumber = 1; renderTable(); });
for (const id of ['province-filter', 'ward-filter']) {
  find(id).addEventListener('change', () => {
    if (id === 'province-filter') setWardOptions();
    pageNumber = 1;
    renderTable();
    updateDownload();
  });
}
find('previous-page').addEventListener('click', () => { pageNumber--; renderTable(); });
find('next-page').addEventListener('click', () => { pageNumber++; renderTable(); });
for (const key of ['all', 'queue']) {
  find(key).addEventListener('click', () => {
    queueOnly = key === 'queue';
    pageNumber = 1;
    find('all').setAttribute('aria-pressed', String(!queueOnly));
    find('queue').setAttribute('aria-pressed', String(queueOnly));
    updateDownload();
    renderTable();
  });
}

async function poll() {
  try {
    if (!submitting) {
      const active = activeId;
      await refreshRun();
      if (!viewedRun || viewedRun.id !== active || !isActive(viewedRun)) await refreshHistory();
    }
  } catch (error) {
    showError(error.message);
  } finally {
    setTimeout(poll, 1_500);
  }
}

syncInputs();
try {
  const provinces = await api('/api/provinces');
  options(provinceSelect, 'Tự nhập địa điểm', [
    { label: 'Việt Nam · Toàn quốc', value: 'Việt Nam' },
    ...provinces.map(province => ({ label: province.name, value: province.name }))
  ]);
  syncInputs();
} catch (error) {
  showError(error.message);
}
try {
  await refreshHistory();
  await refreshRun();
} catch (error) {
  showError(error.message);
}
setTimeout(poll, 1_500);
