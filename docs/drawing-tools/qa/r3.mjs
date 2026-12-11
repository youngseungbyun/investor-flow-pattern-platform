import { chromium, devices } from 'playwright';
const OUT = process.argv[2];
const BASE = 'http://localhost:3311/dev/chart';
const log = [];
const ok = (name, cond, extra = '') => log.push(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`);
const b = await chromium.launch();
const errs = [];
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dev-drawings-005930') ?? '[]').filter((x) => x.v === 2));

/* ── 모바일 375x812 터치 ── */
const ctx = await b.newContext({ ...devices['iPhone 13'], viewport: { width: 375, height: 812 } });
const m = await ctx.newPage();
m.on('pageerror', (e) => errs.push('m ' + e));
await m.goto(BASE); await m.waitForTimeout(1500);
await m.evaluate(() => localStorage.clear());
await m.goto(BASE); await m.waitForTimeout(1500);
const host = await m.locator('.chart-host').boundingBox();
const X = (f) => host.x + host.width * f, Y = (f) => host.y + (host.height - 130) * f;
const tb = await m.getByRole('toolbar', { name: '그리기 도구' }).boundingBox();
ok('모바일 도구 막대는 차트 아래 가로', tb.y > host.y + host.height - 5 && tb.width > 300, JSON.stringify(tb));
const btn = await m.getByRole('button', { name: '선택' }).boundingBox();
ok('모바일 버튼 44px', btn.width >= 44 && btn.height >= 44, `${btn.width}x${btn.height}`);
await m.screenshot({ path: `${OUT}/01-mobile-idle.png` });
// 그리기 모드 아닐 때 터치 끌기 = 차트 이동(도형 안 생김)
const n0 = (await stored(m)).length;
await m.touchscreen.tap(X(0.5), Y(0.5));
ok('선택 모드 탭은 도형 안 만듦', (await stored(m)).length === n0);
// 추세선: 도구 누르고 탭 두 번
await m.getByRole('button', { name: '추세선', exact: true }).tap();
await m.touchscreen.tap(X(0.25), Y(0.6)); await m.waitForTimeout(150);
await m.screenshot({ path: `${OUT}/02-mobile-drawing-hint.png` });
await m.touchscreen.tap(X(0.7), Y(0.3)); await m.waitForTimeout(900);
ok('모바일 탭으로 추세선', (await stored(m)).filter((x) => x.type === 'trend').length === 1);
const bar = m.getByRole('toolbar', { name: /속성$/ });
const bb = await bar.boundingBox();
ok('모바일 속성 막대는 도구 막대 위', bb && bb.y < tb.y + 60 && bb.y > host.y + host.height - 60, JSON.stringify(bb));
await m.screenshot({ path: `${OUT}/03-mobile-selected-propsbar.png` });
// 핸들 터치 영역
const hr = await m.locator('svg circle[r="22"]').count();
ok('모바일 핸들 잡히는 반지름 22(지름 44)', hr === 2, `n=${hr}`);
// 색 시트
await bar.getByRole('button', { name: '색', exact: true }).tap(); await m.waitForTimeout(200);
await m.screenshot({ path: `${OUT}/04-mobile-color-sheet.png` });
await m.getByRole('option', { name: '파랑' }).tap(); await m.waitForTimeout(900);
ok('모바일 색 바꿈', (await stored(m)).at(-1).style.color === 'down');
// 핸들 끌기(터치 이벤트 흉내)
const h1 = await m.locator('svg circle[r="22"]').nth(1).boundingBox();
const cdp = await ctx.newCDPSession(m);
const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
const before = (await stored(m)).at(-1).pts[1];
await touch('touchStart', h1.x + 22, h1.y + 22);
for (let i = 1; i <= 6; i++) { await touch('touchMove', h1.x + 22 - i * 8, h1.y + 22 + i * 8); await m.waitForTimeout(16); }
await touch('touchEnd'); await m.waitForTimeout(900);
const after = (await stored(m)).at(-1).pts[1];
ok('모바일 핸들 끌기', before.p !== after.p || before.t !== after.t, `${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
// 빈 곳 손가락 끌기 = 차트 이동(도형은 화면에서 같이 움직이고 저장값은 그대로)
const hx0 = Number(await m.locator('svg circle[r="22"]').nth(0).getAttribute('cx'));
const saved0 = JSON.stringify((await stored(m)).at(-1).pts);
await touch('touchStart', X(0.5), Y(0.9));
for (let i = 1; i <= 8; i++) { await touch('touchMove', X(0.5) + i * 12, Y(0.9)); await m.waitForTimeout(16); }
await touch('touchEnd'); await m.waitForTimeout(900);
const hx1 = Number(await m.locator('svg circle[r="22"]').nth(0).getAttribute('cx'));
ok('빈 곳 손가락 끌기는 차트 이동', Math.abs(hx1 - hx0) > 20 && JSON.stringify((await stored(m)).at(-1).pts) === saved0, `${hx0} -> ${hx1}`);
// 길게 누르기 메뉴
const line = m.locator('svg line[stroke="transparent"]').last(); const lb = await line.boundingBox();
const cx = lb.x + lb.width / 2, cy = lb.y + lb.height / 2;
await touch('touchStart', cx, cy); await m.waitForTimeout(700); await touch('touchEnd');
await m.waitForTimeout(200);
ok('길게 누르면 메뉴 시트', await m.getByRole('menu').isVisible());
await m.screenshot({ path: `${OUT}/05-mobile-longpress-sheet.png` });
await m.getByRole('menuitem', { name: '삭제' }).tap(); await m.waitForTimeout(900);
ok('시트에서 삭제', (await stored(m)).filter((x) => x.type === 'trend').length === 0);
// 목록 시트
await m.getByRole('button', { name: '도형 목록' }).tap(); await m.waitForTimeout(300);
await m.screenshot({ path: `${OUT}/06-mobile-list-sheet.png` });
await m.getByRole('button', { name: '목록 닫기' }).tap();
// 가로 스크롤 없음
const sw = await m.evaluate(() => document.documentElement.scrollWidth);
ok('모바일 가로 넘침 없음', sw <= 375, `scrollWidth=${sw}`);
await ctx.close();

/* ── 성능: 도형 100개 ── */
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
p.on('pageerror', (e) => errs.push(String(e)));
await p.goto(BASE + '?seed=many'); await p.waitForTimeout(2000);
await p.goto(BASE); await p.waitForTimeout(1500);
const label = await p.locator('svg[aria-label^="그린 도형"]').getAttribute('aria-label');
ok('도형 100개 불러옴', label === '그린 도형 100개', label);
const ph = await p.locator('.chart-host').boundingBox();
await p.evaluate(() => {
  window.__ft = []; let last = performance.now();
  const loop = (t) => { window.__ft.push(t - last); last = t; if (window.__ft.length < 400) requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
});
// 팬(끌기) 2초 + 휠 확대
await p.mouse.move(ph.x + ph.width * 0.5, ph.y + 150); await p.mouse.down();
for (let i = 0; i < 60; i++) { await p.mouse.move(ph.x + ph.width * 0.5 - i * 6, ph.y + 150 + (i % 5)); await p.waitForTimeout(16); }
await p.mouse.up();
for (let i = 0; i < 10; i++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(40); }
await p.waitForTimeout(500);
const ft = await p.evaluate(() => window.__ft.slice(5));
const sorted = [...ft].sort((a, c) => a - c);
const avg = ft.reduce((s, v) => s + v, 0) / ft.length;
const p95 = sorted[Math.floor(sorted.length * 0.95)];
ok('100개 팬 · 확대 프레임', p95 < 50, `평균 ${avg.toFixed(1)}ms · 95% ${p95.toFixed(1)}ms · 최대 ${sorted.at(-1).toFixed(1)}ms`);
await p.screenshot({ path: `${OUT}/07-100-shapes.png` });
// 키보드: Tab 으로 도구 막대 들어가 화살표 이동 · 포커스 표시
await p.goto(BASE); await p.waitForTimeout(1200);
await p.getByRole('button', { name: '선택' }).focus();
await p.keyboard.press('ArrowDown');
const focused = await p.evaluate(() => document.activeElement?.getAttribute('aria-label'));
ok('도구 막대 화살표 이동', !!focused && focused !== '선택', focused);
await p.screenshot({ path: `${OUT}/08-keyboard-focus.png`, clip: { x: 90, y: 190, width: 400, height: 300 } });
await p.keyboard.press('Enter'); await p.waitForTimeout(200);
ok('키보드로 도구 켬', (await p.getByRole('status').filter({ hasText: /Esc 로 취소/ }).count()) > 0);
ok('오류 없음', errs.length === 0, errs.slice(0, 3).join(' | '));
console.log(log.join('\n'));
await b.close();
