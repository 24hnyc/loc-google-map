import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { provinces } from '../../provinces.mjs';
import { findProvince, wardOptions } from '../../src/administrative-areas.mjs';

const exec = promisify(execFile);
const directory = dirname(fileURLToPath(import.meta.url));
const localData = join(process.env.LOCALAPPDATA || homedir(), 'LocGoogleMap');
const defaultDataDir = resolve(process.env.LOC_GOOGLE_MAP_DATA_DIR || join(localData, 'local-app-runs'));
const runId = /^[a-f0-9-]{36}$/;
const live = new Set(['running', 'stopping']);
const nationwideNames = new Set(['viet nam', 'vietnam', 'toan quoc', 'toan viet nam', 'ca nuoc']);
const normalize = value => String(value ?? '').toLowerCase().normalize('NFD')
  .replace(/\p{M}/gu, '').replace(/đ/g, 'd').trim().replace(/\s+/g, ' ');
const provinceChoices = provinces.map(name => findProvince(name, normalize));
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']]
]);

function clientError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function number(value, fallback, min, max, label, integer = true) {
  const n = value == null || value === '' ? fallback : Number(value);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw clientError(label + ' phải từ ' + min + ' đến ' + max + '.');
  }
  return n;
}

function searchUrl(term, location, zoom) {
  const coordinates = location.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  const prefix = 'https://www.google.com/maps/search/';
  if (!coordinates) return prefix + encodeURIComponent(term + ' ' + location);
  const [lat, lng] = coordinates.slice(1).map(Number);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) throw clientError('Tọa độ nằm ngoài phạm vi hợp lệ.');
  return prefix + encodeURIComponent(term) + '/@' + lat + ',' + lng + ',' + zoom + 'z';
}

function configFrom(body) {
  if (!body || typeof body !== 'object') throw clientError('Thiếu cấu hình tìm kiếm.');
  const location = typeof body.location === 'string' ? body.location.trim() : '';
  if (!location || location.length > 2048 || /[\r\n]/.test(location)) throw clientError('Nhập địa điểm hợp lệ.');
  const mapsLink = /^https?:\/\//i.test(location);
  const byWard = body.byWard === true;
  const nationwide = nationwideNames.has(normalize(location));
  const province = !mapsLink && findProvince(location, normalize);
  if (byWard && !nationwide && !province) {
    throw clientError('Để tìm theo từng xã/phường, nhập Việt Nam hoặc tên một tỉnh/thành.');
  }
  const selected = nationwide ? provinceChoices : province ? [province] : [];
  const targets = selected.flatMap(({ code, name }) => {
    const parent = { province: name, provinceCode: code };
    if (!byWard) return [{ ...parent, id: code, name, query: name }];
    return wardOptions(code, normalize).map(ward => ({
      ...parent, id: ward.code, wardCode: ward.code, name: ward.name, query: ward.name + ' ' + name
    }));
  });
  const places = Array.isArray(body.keywords) ? body.keywords : [];
  const keywords = [...new Set(places.filter(value => typeof value === 'string').map(value => value.trim()).filter(Boolean))];
  const zoom = number(body.zoom, 15, 12, 20, 'Mức thu phóng');
  let inputs;
  if (mapsLink) {
    let url;
    try { url = new URL(location); } catch { throw clientError('Link Google Maps không hợp lệ.'); }
    if (url.protocol !== 'https:' || !['www.google.com', 'google.com', 'maps.google.com'].includes(url.hostname)
      || !/^\/maps\/search(?:\/|$)/.test(url.pathname) || url.username || url.password || url.port) {
      throw clientError('Dùng link tìm kiếm Google Maps dạng https://www.google.com/maps/search/...');
    }
    inputs = [location];
  } else {
    if (!keywords.length || keywords.length > 10 || keywords.some(v => v.length > 100 || /[\r\n]/.test(v))) {
      throw clientError('Nhập từ 1 đến 10 từ khóa, mỗi dòng tối đa 100 ký tự.');
    }
    inputs = (targets.length ? targets.map(target => target.query) : [location])
      .flatMap(area => keywords.map(term => searchUrl(term, area, zoom)));
  }
  return {
    location, keywords, inputs, areas: targets.map(target => target.name), targets, byWard, zoom,
    depth: number(body.depth, 3, 1, 8, 'Độ sâu'),
    rate: number(body.rate, 12, 1, 120, 'Tốc độ'),
    minStars: number(body.minStars, 4.5, 0, 5, 'Số sao', false),
    minReviews: number(body.minReviews, 20, 0, 1_000_000, 'Số lượt đánh giá')
  };
}

export function parseOutput(contents) {
  return contents.split(/\r?\n/).filter(line => line.trim()).flatMap(line => {
    const value = JSON.parse(line);
    return value == null ? [] : value;
  });
}

function mapLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && ['www.google.com', 'google.com', 'maps.google.com'].includes(url.hostname)
      && url.pathname.startsWith('/maps') && !url.username && !url.password) return url.href;
  } catch {}
  return '';
}

function resultFrom(row) {
  if (!row || typeof row.title !== 'string' || !row.title.trim()) return null;
  const name = row.title.trim();
  const lat = row.latitude ?? null;
  const lng = row.longitude ?? row.longtitude ?? null;
  const address = row.address || '';
  const id = row.place_id || row.cid || [name, address, lat, lng].join('|');
  const stars = Number(row.review_rating) || 0;
  return {
    id, name, address, lat, lng, category: row.category || '',
    stars: stars > 0 && stars <= 5 ? stars : null,
    reviews: Math.max(0, Number(row.review_count) || 0), mapsUrl: mapLink(row.link)
  };
}

function passes(row, config) {
  return (row.stars ?? 0) >= config.minStars && row.reviews >= config.minReviews;
}

function csvRows(rows, targets) {
  const cells = ['name', 'category', 'address', 'lat', 'lng', 'stars', 'reviews', 'mapsUrl', 'id', 'searchArea', 'searchScopes'];
  const escape = value => {
    let text = String(value ?? '');
    if (typeof value === 'string' && /^\s*[=+\-@\t\r\n]/.test(text)) text = "'" + text;
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  };
  const byId = new Map(targets.map(target => [target.id, target.query]));
  const lines = rows.map(row => {
    const searchScopes = (row.scopeIds || []).map(id => byId.get(id)).filter(Boolean).join(' | ');
    const entry = { ...row, searchScopes };
    return cells.map(key => escape(entry[key])).join(',');
  });
  return '\uFEFF' + [cells.join(','), ...lines].join('\r\n') + '\r\n';
}

function runner(executable) {
  return async ({ folder, input, index, depth, signal }) => {
    const basename = 'query-' + (index + 1);
    const inputFile = join(folder, basename + '.txt');
    const outputFile = join(folder, basename + '.jsonl');
    await writeFile(inputFile, input + '\n', 'utf8');
    let log = '';
    try {
      const result = await exec(executable, [
        '-input', inputFile, '-results', outputFile, '-json', '-lang', 'vi',
        '-depth', String(depth), '-c', '3', '-browser-pool-size', '1',
        '-pages-per-browser', '3', '-exit-on-inactivity', '90s'
      ], { cwd: folder, signal, windowsHide: true, timeout: 240_000, maxBuffer: 8 * 1024 * 1024 });
      log = result.stderr;
    } catch (error) {
      log = error.stderr || error.message;
      if (signal.aborted) throw signal.reason;
      if (error.code === 'ENOENT') throw new Error('Chưa thấy file scraper tại ' + executable);
      throw new Error('Scraper dừng bất thường. Xem ' + basename + '.log trong thư mục đợt chạy.');
    } finally {
      await writeFile(join(folder, basename + '.log'), log, 'utf8');
    }
    const rows = parseOutput(await readFile(outputFile, 'utf8'));
    if (!rows.length && /inactivity timeout|"status":"failed"/i.test(log)) {
      throw new Error('Scraper hết thời gian chờ hoặc truy vấn thất bại. Xem ' + basename + '.log.');
    }
    return rows;
  };
}

async function jsonBody(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) {
    throw clientError('Yêu cầu cần gửi JSON.', 415);
  }
  let body = '';
  for await (const chunk of request.setEncoding('utf8')) {
    body += chunk;
    if (body.length > 16_384) throw clientError('Cấu hình quá dài.', 413);
  }
  try { return JSON.parse(body); } catch { throw clientError('JSON không hợp lệ.'); }
}

export function createScraperServer({
  dataDir = defaultDataDir,
  execute = runner(resolve(process.env.LOC_GOOGLE_MAP_SCRAPER_EXE || join(localData, 'google_maps_scraper-1.21.0-windows-amd64.exe'))),
  minuteMs = 60_000
} = {}) {
  let active;

  async function snapshot(id, contents) {
    const folder = join(dataDir, id);
    const temporary = join(folder, 'run.tmp');
    await writeFile(temporary, contents, 'utf8');
    await rename(temporary, join(folder, 'run.json'));
  }

  async function load(id) {
    if (active?.run.id === id) return active.run;
    try {
      const run = JSON.parse(await readFile(join(dataDir, id, 'run.json'), 'utf8'));
      if (live.has(run.status)) {
        run.status = 'interrupted';
        run.phase = 'interrupted';
      }
      return run;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return null;
    }
  }

  async function collect(run, signal) {
    const folder = join(dataDir, run.id);
    const known = new Map(run.results.map(row => [row.id, row]));
    const alreadyReleased = new Set(run.releasedIds);
    const releaseController = new AbortController();
    const releaseSignal = AbortSignal.any([signal, releaseController.signal]);
    let nextRelease = 0;
    let writes = Promise.resolve();
    let queue = Promise.resolve();
    let releaseError;
    let status;

    function save(state = run) {
      const contents = JSON.stringify(state);
      const write = writes.then(() => snapshot(run.id, contents));
      writes = write.catch(() => {});
      return write;
    }

    function enqueue(rows) {
      if (!rows.length) return;
      rows.sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0) || b.reviews - a.reviews);
      queue = queue.then(async () => {
        for (const row of rows) {
          if (releaseError) return;
          await delay(Math.max(0, nextRelease - Date.now()), undefined, { signal: releaseSignal });
          run.releasedIds.push(row.id);
          nextRelease = Date.now() + minuteMs / run.config.rate;
          await save();
        }
      }).catch(error => {
        if (!releaseSignal.aborted) releaseError = error;
      });
    }

    try {
      await mkdir(folder, { recursive: true });
      await save();
      enqueue(run.results.filter(row => passes(row, run.config) && !alreadyReleased.has(row.id)));
      for (let index = run.completed; index < run.config.inputs.length; index++) {
        const input = run.config.inputs[index];
        signal.throwIfAborted();
        run.phase = 'collecting';
        run.current = index + 1;
        const target = run.config.targets?.[Math.floor(index / run.config.keywords.length)];
        const area = target?.name || run.config.areas?.[Math.floor(index / run.config.keywords.length)] || run.config.location;
        let results;
        try {
          results = await execute({ folder, input, index, depth: run.config.depth, signal });
        } catch (error) {
          signal.throwIfAborted();
          run.errors.push('Truy vấn ' + run.current + ': ' + error.message);
          run.completed = index + 1;
          await save();
          continue;
        }
        signal.throwIfAborted();
        run.rawCount += results.length;
        const added = [];
        for (const entry of results) {
          const row = resultFrom(entry);
          if (!row) continue;
          const existing = known.get(row.id);
          if (existing) {
            if (target && !existing.scopeIds?.includes(target.id)) {
              existing.scopeIds = [...(existing.scopeIds || []), target.id];
            }
            continue;
          }
          known.set(row.id, row);
          row.searchArea = area;
          row.scopeIds = target ? [target.id] : [];
          run.results.push(row);
          if (passes(row, run.config)) added.push(row);
        }
        run.completed = index + 1;
        await save();
        enqueue(added);
      }
      run.phase = 'releasing';
      await queue;
      signal.throwIfAborted();
      if (releaseError) throw releaseError;
      status = run.errors.length ? (run.results.length ? 'partial' : 'error') : 'finished';
    } catch (error) {
      status = signal.aborted ? 'stopped' : 'error';
      if (!signal.aborted) run.errors.push(error.message);
    } finally {
      releaseController.abort();
      await queue;
      const terminal = { status, phase: status, endedAt: new Date().toISOString() };
      try { await save({ ...run, ...terminal }); } catch (error) {
        run.errors.push('Lỗi lưu đợt chạy: ' + error.message);
      }
      Object.assign(run, terminal);
      active = null;
    }
  }

  function start(run) {
    run.status = 'running';
    run.phase = run.completed === run.config.inputs.length ? 'releasing' : 'collecting';
    delete run.endedAt;
    const controller = new AbortController();
    active = { run, controller };
    void collect(run, controller.signal);
  }

  return createServer(async (request, response) => {
    function send(status, body, type = 'application/json; charset=utf-8', headers = {}) {
      response.writeHead(status, {
        'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        ...headers
      });
      response.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
    }
    try {
      const host = request.headers.host || '';
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) return send(403, { error: 'Chỉ mở trang trên máy này.' });
      const url = new URL(request.url, 'http://' + host);
      const path = url.pathname;
      if (request.method === 'POST' && request.headers.origin && request.headers.origin !== 'http://' + host) {
        return send(403, { error: 'Yêu cầu phải được gửi từ trang local.' });
      }
      if (request.method === 'GET' && assets.has(path)) {
        const [name, type] = assets.get(path);
        return send(200, await readFile(join(directory, name)), type);
      }
      if (request.method === 'GET' && path === '/api/provinces') return send(200, provinceChoices);
      if (request.method === 'GET' && path === '/api/runs') {
        const files = await readdir(dataDir).catch(error => {
          if (error.code === 'ENOENT') return [];
          throw error;
        });
        const keys = new Set(files.filter(name => runId.test(name)));
        if (active) keys.add(active.run.id);
        const runs = (await Promise.all([...keys].map(load))).filter(Boolean)
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 50)
          .map(({ id, status, config, startedAt }) => ({ id, status, location: config.location, startedAt }));
        return send(200, runs);
      }
      if (request.method === 'POST' && path === '/api/runs') {
        if (active) return send(409, { error: 'Đang có một đợt chạy.' });
        const config = configFrom(await jsonBody(request));
        if (active) return send(409, { error: 'Đang có một đợt chạy.' });
        const run = {
          id: randomUUID(), config, status: 'running', phase: 'collecting', startedAt: new Date().toISOString(),
          current: 0, completed: 0, rawCount: 0, results: [], releasedIds: [], errors: []
        };
        start(run);
        return send(202, { id: run.id });
      }
      const match = path.match(/^\/api\/runs\/([a-f0-9-]{36})(?:\/(csv|stop|resume))?$/);
      if (match) {
        const [, id, action] = match;
        if (request.method === 'POST' && action === 'stop') {
          await jsonBody(request);
          if (active?.run.id !== id || active.run.status !== 'running') return send(409, { error: 'Đợt này đã dừng.' });
          active.run.status = 'stopping';
          active.controller.abort();
          return send(202, { id });
        }
        const run = await load(id);
        if (request.method === 'POST' && action === 'resume') {
          await jsonBody(request);
          if (active) return send(409, { error: 'Đang có một đợt chạy.' });
          if (!run || !['stopped', 'interrupted'].includes(run.status) || !Number.isInteger(run.completed)) {
            return send(409, { error: 'Đợt này không có điểm lưu để tiếp tục.' });
          }
          start(run);
          return send(202, { id });
        }
        if (request.method === 'GET' && run && action === 'csv') {
          const queued = new Set(run.releasedIds);
          const targets = run.config.targets || [];
          const province = url.searchParams.get('province');
          const ward = url.searchParams.get('ward');
          const selected = new Set(targets.filter(target =>
            (!province || target.provinceCode === province) && (!ward || target.wardCode === ward)
          ).map(target => target.id));
          const rows = run.results.filter(row =>
            (!url.searchParams.has('queue') || queued.has(row.id)) &&
            (!province && !ward || row.scopeIds?.some(id => selected.has(id)))
          );
          return send(200, csvRows(rows, targets), 'text/csv; charset=utf-8', {
            'Content-Disposition': 'attachment; filename="loc-google-map-' + (url.searchParams.has('queue') ? 'hang-cho-' : '') + id + '.csv"'
          });
        }
        if (request.method === 'GET' && run && !action) {
          if (!url.searchParams.has('dashboard')) return send(200, run);
          const { inputs, ...config } = run.config;
          return send(200, { ...run, config: { ...config, inputCount: inputs.length } });
        }
      }
      return send(404, { error: 'Không tìm thấy.' });
    } catch (error) {
      return send(error.status || 500, { error: error.status ? error.message : 'Đọc hoặc lưu dữ liệu local thất bại.' });
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.LOC_GOOGLE_MAP_PORT || 8791);
  createScraperServer().listen(port, '127.0.0.1', () => {
    console.log('Tìm kiếm địa điểm Google Map: http://127.0.0.1:' + port);
    console.log('Dữ liệu: ' + defaultDataDir);
  });
}
