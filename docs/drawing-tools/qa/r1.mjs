import { chromium } from 'playwright';
const OUT = process.argv[2];
const BASE = 'http://localhost:3311/dev/chart';
const log = [];
const ok = (name, cond, extra = '') => { log.push(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errs = [];
page.on('pageerror', (e) => errs.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
await page.goto(BASE + '?seed=legacy');
await page.waitForTimeout(1500);
const host = await page.locator('.chart-host').boundingBox();
const svgCount = async () => page.evaluate(() => document.querySelectorAll('svg[aria-label^="그린 도형"] line[stroke="transparent"], svg[aria-label^="그린 도형"] rect[stroke]').length);
await page.screenshot({ path: `${OUT}/01-legacy-desktop.png` });
ok('legacy label 지지선', await page.locator('svg text', { hasText: '지지선' }).count() > 0);
ok('legacy label 저항', await page.locator('svg text', { hasText: '저항' }).count() > 0);
const n0 = await svgCount();
ok('legacy 도형 3개 그림', n0 === 3, `n=${n0}`);
// 추세선: 묶음 버튼(마지막 도구=추세선)
await page.getByRole('button', { name: '추세선', exact: true }).click();
await page.waitForTimeout(200);
const X = (f) => host.x + host.width * f, Y = (f) => host.y + host.height * f;
await page.mouse.move(X(0.35), Y(0.5));
await page.mouse.click(X(0.35), Y(0.5));
await page.mouse.move(X(0.6), Y(0.3), { steps: 5 });
await page.screenshot({ path: `${OUT}/02-trend-drawing-preview.png` });
await page.mouse.click(X(0.6), Y(0.3));
await page.waitForTimeout(300);
ok('추세선 추가', (await svgCount()) === 4);
await page.screenshot({ path: `${OUT}/03-trend-selected.png` });
// 핸들 끌기
const handle = page.locator('svg circle[r="11"]').nth(1);
const hb = await handle.boundingBox();
await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
await page.mouse.down();
await page.mouse.move(X(0.7), Y(0.2), { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(900);
await page.screenshot({ path: `${OUT}/04-trend-handle-moved.png` });
// 몸통 이동: 선의 가운데쯤
const line = await page.evaluate(() => {
  const ls = [...document.querySelectorAll('svg[aria-label^="그린 도형"] line[stroke="transparent"]')];
  const l = ls[ls.length - 1];
  return { x1: +l.getAttribute('x1'), y1: +l.getAttribute('y1'), x2: +l.getAttribute('x2'), y2: +l.getAttribute('y2') };
});
const mx = host.x + (line.x1 + line.x2) / 2, my = host.y + (line.y1 + line.y2) / 2;
const savesBefore = await page.evaluate(() => window.__saves);
await page.mouse.move(mx, my); await page.mouse.down();
for (let i = 1; i <= 20; i++) { await page.mouse.move(mx - i * 3, my + i * 3); await page.waitForTimeout(150); }
await page.mouse.up();
await page.waitForTimeout(1200);
const savesAfter = await page.evaluate(() => window.__saves);
ok('끄는 동안 저장 1번', savesAfter - savesBefore === 1, `saves ${savesBefore}->${savesAfter}`);
const line2 = await page.evaluate(() => { const ls = [...document.querySelectorAll('svg[aria-label^="그린 도형"] line[stroke="transparent"]')]; const l = ls[ls.length - 1]; return +l.getAttribute('x1'); });
ok('몸통 이동', Math.abs(line2 - line.x1) > 20, `${line.x1}->${line2}`);
await page.screenshot({ path: `${OUT}/05-trend-body-moved.png` });
// 가로선 Alt+H
await page.keyboard.press('Alt+KeyH');
await page.mouse.click(X(0.5), Y(0.7));
await page.waitForTimeout(300);
// 세로선 / 가로 광선 via flyout
await page.getByRole('button', { name: '선 도구 목록 열기' }).click();
await page.screenshot({ path: `${OUT}/06-flyout.png` });
await page.getByRole('menuitemradio', { name: /세로선/ }).click();
await page.mouse.click(X(0.45), Y(0.4));
await page.getByRole('button', { name: '선 도구 목록 열기' }).click();
await page.getByRole('menuitemradio', { name: /가로 광선/ }).click();
await page.mouse.click(X(0.3), Y(0.25));
// 사각형 (끌어서)
await page.getByRole('button', { name: '사각형', exact: true }).click();
await page.mouse.move(X(0.2), Y(0.35)); await page.mouse.down();
await page.mouse.move(X(0.3), Y(0.55), { steps: 6 }); await page.mouse.up();
await page.waitForTimeout(900);
ok('도형 8개', (await svgCount()) === 8, `n=${await svgCount()}`);
await page.screenshot({ path: `${OUT}/07-all-r1-tools.png` });
// 삭제: 선택된 사각형 Delete
await page.keyboard.press('Delete');
await page.waitForTimeout(900);
ok('Delete 삭제', (await svgCount()) === 7);
// 저장 확인 & 새로고침
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('dev-drawings-005930')));
ok('저장 v2 + 모르는 항목 보존', saved.filter((x) => x.v === 2).length === 7 && saved.some((x) => x.v === 3), `len=${saved.length}`);
await page.goto(BASE); await page.waitForTimeout(1500);
ok('새로고침 뒤 남음', (await svgCount()) === 7);
await page.screenshot({ path: `${OUT}/08-after-reload.png` });
// 주봉 / 월봉
await page.getByRole('button', { name: '주봉' }).click(); await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/09-weekly.png` });
await page.getByRole('button', { name: '월봉' }).click(); await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/10-monthly.png` });
await page.getByRole('button', { name: '일봉' }).click(); await page.waitForTimeout(800);
// 모두 지우기 확인창
await page.getByRole('button', { name: /도형 모두 지우기/ }).click();
await page.waitForTimeout(200);
await page.screenshot({ path: `${OUT}/11-clear-confirm.png` });
await page.getByRole('button', { name: '취소' }).click();
// 툴팁
await page.locator('[role=toolbar] button').nth(1).hover(); await page.waitForTimeout(600);
await page.screenshot({ path: `${OUT}/12-tooltip.png`, clip: { x: 0, y: host.y - 10, width: 500, height: 300 } });
// 저장 실패
await page.goto(BASE + '?fail=save'); await page.waitForTimeout(1200);
await page.keyboard.press('Alt+KeyH'); await page.mouse.click(X(0.5), Y(0.6));
await page.waitForTimeout(1500);
await page.screenshot({ path: `${OUT}/13-save-retrying.png`, clip: { x: 0, y: 0, width: 1440, height: 200 } });
ok('재시도 문구', await page.getByText('다시 시도하는 중').count() > 0);
await page.goto(BASE + '?fail=load'); await page.waitForTimeout(1200);
ok('불러오기 실패 문구', await page.getByText('도형을 못 불러왔어요').count() > 0);
await page.screenshot({ path: `${OUT}/14-load-error.png`, clip: { x: 0, y: 0, width: 1440, height: 200 } });
// 라이트 모드
await page.goto(BASE); await page.waitForTimeout(1200);
await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light')); await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/15-light.png` });
// 모바일
const m = await b.newPage({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
m.on('pageerror', (e) => errs.push('mobile ' + e));
await m.goto(BASE); await m.waitForTimeout(1500);
await m.screenshot({ path: `${OUT}/16-mobile.png`, fullPage: false });
ok('콘솔 오류 없음', errs.length === 0, errs.slice(0, 3).join(' | '));
console.log(log.join('\n'));
await b.close();
