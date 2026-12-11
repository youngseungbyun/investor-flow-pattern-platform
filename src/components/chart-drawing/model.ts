/**
 * 차트 도형의 데이터 모양 · 도구 목록 · 구버전 변환 · 되돌리기 스택.
 * 화면과 무관한 순수 코드라 tests/drawing.test.ts 에서 바로 시험한다.
 */

/** 도형의 한 점. t 는 일봉 날짜(YYYY-MM-DD), p 는 가격(원). */
export interface Pt {
  t: string;
  p: number;
}

export type Dash = 'solid' | 'dash' | 'dot';
export type Extend = 'none' | 'right' | 'both';

export interface Style {
  /** 테마 토큰 이름('fg' · 'fg2' · 'gold' · 'ok' · 'up' · 'down', 라이트/다크를 따라감) 또는 '#rrggbb' */
  color: string;
  width: number;
  dash: Dash;
}

export type Kind =
  | 'trend'
  | 'hline'
  | 'hray'
  | 'vline'
  | 'rect'
  | 'channel'
  | 'fib'
  | 'measure'
  | 'text'
  | 'arrow';

export interface Shape {
  id: string;
  v: 2;
  type: Kind;
  pts: Pt[];
  style: Style;
  locked?: boolean;
  hidden?: boolean;
  /** 추세선 연장 */
  extend?: Extend;
  /** 추세선 정보 라벨 늘 보이기(고르거나 올리면 늘 보임) */
  info?: boolean;
  /** 사각형 · 채널 · 피보나치 채움 진하기 0 · 0.08 · 0.16 */
  fill?: number;
  /** 텍스트 내용(100자), 가로선 이름(20자) */
  text?: string;
  /** 가로선 · 가로 광선 가격축 라벨(기본 켜짐) */
  axisLabel?: boolean;
  /** 평행 채널 폭(가격). 평행선 = 기준선 + d. 기획서의 셋째 점 c 대신 폭으로 둔다(기준선을 고치면 평행선이 따라오게). */
  d?: number;
  /** 평행 채널 가운데 점선(기본 켜짐) */
  mid?: boolean;
  /** 피보나치 수준 켬/끔 */
  levels?: Array<{ v: number; on: boolean }>;
  /** 피보나치 뒤집기(0 과 1 을 바꿈) */
  reverse?: boolean;
  /** 피보나치 수준선 오른쪽 끝까지 */
  extendRight?: boolean;
  /** 피보나치 가격 표시(기본 켜짐) */
  showPrice?: boolean;
  /** 텍스트 글자 크기 12 · 14 · 16 */
  size?: number;
  /** 텍스트 바탕 채움 */
  bg?: boolean;
}

export type ToolId =
  | 'trend'
  | 'ray'
  | 'extended'
  | 'hline'
  | 'hray'
  | 'vline'
  | 'channel'
  | 'fib'
  | 'rect'
  | 'measure'
  | 'text'
  | 'arrow';

export type GroupId = 'lines' | 'fib' | 'shapes' | 'notes';

export interface ToolDef {
  id: ToolId;
  kind: Kind;
  name: string;
  group: GroupId;
  /** 그릴 때 찍는 점 수 */
  clicks: number;
  preset?: Partial<Shape>;
  /** Alt+키 단축키(사각형은 Alt+Shift+R) */
  key?: string;
}

export const TOOLS: ToolDef[] = [
  { id: 'trend', kind: 'trend', name: '추세선', group: 'lines', clicks: 2, preset: { extend: 'none' }, key: 'T' },
  { id: 'ray', kind: 'trend', name: '광선', group: 'lines', clicks: 2, preset: { extend: 'right' } },
  { id: 'extended', kind: 'trend', name: '연장선', group: 'lines', clicks: 2, preset: { extend: 'both' } },
  { id: 'hline', kind: 'hline', name: '가로선', group: 'lines', clicks: 1, key: 'H' },
  { id: 'hray', kind: 'hray', name: '가로 광선', group: 'lines', clicks: 1, key: 'J' },
  { id: 'vline', kind: 'vline', name: '세로선', group: 'lines', clicks: 1, key: 'V' },
  { id: 'channel', kind: 'channel', name: '평행 채널', group: 'fib', clicks: 3 },
  { id: 'fib', kind: 'fib', name: '피보나치 되돌림', group: 'fib', clicks: 2, key: 'F' },
  { id: 'rect', kind: 'rect', name: '사각형', group: 'shapes', clicks: 2, preset: { fill: 0.08 }, key: 'R' },
  { id: 'arrow', kind: 'arrow', name: '화살표', group: 'shapes', clicks: 2 },
  { id: 'text', kind: 'text', name: '텍스트', group: 'notes', clicks: 1 },
  { id: 'measure', kind: 'measure', name: '측정', group: 'notes', clicks: 2, key: 'M' },
];

export const TOOL = Object.fromEntries(TOOLS.map((t) => [t.id, t])) as Record<ToolId, ToolDef>;

export const GROUPS: Array<{ id: GroupId; name: string }> = [
  { id: 'lines', name: '선' },
  { id: 'fib', name: '채널 · 피보나치' },
  { id: 'shapes', name: '도형' },
  { id: 'notes', name: '메모 · 측정' },
];

export const KIND_NAME: Record<Kind, string> = {
  trend: '추세선',
  hline: '가로선',
  hray: '가로 광선',
  vline: '세로선',
  rect: '사각형',
  channel: '평행 채널',
  fib: '피보나치 되돌림',
  measure: '측정',
  text: '텍스트',
  arrow: '화살표',
};

/** 도형 이름. 추세선은 연장 모양에 따라 광선 · 연장선으로 부른다. */
export function shapeName(s: Shape): string {
  if (s.type === 'trend') return s.extend === 'right' ? '광선' : s.extend === 'both' ? '연장선' : '추세선';
  return KIND_NAME[s.type];
}

/** 색 팔레트(기획서 4.3). 토큰 색은 라이트/다크를 따라간다. */
export const PALETTE: Array<{ c: string; name: string }> = [
  { c: 'fg', name: '기본' },
  { c: 'fg2', name: '회색' },
  { c: 'gold', name: '금색' },
  { c: 'ok', name: '초록' },
  { c: 'up', name: '빨강' },
  { c: 'down', name: '파랑' },
  { c: '#a78bfa', name: '보라' },
  { c: '#fb923c', name: '주황' },
];

const TOKEN: Record<string, string> = {
  fg: 'var(--fg)',
  fg2: 'var(--fg-2)',
  gold: 'var(--gold)',
  ok: 'var(--ok)',
  up: 'var(--up)',
  down: 'var(--down)',
};
/** 저장된 색 → SVG/CSS 색 */
export const cssColor = (c: string) => TOKEN[c] ?? (/^#[0-9a-f]{3,8}$/i.test(c) ? c : 'var(--fg)');

export const DEFAULT_STYLE: Style = { color: 'fg', width: 2, dash: 'solid' };

/** 피보나치 되돌림 수준과 색. 1.618 · 2.618 은 기본 꺼짐. */
export const FIB_LEVELS: Array<{ level: number; color: string; on: boolean }> = [
  { level: 0, color: '#a2a2ad', on: true },
  { level: 0.236, color: '#fb923c', on: true },
  { level: 0.382, color: '#f2c14e', on: true },
  { level: 0.5, color: '#3ecf9a', on: true },
  { level: 0.618, color: '#22d3ee', on: true },
  { level: 0.786, color: '#a78bfa', on: true },
  { level: 1, color: '#a2a2ad', on: true },
  { level: 1.618, color: '#f472b6', on: false },
  { level: 2.618, color: '#f472b6', on: false },
];
export const fibOn = (s: Shape) =>
  FIB_LEVELS.map((l) => ({ ...l, on: s.levels?.find((x) => x?.v === l.level)?.on ?? l.on }));

export const uid = () => Math.random().toString(36).slice(2, 10);

export const round2 = (p: number) => Math.round(p * 100) / 100;

/** 도구 하나로 찍은 점들로 도형을 만든다. 채널의 셋째 점은 폭(d)으로 바꿔 넣는다(호출하는 쪽이 계산). */
export function makeShape(tool: ToolDef, pts: Pt[], style: Style, d?: number): Shape {
  const s: Shape = {
    id: uid(),
    v: 2,
    type: tool.kind,
    pts: pts.slice(0, Math.min(pts.length, 2)).map((q) => ({ t: q.t, p: round2(q.p) })),
    style: { ...style },
    ...tool.preset,
  };
  if (tool.kind === 'channel') s.d = round2(d ?? 0);
  return s;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * 저장된 배열을 v2 도형으로 올려 읽는다.
 * 구버전 { type:'hline', price, label } · { type:'trend', t1,p1,t2,p2 } 는 예전 모양 그대로 보이게 바꾼다
 * (예전 가로선은 전경색 2px 에 '지지선' 이름표, 추세선은 전경색 2px 실선).
 * 읽지 못하는 항목(v 가 2보다 큼 · 모르는 type · 깨진 값)은 지우지 않고 unknown 으로 돌려준다.
 * 저장할 때 다시 붙여서 다음 버전이 쓴 도형을 이 버전이 지우지 않게 한다.
 */
const ONE_POINT = new Set<Kind>(['hline', 'hray', 'vline', 'text']);

export function splitRaw(raw: unknown): { shapes: Shape[]; unknown: unknown[] } {
  const shapes: Shape[] = [];
  const unknown: unknown[] = [];
  if (!Array.isArray(raw)) return { shapes, unknown };
  const ids = new Set<string>();
  const idOf = (v: unknown) => {
    let id = typeof v === 'string' && v ? v : uid();
    while (ids.has(id)) id = uid();
    ids.add(id);
    return id;
  };
  for (const r of raw as Array<Record<string, unknown>>) {
    if (!r || typeof r !== 'object') continue;
    if (r.v === 2 && KIND_NAME[r.type as Kind] && Array.isArray(r.pts)) {
      const pts = r.pts as Pt[];
      // 종류마다 그리는 데 필요한 점 개수. 모자라면 그리지 않고 모르는 항목으로 보존한다(차트 전체 오류 방지).
      const need = ONE_POINT.has(r.type as Kind) ? 1 : 2;
      const badOpt =
        (r.d !== undefined && !isNum(r.d)) ||
        (r.fill !== undefined && !isNum(r.fill)) ||
        (r.text !== undefined && typeof r.text !== 'string') ||
        (r.levels !== undefined && !Array.isArray(r.levels));
      if (pts.length >= need && !badOpt && pts.every((q) => q && isNum(q.p))) {
        const st = (r.style ?? {}) as Partial<Style>;
        // 옛 코드용으로 같이 적은 칸(toSaved)은 버리고 pts 만 믿는다.
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { price, label, t1, p1, t2, p2, ...rest } = r;
        shapes.push({
          ...(rest as unknown as Shape),
          id: idOf(r.id),
          pts: pts.map((q) => ({ t: typeof q.t === 'string' ? q.t : '', p: q.p })),
          style: {
            color: typeof st.color === 'string' ? st.color : DEFAULT_STYLE.color,
            width: isNum(st.width) ? Math.min(4, Math.max(1, st.width)) : DEFAULT_STYLE.width,
            dash: st.dash === 'dash' || st.dash === 'dot' ? st.dash : 'solid',
          },
        });
        continue;
      }
    } else if (r.v === undefined && r.type === 'hline' && isNum(r.price)) {
      shapes.push({
        id: idOf(r.id),
        v: 2,
        type: 'hline',
        pts: [{ t: '', p: r.price }],
        style: { ...DEFAULT_STYLE },
        text: typeof r.label === 'string' ? r.label : '지지선',
      });
      continue;
    } else if (r.v === undefined && r.type === 'trend' && isDate(r.t1) && isDate(r.t2) && isNum(r.p1) && isNum(r.p2)) {
      shapes.push({
        id: idOf(r.id),
        v: 2,
        type: 'trend',
        pts: [
          { t: r.t1, p: r.p1 },
          { t: r.t2, p: r.p2 },
        ],
        style: { ...DEFAULT_STYLE },
        extend: 'none',
      });
      continue;
    }
    unknown.push(r);
  }
  return { shapes, unknown };
}

export const upgrade = (raw: unknown) => splitRaw(raw).shapes;

/**
 * 저장용 모양. 가로선 · 추세선에는 옛(v1) 칸도 같이 적는다.
 * 예전 배포로 되돌려도 옛 코드가 price · t1/p1/t2/p2 를 읽어 그대로 그리게 하려는 것이다.
 * 새 코드는 v: 2 항목에서 이 칸을 읽지 않는다.
 */
export function toSaved(s: Shape): Record<string, unknown> {
  if (s.type === 'hline') return { ...s, price: s.pts[0].p, label: s.text };
  if (s.type === 'trend' && s.pts[1]) return { ...s, t1: s.pts[0].t, p1: s.pts[0].p, t2: s.pts[1].t, p2: s.pts[1].p };
  return { ...s };
}

/* ───────── 되돌리기 · 다시하기 ───────── */

export interface History {
  past: Shape[][];
  now: Shape[];
  future: Shape[][];
}

export const HISTORY_LIMIT = 50;

export const historyOf = (now: Shape[]): History => ({ past: [], now, future: [] });

/** record=false 면 기록 없이 바꾼다(끄는 중간 모양). 끌기 시작 때 한 번만 기록하면 된다. */
export function commitHistory(h: History, next: Shape[], record = true): History {
  if (!record) return { ...h, now: next };
  return { past: [...h.past, h.now].slice(-HISTORY_LIMIT), now: next, future: [] };
}

export function undoHistory(h: History): History {
  if (h.past.length === 0) return h;
  return { past: h.past.slice(0, -1), now: h.past[h.past.length - 1], future: [h.now, ...h.future] };
}

export function redoHistory(h: History): History {
  if (h.future.length === 0) return h;
  return { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1) };
}
