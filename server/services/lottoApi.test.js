import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isValidSLDraw,
  slPrizeKey,
  parseUslsDraws,
  parseSLDraws,
  fetchSuperLotto,
  slFetchStatus,
} from './lottoApi.js';

const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url)));
const uslsFixture = fixture('usls-superlotto.json');
const caFixture = fixture('ca-superlotto.json');

// ─── Task 1: validator + parsers ─────────────────────────────────────────────

test('feed: parses numbers and prizes', () => {
  const d = parseUslsDraws(uslsFixture);
  assert.equal(d.length, 3);
  assert.deepEqual(d[0].whiteNumbers, [12, 14, 26, 38, 44]);
  assert.equal(d[0].megaNumber, 4);
  assert.equal(d[0].drawDate, '2026-12-19');
  assert.equal(d[0].source, 'uslotterystats');
  assert.deepEqual(d[0].prizes, {
    '5_false': 8153,
    '4_true': 1358,
    '4_false': 106,
    '3_true': 54,
    '3_false': 10,
    '2_true': 11,
    '1_true': 2,
    '0_true': 1,
  });
});

test('CA API: parses numbers and prizes, excludes jackpot', () => {
  const d = parseSLDraws([caFixture.MostRecentDraw]);
  assert.equal(d.length, 1);
  assert.equal(d[0].drawDate, '2026-12-19');
  assert.deepEqual(d[0].whiteNumbers, [12, 14, 26, 38, 44]);
  assert.equal(d[0].megaNumber, 4);
  assert.equal(d[0].source, 'calottery-api');
  assert.equal(d[0].prizes['5_false'], 8153);
  assert.equal(d[0].prizes['0_true'], 1);
  assert.equal('5_true' in d[0].prizes, false);
});

test('slPrizeKey label mapping', () => {
  assert.equal(slPrizeKey('5 + Mega'), '5_true');
  assert.equal(slPrizeKey('Match 5'), '5_false');
  assert.equal(slPrizeKey('5'), '5_false');
  assert.equal(slPrizeKey(' mega '), '0_true');
  assert.equal(slPrizeKey('1 + Mega'), '1_true');
  assert.equal(slPrizeKey('match 3'), '3_false');
  assert.equal(slPrizeKey('Bonus'), null);
  assert.equal(slPrizeKey(''), null);
  assert.equal(slPrizeKey(undefined), null);
});

test('validation: rejects out-of-range, duplicate, wrong-count, bad date', () => {
  const ok = { drawDate: '2026-12-19', whiteNumbers: [1, 2, 3, 4, 47], megaNumber: 27 };
  assert.equal(isValidSLDraw(ok), true);
  assert.equal(isValidSLDraw({ ...ok, whiteNumbers: [1, 2, 3, 4, 48] }), false);
  assert.equal(isValidSLDraw({ ...ok, whiteNumbers: [1, 1, 3, 4, 5] }), false);
  assert.equal(isValidSLDraw({ ...ok, whiteNumbers: [1, 2, 3, 4] }), false);
  assert.equal(isValidSLDraw({ ...ok, megaNumber: 0 }), false);
  assert.equal(isValidSLDraw({ ...ok, megaNumber: 28 }), false);
  assert.equal(isValidSLDraw({ ...ok, drawDate: '' }), false);
  assert.equal(isValidSLDraw({ ...ok, drawDate: '12/19/2026' }), false);
});

test('drops invalid draws, keeps valid ones', () => {
  const d = parseUslsDraws({
    draws: [
      { date: '2026-12-19', main: [12, 14, 26, 38, 44], special: [4] },
      { date: '2026-12-16', main: [7, 9, 23, 30, 99], special: [25] },
      { date: '2026-12-12', main: [1, 6, 8, 20], special: [23] },
    ],
  });
  assert.deepEqual(d.map((x) => x.drawDate), ['2026-12-19']);
});

test('missing or unposted prizes: draw kept, prizes omitted', () => {
  const d = parseUslsDraws({
    draws: [
      {
        date: '2026-12-19',
        main: [12, 14, 26, 38, 44],
        special: [4],
        prizes: [
          { label: 'Match 5', prize: '$0' },
          { label: 'Match 4', prize: 'TBD' },
        ],
      },
      { date: '2026-12-16', main: [7, 9, 23, 30, 41], special: [25] },
    ],
  });
  assert.equal(d.length, 2);
  assert.equal('prizes' in d[0], false);
  assert.equal('prizes' in d[1], false);
});

test('normalizes ISO timestamps', () => {
  const d = parseUslsDraws({
    draws: [{ date: '2026-12-19T00:00:00Z', main: [12, 14, 26, 38, 44], special: [4] }],
  });
  assert.equal(d[0].drawDate, '2026-12-19');
});

test('garbage input returns [] without throwing', () => {
  for (const g of [null, undefined, 'html', {}, { draws: 'x' }]) {
    assert.deepEqual(parseUslsDraws(g), []);
  }
  for (const g of [null, undefined, 'html', [null, 'x', {}]]) {
    assert.deepEqual(parseSLDraws(g), []);
  }
});

// ─── Task 2: source chain ────────────────────────────────────────────────────

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const json = (body) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
const html = () =>
  new Response('<!DOCTYPE html><title>503 Error Service Unavailable</title>', {
    headers: { 'content-type': 'text/html; charset=UTF-8' },
  });
const fail = () => new Response('nope', { status: 500 });

// Routes stubbed requests by URL; records every call for later assertions.
function stubFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u.includes('uslotterystats.com')) return routes.usls();
    if (u.includes('/api/DrawGameApi/')) return routes.ca();
    return fail();
  };
  return calls;
}

test('uses the feed when it works', async () => {
  stubFetch({ usls: () => json(uslsFixture), ca: () => json(caFixture) });
  const d = await fetchSuperLotto();
  assert.equal(d.length, 3);
  assert.equal(d[0].source, 'uslotterystats');
  assert.ok(d[0].prizes);
});

test('treats HTML-200 as failure and falls to CA API', async () => {
  stubFetch({ usls: html, ca: () => json(caFixture) });
  const d = await fetchSuperLotto();
  assert.equal(d[0].source, 'calottery-api');
  assert.equal(d[0].drawDate, '2026-12-19');
});

test('falls through when feed has no valid draws', async () => {
  stubFetch({
    usls: () => json({ draws: [{ date: '2026-12-19', main: [1, 2, 3, 4, 99], special: [4] }] }),
    ca: () => json(caFixture),
  });
  assert.equal((await fetchSuperLotto())[0].source, 'calottery-api');
});

test('aborted fetch falls through', async () => {
  stubFetch({
    usls: () => Promise.reject(new DOMException('timeout', 'AbortError')),
    ca: () => json(caFixture),
  });
  assert.equal((await fetchSuperLotto())[0].source, 'calottery-api');
});

test('every request has a timeout signal', async () => {
  const calls = stubFetch({ usls: html, ca: () => json(caFixture) });
  await fetchSuperLotto();
  assert.equal(calls.length, 2);
  for (const c of calls) assert.ok(c.init.signal instanceof AbortSignal, c.url);
});

test('CA requests send no User-Agent', async () => {
  const calls = stubFetch({ usls: fail, ca: () => json(caFixture) });
  await fetchSuperLotto();
  const ca = calls.filter((c) => c.url.includes('calottery.com'));
  assert.ok(ca.length > 0);
  for (const c of ca) {
    const keys = Object.keys(c.init.headers || {});
    assert.equal(keys.some((k) => /user-agent/i.test(k)), false);
  }
});

test('both sources fail returns [] and never requests the game page', async () => {
  const calls = stubFetch({ usls: fail, ca: fail });
  assert.deepEqual(await fetchSuperLotto(), []);
  assert.equal(calls.some((c) => c.url.includes('/draw-games/')), false);
});

// ─── Final review fix: Admin status ──────────────────────────────────────────

test('slFetchStatus: success is exactly "ok" (Admin shows green only for "ok")', () => {
  assert.equal(slFetchStatus(parseUslsDraws(uslsFixture)), 'ok');
});

test('slFetchStatus: no draws reads as a failure, not ok', () => {
  for (const d of [[], null, undefined]) {
    const s = slFetchStatus(d);
    assert.notEqual(s, 'ok');
    assert.match(s, /failed/i);
  }
});
