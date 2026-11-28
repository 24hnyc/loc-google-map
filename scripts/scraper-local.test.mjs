import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createScraperServer, parseOutput } from './scraper-local/server.mjs';

const a = { title: 'Quán cà phê Mẫu', place_id: 'a', review_rating: 4.6, review_count: 124 };
const b = { title: 'Tiệm bánh Mẫu', place_id: 'b', review_rating: 5, review_count: 2 };
const c = { title: 'Nhà hàng Mẫu', place_id: 'c', review_rating: 4.8, review_count: 40 };

test('reads fast-mode arrays, browser objects, and empty batches', () => {
  assert.deepEqual(parseOutput([JSON.stringify([a, b]), 'null', JSON.stringify(c)].join('\n')), [a, b, c]);
});

test('serves local controls, validates input, paces reviewed results, and persists independent runs', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'loc-google-map-test-'));
  const inputs = [];
  const server = createScraperServer({
    dataDir,
    minuteMs: 120,
    execute: async ({ input }) => {
      inputs.push(input);
      return input === inputs[0] ? [a, b] : [a, c];
    }
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (path, payload, requestOrigin = origin) => fetch(origin + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: requestOrigin },
    body: JSON.stringify(payload)
  });
  const html = await (await fetch(origin)).text();
  assert.match(html, /<title>Tìm kiếm địa điểm Google Map<\/title>/);
  assert.match(html, /<h1>Tìm kiếm địa điểm Google Map<\/h1>/);
  assert.match(html, /<textarea[^>]+id="keywords"[^>]*><\/textarea>/);
  assert.deepEqual(await (await fetch(origin + '/api/runs')).json(), []);
  assert.equal((await post('/api/runs', {}, 'https://example.com')).status, 403);
  assert.equal((await post('/api/runs', { location: 'https://example.com/', rate: 12 })).status, 400);
  const response = await post('/api/runs', {
    location: '10.9107924,106.7613768', keywords: ['quán cà phê', 'tiệm bánh'], rate: 1, minStars: 4.5, minReviews: 20
  });
  assert.equal(response.status, 202);
  const { id } = await response.json();
  let run;
  for (let attempt = 0; attempt < 50; attempt++) {
    run = await (await fetch(`${origin}/api/runs/${id}`)).json();
    if (run.status === 'finished') break;
    await delay(20);
  }
  assert.equal(run.status, 'finished');
  assert.equal(inputs.length, 2);
  assert.match(inputs[0], /10\.9107924,106\.7613768/);
  assert.equal(run.results.length, 3);
  assert.deepEqual(run.releasedIds, ['a', 'c']);
  const csvResponse = await fetch(`${origin}/api/runs/${id}/csv?queue=1`);
  assert.equal(csvResponse.status, 200);
  assert.equal(csvResponse.headers.get('content-disposition'), `attachment; filename="loc-google-map-hang-cho-${id}.csv"`);
  const csv = await csvResponse.text();
  assert.match(csv, /Quán cà phê Mẫu/);
  assert.match(csv, /4\.6,124/);
  assert.doesNotMatch(csv, /Tiệm bánh Mẫu,/);
  const snapshot = JSON.parse(await readFile(join(dataDir, id, 'run.json'), 'utf8'));
  assert.equal(snapshot.status, 'finished');
  assert.equal((await (await fetch(origin + '/api/runs')).json())[0].id, id);
});

test('keeps the exact Maps search URL and cancels a running command', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'loc-google-map-stop-'));
  let receivedInput;
  const server = createScraperServer({
    dataDir,
    execute: ({ input, signal }) => {
      receivedInput = input;
      return delay(30_000, [], { signal });
    }
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (path, payload) => fetch(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  const location = 'https://www.google.com/maps/search/caf%C3%A9/@10.91,106.76,1522m/data=!3m1!1e3';
  const result = await post('/api/runs', { location, rate: 12, minStars: 0, minReviews: 0 });
  const { id } = await result.json();
  for (let attempt = 0; !receivedInput && attempt < 10; attempt++) await delay(10);
  assert.equal(receivedInput, location);
  assert.equal((await post('/api/runs', { location, rate: 12 })).status, 409);
  assert.equal((await post(`/api/runs/${id}/stop`, {})).status, 202);
  let run;
  for (let attempt = 0; attempt < 20; attempt++) {
    run = await (await fetch(`${origin}/api/runs/${id}`)).json();
    if (run.status === 'stopped') break;
    await delay(10);
  }
  assert.equal(run.status, 'stopped');
});

test('plans nationwide searches by province and keeps collecting while the queue is paced', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'loc-google-map-country-'));
  const inputs = [];
  const server = createScraperServer({
    dataDir,
    minuteMs: 30_000,
    execute: async ({ input }) => {
      inputs.push(decodeURIComponent(input));
      return inputs.length === 1 ? [a, c] : [];
    }
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const post = (path, payload) => fetch(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  const response = await post('/api/runs', { location: 'Việt nam', keywords: ['quán cà phê', 'tiệm bánh'], rate: 1 });
  const { id } = await response.json();
  const path = '/api/runs/' + id;
  const get = async () => (await fetch(origin + path)).json();
  try {
    let run;
    for (let attempt = 0; attempt < 60; attempt++) {
      run = await get();
      if (inputs.length === 68 && run.phase === 'releasing') break;
      await delay(20);
    }
    assert.equal(run.config.areas.length, 34);
    assert.equal(run.config.inputs.length, 68);
    assert.equal(inputs.length, 68);
    assert.ok(inputs.some(input => input.endsWith('/quán cà phê Hà Nội')));
    assert.ok(inputs.some(input => input.endsWith('/tiệm bánh An Giang')));
    assert.equal(run.rawCount, 2);
    assert.equal(run.releasedIds.length, 1);
  } finally {
    await post(path + '/stop', {});
    for (let attempt = 0; attempt < 50; attempt++) {
      if ((await get()).status === 'stopped') break;
      await delay(20);
    }
  }
  const stopped = await get();
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.results.length, 2);
});

test('splits a city run by commune, ward and special zone when requested', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'loc-google-map-ward-'));
  const server = createScraperServer({ dataDir, execute: async () => [] });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const post = payload => fetch(origin + '/api/runs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  const response = await post({ location: 'Hồ Chí Minh', keywords: ['UBND'], byWard: true });
  assert.equal(response.status, 202);
  const { id } = await response.json();
  let run;
  for (let attempt = 0; attempt < 100; attempt++) {
    run = await (await fetch(origin + '/api/runs/' + id)).json();
    if (run.status === 'finished') break;
    await delay(20);
  }
  assert.equal(run.status, 'finished');
  assert.equal(run.config.areas.length, 168);
  assert.equal(run.config.inputs.length, 168);
  assert.ok(run.config.areas.includes('Phường Dĩ An'));
  assert.ok(run.config.inputs.some(input => decodeURIComponent(input).endsWith('/UBND Phường Dĩ An TP. Hồ Chí Minh')));
});

test('lists 34 selectable provinces with canonical names and stable codes', async t => {
  const server = createScraperServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const page = await (await fetch(origin)).text();
  assert.match(page, /id="province-select"/);
  const response = await fetch(origin + '/api/provinces');
  assert.equal(response.status, 200);
  const provinces = await response.json();
  assert.equal(provinces.length, 34);
  assert.equal(new Set(provinces.map(province => province.code)).size, 34);
  assert.ok(provinces.some(province => province.code === '79' && province.name === 'TP. Hồ Chí Minh'));
});

test('plans all Vietnamese wards, resumes a stopped run and retains geographic filters on duplicate pins', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'loc-google-map-resume-'));
  const attempted = [];
  let resumed = false;
  const server = createScraperServer({
    dataDir, minuteMs: 10,
    execute: ({ index, signal }) => {
      attempted.push(index);
      if (index === 0) return [a];
      if (index === 1 && resumed) return [a, b];
      return delay(30_000, [], { signal });
    }
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const post = (path, payload) => fetch(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  const start = await post('/api/runs', { location: 'Việt Nam', keywords: ['quán cà phê'], byWard: true });
  assert.equal(start.status, 202);
  const { id } = await start.json();
  const path = '/api/runs/' + id;
  const get = async () => (await (await fetch(origin + path)).json());
  async function until(predicate) {
    for (let attempt = 0; attempt < 60; attempt++) {
      const run = await get();
      if (predicate(run)) return run;
      await delay(10);
    }
    assert.fail('Run did not reach the expected checkpoint');
  }
  try {
    const first = await until(run => run.completed === 1);
    assert.equal(first.config.inputs.length, 3321);
    assert.equal(new Set(first.config.targets.map(target => target.provinceCode)).size, 34);
    assert.ok(first.config.targets.some(target => target.wardCode === '25942'));
    assert.equal((await post(path + '/stop', {})).status, 202);
    await until(run => run.status === 'stopped');
    resumed = true;
    assert.equal((await post(path + '/resume', {})).status, 202);
    const second = await until(run => run.completed === 2);
    assert.equal(attempted.filter(index => index === 0).length, 1);
    assert.equal(second.results.length, 2);
    assert.deepEqual(second.results[0].scopeIds, first.config.targets.slice(0, 2).map(target => target.id));
    const ward = first.config.targets[1].wardCode;
    const csv = await (await fetch(origin + path + '/csv?ward=' + ward)).text();
    assert.match(csv, /Quán cà phê Mẫu/);
    assert.match(csv, /Tiệm bánh Mẫu/);
  } finally {
    await post(path + '/stop', {});
    await until(run => run.status === 'stopped');
  }
});
