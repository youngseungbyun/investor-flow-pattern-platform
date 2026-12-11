import { chromium } from 'playwright';
const OUT = process.argv[2];
const BASE = 'http://localhost:3311/dev/chart';
const log = [];
const ok = (name, cond, extra = '') => log.push(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`);
const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errs = [];
page.on('dialog', (d) => { if (d.type() !== 'beforeunload') errs.push('dialog ' + d.type()); d.accept(); });
page.on('pageerror', (e) => errs.push(String(e)));
page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));
const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('dev-drawings-005930') ?? '[]'));
const last2 = async () => (await stored()).filter((x) => x.v === 2 && x.type !== 'gann').at(-1);
const shot = (n, clip) => page.screenshot({ path: `${OUT}/${n}.png`, ...(clip ? { clip } : {}) });
await page.goto(BASE + '?seed=legacy');
await page.evaluate(() => localStorage.removeItem('chart-drawing-prefs'));
await page.reload(); await page.waitForTimeout(1500);
const host = await page.locator('.chart-host').boundingBox();
const X = (f) => host.x + host.width * f, Y = (f) => host.y + host.height * 0.85 * f;
const pick = async (group, tool) => {
  await page.getByRole('button', { name: `${group} 도구 목록 열기` }).click();
  await page.getByRole('menuitemradio', { name: new RegExp(`^.*${tool}`) }).first().click();
};
const esc = () => page.keyboard.press('Escape');
const n = async () => (await stored()).filter((x) => x.v === 2).length;
const settle = () => page.waitForTimeout(900);

ok('자석 처음 꺼짐', (await page.getByRole('button', { name: '자석' }).getAttribute('aria-pressed')) === 'false');
// 1 추세선 끌어서 그리기
await pick('선', '추세선');
await page.mouse.move(X(0.3), Y(0.6)); await page.mouse.down(); await page.mouse.move(X(0.55), Y(0.35), { steps: 8 }); await page.mouse.up();
await settle();
ok('추세선 끌어서 그리기', (await n()) === 4);
const bar = page.getByRole('toolbar', { name: '추세선 속성' });
ok('속성 막대 뜸', await bar.isVisible());
ok('정보 라벨(봉 · %)', (await page.locator('svg text').filter({ hasText: /봉당/ }).count()) > 0);
await shot('01-trend-selected-propsbar-info');
await bar.getByRole('button', { name: '연장 없음' }).click();
await page.getByRole('button', { name: '오른쪽 연장' }).click();
await settle();
ok('양쪽 연장 저장', (await last2()).extend === 'both');
await page.getByRole('button', { name: '색', exact: true }).click(); await page.waitForTimeout(200);
ok('색 팝오버 8색', (await page.locator('[role=option]').count()) === 8, String(await page.locator('[role=option]').count()));
await shot('02-color-popover');
await page.getByRole('option', { name: '금색' }).click();
await page.getByRole('button', { name: /두께/ }).click();
await page.getByRole('button', { name: '3px' }).click();
await page.getByRole('button', { name: '파선' }).click();
await settle();
const st = (await last2()).style;
ok('색 · 두께 · 선 종류', st.color === 'gold' && st.width === 3 && st.dash === 'dash', JSON.stringify(st));
await shot('03-trend-extended-gold-dash');
// 되돌리기 · 다시하기
await page.keyboard.press('Control+KeyZ'); await settle();
ok('되돌리기', (await last2()).style.dash === 'solid');
await page.keyboard.press('Control+Shift+KeyZ'); await settle();
ok('다시하기', (await last2()).style.dash === 'dash');
await esc();
// 2 가로선 + 가격 입력 + 이름
await page.keyboard.press('Alt+KeyH'); await page.mouse.click(X(0.5), Y(0.75)); await settle();
const pin = page.getByLabel('가격 입력(원)');
await pin.fill('200000'); await pin.press('Enter'); await settle();
ok('가로선 가격 입력', (await stored()).some((x) => x.type === 'hline' && x.pts[0].p === 200000));
ok('가격축 라벨 200,000', (await page.locator('svg text', { hasText: '200,000' }).count()) > 0);
await page.getByRole('button', { name: '이름 고치기' }).click();
await page.keyboard.type('돌파 확인선'); await page.keyboard.press('Enter'); await settle();
ok('가로선 이름', (await page.locator('svg text', { hasText: '돌파 확인선' }).count()) > 0);
await shot('04-hline-price-name');
// 가로선 핸들 끌기 → 가격 바뀜
const hh = page.locator('svg circle[r="8"]').first(); const hb = await hh.boundingBox();
await page.mouse.move(hb.x + 8, hb.y + 8); await page.mouse.down(); await page.mouse.move(hb.x + 8, hb.y - 60, { steps: 5 }); await page.mouse.up(); await settle();
ok('가로선 끌어서 가격 변경', !(await stored()).some((x) => x.type === 'hline' && x.pts[0].p === 200000));
await esc();
// 3 세로선 · 가로 광선 · 몸통 이동
await pick('선', '세로선'); await page.mouse.click(X(0.42), Y(0.5)); await settle();
const v0 = (await last2()).pts[0].t;
await page.mouse.move(X(0.42), Y(0.3)); await page.mouse.down(); await page.mouse.move(X(0.47), Y(0.5), { steps: 5 }); await page.mouse.up(); await settle();
ok('세로선 이동(날짜만)', (await last2()).pts[0].t !== v0);
await esc();
await pick('선', '가로 광선'); await page.mouse.click(X(0.25), Y(0.2)); await settle();
await esc();
// 4 사각형 네 모서리
await pick('도형', '사각형');
await page.mouse.move(X(0.15), Y(0.3)); await page.mouse.down(); await page.mouse.move(X(0.25), Y(0.5), { steps: 6 }); await page.mouse.up(); await settle();
ok('사각형 핸들 4개', (await page.locator('svg circle[r="8"]').count()) === 4);
const c3 = await page.locator('svg circle[r="8"]').nth(2).boundingBox();
await page.mouse.move(c3.x + 8, c3.y + 8); await page.mouse.down(); await page.mouse.move(c3.x - 30, c3.y + 30, { steps: 5 }); await page.mouse.up(); await settle();
await shot('05-rect-four-corners');
await page.getByRole('toolbar', { name: '사각형 속성' }).getByRole('button', { name: /채움/ }).click(); await settle();
ok('사각형 채움 바꿈', (await last2()).fill === 0.16);
await esc();
// 5 평행 채널
await pick('채널 · 피보나치', '평행 채널');
await page.mouse.click(X(0.6), Y(0.75)); await page.mouse.click(X(0.85), Y(0.55)); await page.mouse.move(X(0.85), Y(0.4)); await page.mouse.click(X(0.8), Y(0.4)); await settle();
const ch = (await last2());
ok('평행 채널', ch.type === 'channel' && ch.d > 0, `d=${ch.d}`);
await shot('06-channel');
await esc();
// 6 피보나치
await pick('채널 · 피보나치', '피보나치');
await page.mouse.click(X(0.62), Y(0.9)); await page.mouse.click(X(0.75), Y(0.15)); await settle();
const fibTexts = await page.locator('svg text').filter({ hasText: /^(0|0\.236|0\.382|0\.5|0\.618|0\.786|1) \(/ }).count();
ok('피보나치 7수준', fibTexts === 7, `n=${fibTexts}`);
const f = (await last2());
const want618 = f.pts[1].p + (f.pts[0].p - f.pts[1].p) * 0.618;
const lbl = await page.locator('svg text').filter({ hasText: /^0\.618 \(/ }).textContent();
ok('0.618 가격 계산값', lbl.includes(new Intl.NumberFormat('ko-KR').format(Math.round(want618))), lbl);
await shot('07-fib');
await page.getByRole('toolbar', { name: '피보나치 되돌림 속성' }).getByRole('button', { name: '뒤집기' }).click(); await settle();
ok('피보나치 뒤집기', (await last2()).reverse === true);
await esc();
// 7 측정
await page.keyboard.press('Alt+KeyM');
await page.mouse.click(X(0.35), Y(0.85)); await page.mouse.click(X(0.45), Y(0.65)); await settle();
const mtext = await page.locator('svg text').filter({ hasText: /원 \(.*%\) · \d+봉 · \d+일/ }).first().textContent().catch(() => '');
ok('측정 라벨', /봉 · \d+일/.test(mtext), mtext);
await shot('08-measure');
await esc();
// 8 텍스트
await pick('메모 · 측정', '텍스트'); await page.mouse.click(X(0.1), Y(0.1));
await page.keyboard.type('실적 발표 전'); await page.keyboard.press('Enter'); await settle();
ok('텍스트', (await stored()).some((x) => x.type === 'text' && x.text === '실적 발표 전'));
await esc();
await pick('메모 · 측정', '텍스트'); await page.mouse.click(X(0.1), Y(0.3)); await page.keyboard.press('Enter'); await settle();
ok('빈 텍스트는 안 만듦', (await stored()).filter((x) => x.type === 'text').length === 1);
// 8-2 글 고치기 · 100자 · 몸통 이동
const tEl = page.locator('svg text', { hasText: '실적 발표 전' }); const tb0 = await tEl.boundingBox();
await page.mouse.dblclick(tb0.x + 10, tb0.y + tb0.height / 2); await page.waitForTimeout(200);
const ta = page.locator('textarea'); await ta.fill('가'.repeat(120));
ok('글 100자 제한', (await ta.inputValue()).length === 100, String((await ta.inputValue()).length));
await ta.fill('실적 발표 전 확인'); await ta.press('Enter'); await settle();
ok('글 고치기', (await stored()).some((x) => x.type === 'text' && x.text === '실적 발표 전 확인'));
const tp0 = JSON.stringify((await stored()).find((x) => x.type === 'text').pts);
const tb1 = await page.locator('svg text', { hasText: '실적 발표 전 확인' }).boundingBox();
await page.mouse.move(tb1.x + 10, tb1.y + tb1.height / 2); await page.mouse.down(); await page.mouse.move(tb1.x + 90, tb1.y + 40, { steps: 6 }); await page.mouse.up(); await settle();
ok('텍스트 몸통 이동', JSON.stringify((await stored()).find((x) => x.type === 'text').pts) !== tp0);
const rp0 = JSON.stringify((await stored()).find((x) => x.type === 'rect').pts);
await page.mouse.move(X(0.2), Y(0.4)); await page.mouse.down(); await page.mouse.move(X(0.23), Y(0.45), { steps: 6 }); await page.mouse.up(); await settle();
ok('사각형 몸통 이동', JSON.stringify((await stored()).find((x) => x.type === 'rect').pts) !== rp0);
await esc();
// 9 화살표
await pick('도형', '화살표'); await page.mouse.click(X(0.5), Y(0.15)); await page.mouse.click(X(0.53), Y(0.3)); await settle();
ok('화살표', (await last2()).type === 'arrow');
await esc(); await page.mouse.click(X(0.99), Y(0.02));
await shot('09-all-tools');
// 10 우클릭 메뉴 · 잠금
const arrowHit = page.locator('svg line[stroke="transparent"]').last(); const ab = await arrowHit.boundingBox();
await page.mouse.click(ab.x + ab.width / 2, ab.y + ab.height / 2, { button: 'right' });
await shot('10-context-menu');
await page.getByRole('menuitem', { name: '잠그기' }).click(); await settle();
await page.keyboard.press('Delete'); await settle();
ok('잠근 도형 Delete 안 먹음', (await last2()).type === 'arrow' && (await last2()).locked === true);
ok('잠금 표시', (await page.locator('svg foreignObject').count()) > 0);
await shot('11-locked');
await page.mouse.click(X(0.04), Y(0.45), { button: 'right' }); await page.waitForTimeout(200);
ok('빈 곳 우클릭 메뉴', await page.getByRole('menuitem', { name: '도형 목록' }).isVisible());
await shot('12-empty-menu');
await esc();
// 11 목록 · 도움말
await page.getByRole('button', { name: '도형 목록' }).click(); await page.waitForTimeout(300);
await shot('13-list-panel');
await page.getByRole('button', { name: '목록 닫기' }).click();
await page.mouse.move(5, 5); await page.mouse.move(X(0.5), Y(0.5), { steps: 3 }); await page.keyboard.press('Shift+Slash'); await page.waitForTimeout(300);
await shot('14-help');
await esc();
// 12 자석
await page.getByRole('button', { name: '자석' }).click();
await page.keyboard.press('Alt+KeyH'); await page.mouse.click(X(0.8), Y(0.5)); await settle();
const bars = (await (await fetch('http://localhost:3311/dev/chart')).ok) ? null : null;
const mp = (await stored()).filter((x) => x.type === 'hline').at(-1).pts[0].p;
ok('자석 켜면 정수 OHLC 가격', Number.isInteger(mp) && mp % 100 === 0, `p=${mp}`);
await page.getByRole('button', { name: '자석' }).click();
await esc();
// 13 Esc 취소 · 연속 그리기
const before = await n();
await page.keyboard.press('Alt+KeyT'); await page.mouse.click(X(0.3), Y(0.3)); await esc(); await settle();
ok('그리다 Esc 취소', (await n()) === before);
await page.getByRole('button', { name: '연속 그리기' }).click();
await page.keyboard.press('Alt+KeyH'); await page.mouse.click(X(0.3), Y(0.12)); await page.mouse.click(X(0.3), Y(0.18)); await settle();
ok('연속 그리기', (await n()) === before + 2);
await esc(); await page.getByRole('button', { name: '연속 그리기' }).click();
// 14 Ctrl+끌기 복제 · 화살표 키
const cnt = await n();
const hl = page.locator('svg line[stroke="transparent"]').nth(1); const hlb = await hl.boundingBox();
await page.keyboard.down('Control');
await page.mouse.move(hlb.x + 300, hlb.y + hlb.height / 2); await page.mouse.down(); await page.mouse.move(hlb.x + 300, hlb.y + 60, { steps: 5 }); await page.mouse.up();
await page.keyboard.up('Control'); await settle();
ok('Ctrl+끌기 복제', (await n()) === cnt + 1, `${cnt}->${await n()} ${JSON.stringify((await stored()).map((x) => x.type + (x.locked ? 'L' : '')))}`);
await page.screenshot({ path: '/tmp/ctrl.png' });
const last = await last2();
await page.keyboard.press('ArrowUp'); await settle();
ok('화살표 키 이동', (await last2()).pts[0].p > last.pts[0].p, `${last.type} ${last.pts[0].p} -> ${(await last2()).pts[0].p} focus=${await page.evaluate(() => document.activeElement?.tagName + ':' + document.activeElement?.getAttribute('aria-label'))}`);
// 15 새로고침 · 주봉 · 월봉
const total = await n();
await page.goto(BASE); await page.waitForTimeout(1500);
const lab = await page.locator('svg[aria-label^="그린 도형"]').getAttribute('aria-label');
ok('새로고침 뒤 전부 남음', lab === `그린 도형 ${total}개`, `${lab} vs ${total}`);
await shot('15-after-reload');
await page.getByRole('button', { name: '주봉' }).click(); await page.waitForTimeout(800); await shot('16-weekly');
await page.getByRole('button', { name: '월봉' }).click(); await page.waitForTimeout(800); await shot('17-monthly');
await page.getByRole('button', { name: '일봉' }).click(); await page.waitForTimeout(500);
// 16 모두 지우기 확인 창(빨강 아님)
await page.getByRole('button', { name: /도형 모두 지우기/ }).click(); await page.waitForTimeout(200);
await shot('18-clear-confirm');
await page.getByRole('button', { name: '취소' }).click();
// 17 저장 실패: 3번 재시도 뒤 [다시 시도], 413
await page.goto(BASE + '?fail=save'); await page.waitForTimeout(1200); await page.mouse.move(5, 5); await page.mouse.move(X(0.5), Y(0.5), { steps: 3 });
await page.keyboard.press('Alt+KeyH'); await page.mouse.click(X(0.5), Y(0.6));
await page.waitForTimeout(19500);
ok('3번 실패 뒤 다시 시도 버튼', await page.getByRole('button', { name: '다시 시도' }).isVisible());
await shot('19-save-failed-retry', { x: 0, y: 0, width: 1440, height: 160 });
await page.goto(BASE + '?fail=413'); await page.waitForTimeout(1200); await page.mouse.move(5, 5); await page.mouse.move(X(0.5), Y(0.5), { steps: 3 });
await page.keyboard.press('Alt+KeyH'); await page.mouse.click(X(0.5), Y(0.6)); await page.waitForTimeout(1500);
ok('413 문구', await page.getByText('도형이 너무 많아 저장 못 했어요').isVisible());
await shot('20-413', { x: 0, y: 0, width: 1440, height: 160 });
await page.goto(BASE + '?seed=legacy'); await page.waitForTimeout(1200);
await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light')); await page.waitForTimeout(600);
await page.mouse.click(X(0.3), Y(0.6) - 2);
await shot('21-light');
ok('콘솔 오류 없음', errs.length === 0, errs.slice(0, 3).join(' | '));
console.log(log.join('\n'));
await b.close();
