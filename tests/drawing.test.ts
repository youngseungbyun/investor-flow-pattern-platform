import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extendSeg,
  fibPrices,
  makeTimeIndex,
  priceOnLine,
  snapPrice,
  spanInfo,
  distToSeg,
} from '../src/components/chart-drawing/geometry';
import {
  HISTORY_LIMIT,
  TOOL,
  splitRaw,
  toSaved,
  commitHistory,
  historyOf,
  makeShape,
  redoHistory,
  undoHistory,
  upgrade,
  DEFAULT_STYLE,
} from '../src/components/chart-drawing/model';

const daily = ['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08', '2026-01-09', '2026-01-12', '2026-01-13'];

test('날짜 ↔ 봉 번호: 일봉 범위 안 · 휴일 · 미래 · 과거가 되돌아온다', () => {
  const ix = makeTimeIndex(daily, 'D');
  assert.equal(ix.idxOf('2026-01-07'), 2);
  assert.equal(ix.idxOf('2026-01-10'), 4); // 토요일은 직전 봉
  for (const i of [-5, -1, 7, 8, 9, 12, 30]) assert.equal(ix.idxOf(ix.dateOf(i)), i, `i=${i}`);
});

test('주봉: 같은 주 안의 일봉 날짜는 그 주 봉으로, 미래 주는 되돌아온다', () => {
  const weekly = ['2026-01-05', '2026-01-12', '2026-01-19'];
  const ix = makeTimeIndex(weekly, 'W');
  assert.equal(ix.idxOf('2026-01-14'), 1);
  assert.equal(ix.idxOf('2026-01-23'), 2); // 마지막 주 안의 금요일
  for (const i of [3, 4, 10, -2]) assert.equal(ix.idxOf(ix.dateOf(i)), i, `i=${i}`);
});

test('월봉: 마지막 달 안 날짜는 마지막 봉, 미래 달은 되돌아온다', () => {
  const monthly = ['2025-11-03', '2025-12-01'];
  const ix = makeTimeIndex(monthly, 'M');
  assert.equal(ix.idxOf('2025-12-31'), 1);
  assert.equal(ix.idxOf('2025-11-28'), 0);
  for (const i of [2, 3, 12, 40]) assert.equal(ix.idxOf(ix.dateOf(i)), i, `i=${i}`);
});

test('자석은 시고저종 중 화면에서 가장 가까운 가격에 붙는다', () => {
  const yOf = (p: number) => 1000 - p; // 가격이 오르면 y 가 줄어든다
  const bar = { o: 100, h: 120, l: 90, c: 110 };
  assert.equal(snapPrice(bar, 1000 - 118, yOf, 118), 120);
  assert.equal(snapPrice(bar, 1000 - 93, yOf, 93), 90);
  assert.equal(snapPrice(undefined, 500, yOf, 77), 77);
});

test('연장: 오른쪽 광선은 화면 끝까지, 양쪽은 0 부터, 세로선은 위아래로', () => {
  const [a1, b1] = extendSeg({ x: 10, y: 100 }, { x: 20, y: 90 }, 'right', 200, 300);
  assert.deepEqual(a1, { x: 10, y: 100 });
  assert.equal(b1.x, 200);
  assert.equal(b1.y, 100 - 190);
  const [a2, b2] = extendSeg({ x: 10, y: 100 }, { x: 20, y: 90 }, 'both', 200, 300);
  assert.equal(a2.x, 0);
  assert.equal(b2.x, 200);
  // 왼쪽으로 그린 광선은 왼쪽 끝까지
  const [, b3] = extendSeg({ x: 50, y: 10 }, { x: 40, y: 10 }, 'right', 200, 300);
  assert.equal(b3.x, 0);
  // 같은 봉(세로)
  const [a4, b4] = extendSeg({ x: 50, y: 100 }, { x: 50, y: 50 }, 'both', 200, 300);
  assert.equal(a4.y, 300);
  assert.equal(b4.y, 0);
  // 한 점(길이 0)은 그대로
  assert.deepEqual(extendSeg({ x: 5, y: 5 }, { x: 5, y: 5 }, 'both', 10, 10), [{ x: 5, y: 5 }, { x: 5, y: 5 }]);
});

test('기울기 · 변화율 · 봉 수, 같은 봉이면 봉당 값은 비운다', () => {
  const s = spanInfo({ t: '2026-01-05', p: 1000 }, { t: '2026-01-12', p: 1100 }, 0, 5);
  assert.equal(s.dp, 100);
  assert.equal(s.pct, 10);
  assert.equal(s.bars, 5);
  assert.equal(s.days, 7);
  assert.equal(s.perBar, 20);
  assert.equal(s.perBarPct, 2);
  const z = spanInfo({ t: '2026-01-05', p: 1000 }, { t: '2026-01-05', p: 900 }, 3, 3);
  assert.equal(z.perBar, null);
  assert.equal(z.pct, -10);
});

test('피보나치: 저점→고점이면 0 이 고점, 1 이 저점, 0.5 는 가운데', () => {
  const f = fibPrices(100, 200);
  assert.equal(f[0].price, 200);
  assert.equal(f.find((x) => x.level === 0.5)?.price, 150);
  assert.equal(f.find((x) => x.level === 1)?.price, 100);
  assert.ok(Math.abs((f.find((x) => x.level === 0.618)?.price ?? 0) - 138.2) < 1e-9);
});

test('선 위 가격 · 선분 거리', () => {
  assert.equal(priceOnLine(0, 100, 10, 200, 5), 150);
  assert.equal(priceOnLine(3, 100, 3, 200, 9), 100);
  assert.equal(distToSeg({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5);
});

test('구버전 가로선 · 추세선을 v2 로 올려 읽고 깨진 항목은 버린다', () => {
  const s = upgrade([
    { id: 'a', type: 'hline', price: 71000 },
    { id: 'b', type: 'hline', price: 72000, label: '저항' },
    { id: 'c', type: 'trend', t1: '2026-01-05', p1: 1, t2: '2026-01-09', p2: 2 },
    { id: 'd', type: 'trend', t1: 'x', p1: 1 },
    null,
    'junk',
  ]);
  assert.equal(s.length, 3);
  assert.equal(s[0].type, 'hline');
  assert.equal(s[0].pts[0].p, 71000);
  assert.equal(s[0].text, '지지선');
  assert.equal(s[1].text, '저항');
  assert.deepEqual(s[2].pts, [{ t: '2026-01-05', p: 1 }, { t: '2026-01-09', p: 2 }]);
  assert.equal(s[2].extend, 'none');
  // v2 는 다시 읽어도 같다
  assert.deepEqual(upgrade(JSON.parse(JSON.stringify(s))), s);
  assert.deepEqual(upgrade(null), []);
});

test('모르는 도형은 보존하고 겹친 id 는 새로 준다', async () => {
  const { splitRaw } = await import('../src/components/chart-drawing/model');
  const r = splitRaw([
    { id: 'x', v: 3, type: 'gann' },
    { id: 'y', v: 2, type: 'spiral', pts: [{ t: '2026-01-05', p: 1 }] },
    { id: 'z', type: 'trend', t1: 'bad' },
    { id: 'a', type: 'hline', price: 1 },
    { id: 'a', type: 'hline', price: 2 },
  ]);
  assert.equal(r.unknown.length, 3);
  assert.equal(r.shapes.length, 2);
  assert.notEqual(r.shapes[0].id, r.shapes[1].id);
});

test('도형 만들기: 채널 폭 · 프리셋', () => {
  const ray = makeShape(TOOL.ray, [{ t: '2026-01-05', p: 1.234 }, { t: '2026-01-06', p: 2 }], DEFAULT_STYLE);
  assert.equal(ray.type, 'trend');
  assert.equal(ray.extend, 'right');
  assert.equal(ray.pts[0].p, 1.23);
  const ch = makeShape(TOOL.channel, [{ t: 'a', p: 1 }, { t: 'b', p: 2 }, { t: 'c', p: 9 }], DEFAULT_STYLE, 5);
  assert.equal(ch.pts.length, 2);
  assert.equal(ch.d, 5);
});

test('되돌리기 · 다시하기 · 기록 없는 변경 · 한도', () => {
  const a = [{ ...makeShape(TOOL.hline, [{ t: '', p: 1 }], DEFAULT_STYLE) }];
  let h = historyOf([]);
  h = commitHistory(h, a);
  h = commitHistory(h, [], false); // 끄는 중간 모양
  assert.equal(h.past.length, 1);
  h = undoHistory(h);
  assert.deepEqual(h.now, []);
  h = redoHistory(h);
  assert.deepEqual(h.now, []);
  assert.equal(undoHistory(historyOf(a)).now, a);
  let big = historyOf([]);
  for (let i = 0; i < HISTORY_LIMIT + 20; i++) big = commitHistory(big, []);
  assert.equal(big.past.length, HISTORY_LIMIT);
  // 새로 바꾸면 다시하기 목록은 비운다
  const u = undoHistory(commitHistory(historyOf([]), a));
  assert.equal(commitHistory(u, a).future.length, 0);
});

test('통째 이동: 봉 · 가격만큼, 세로선은 날짜만', async () => {
  const { shiftPts } = await import('../src/components/chart-drawing/geometry');
  const ix = makeTimeIndex(daily, 'D');
  const pts = [{ t: '2026-01-05', p: 100 }, { t: '2026-01-07', p: 120 }];
  assert.deepEqual(shiftPts(pts, 'trend', 2, 10, ix), [{ t: '2026-01-07', p: 110 }, { t: '2026-01-09', p: 130 }]);
  assert.deepEqual(shiftPts(pts, 'vline', 1, 10, ix), [{ t: '2026-01-06', p: 100 }, { t: '2026-01-08', p: 120 }]);
  assert.deepEqual(shiftPts([{ t: '', p: 5 }], 'hline', 3, 1.5, ix), [{ t: '', p: 6.5 }]);
});

test('toSaved: 가로선 · 추세선은 옛 칸도 적고, 다시 읽으면 같은 도형', () => {
  const h = makeShape(TOOL.hline, [{ t: '2026-01-02', p: 100 }], DEFAULT_STYLE);
  h.text = '지지선';
  const tr = makeShape(TOOL.trend, [{ t: '2026-01-02', p: 100 }, { t: '2026-01-09', p: 120 }], DEFAULT_STYLE);
  const saved = [toSaved(h), toSaved(tr)];
  assert.equal(saved[0].price, 100);
  assert.equal(saved[0].label, '지지선');
  assert.deepEqual([saved[1].t1, saved[1].p1, saved[1].t2, saved[1].p2], ['2026-01-02', 100, '2026-01-09', 120]);
  const back = splitRaw(JSON.parse(JSON.stringify(saved)));
  assert.equal(back.unknown.length, 0);
  assert.deepEqual(back.shapes, [h, tr]);
});

test('splitRaw: 점이 모자라거나 칸 자료형이 틀린 v2 는 모르는 항목으로 보존', () => {
  const bad = [
    { id: 'a', v: 2, type: 'channel', pts: [{ t: '2026-01-02', p: 1 }], style: {}, d: 3 },
    { id: 'b', v: 2, type: 'fib', pts: [{ t: '2026-01-02', p: 1 }, { t: '2026-01-05', p: 2 }], style: {}, levels: 'x' },
  ];
  const r = splitRaw(bad);
  assert.equal(r.shapes.length, 0);
  assert.equal(r.unknown.length, 2);
});
