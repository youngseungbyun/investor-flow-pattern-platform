/**
 * 차트 도형의 데이터 모양 · 도구 목록 · 구버전 변환 · 되돌리기 스택.
 * 화면과 무관한 순수 코드라 tests/drawing.test.ts 에서 바로 시험한다.
 */

/** 도형의 한 점. t 는 일봉 날짜(YYYY-MM-DD), p 는 가격(원). */
export interface Pt {
  t: string;
  p: number;
}

export type Dash = 'solid' | 'dashed' | 'dotted';
export type Extend = 'none' | 'right' | 'both';

export interface Style {
  /** 'fg' 는 테마 전경색(어두운 화면에서 흰색, 밝은 화면에서 검정) */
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
  /** 추세선 정보 라벨(기울기 · 변화율 · 봉 수). 기본 켜짐 */
  info?: boolean;
  /** 사각형 · 채널 안쪽 연한 채움 */
  fill?: boolean;
  /** 텍스트 내용, 가로선 이름 */
  text?: string;
  /** 평행 채널 폭(가격). 평행선 = 기준선 + d */
  d?: number;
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

export type GroupId = 'lines' | 'fib' | 'shapes' | 'measure' | 'notes';

export interface ToolDef {
  id: ToolId;
  kind: Kind;
  name: string;
  group: GroupId;
  /** 그릴 때 찍는 점 수 */
  clicks: number;
  preset?: Partial<Shape>;
  /** Alt+키 단축키 */
  key?: string;
}

export const TOOLS: ToolDef[] = [
  { id: 'trend', kind: 'trend', name: '추세선', group: 'lines', clicks: 2, preset: { extend: 'none' }, key: 'T' },
  { id: 'ray', kind: 'trend', name: '광선', group: 'lines', clicks: 2, preset: { extend: 'right' } },
  { id: 'extended', kind: 'trend', name: '연장선', group: 'lines', clicks: 2, preset: { extend: 'both' } },
  { id: 'hline', kind: 'hline', name: '가로선', group: 'lines', clicks: 1, key: 'H' },
  { id: 'hray', kind: 'hray', name: '가로 광선', group: 'lines', clicks: 1, key: 'J' },
  { id: 'vline', kind: 'vline', name: '세로선', group: 'lines', clicks: 1, key: 'V' },
  { id: 'channel', kind: 'channel', name: '평행 채널', group: 'lines', clicks: 3, preset: { fill: true } },
  { id: 'fib', kind: 'fib', name: '피보나치 되돌림', group: 'fib', clicks: 2, key: 'F' },
  { id: 'rect', kind: 'rect', name: '사각형', group: 'shapes', clicks: 2, preset: { fill: true }, key: 'R' },
  { id: 'measure', kind: 'measure', name: '측정', group: 'measure', clicks: 2, key: 'M' },
  { id: 'text', kind: 'text', name: '텍스트', group: 'notes', clicks: 1, preset: { text: '메모' } },
  { id: 'arrow', kind: 'arrow', name: '화살표', group: 'notes', clicks: 2 },
];

export const TOOL = Object.fromEntries(TOOLS.map((t) => [t.id, t])) as Record<ToolId, ToolDef>;

export const GROUPS: Array<{ id: GroupId; name: string }> = [
  { id: 'lines', name: '선' },
  { id: 'fib', name: '피보나치' },
  { id: 'shapes', name: '도형' },
  { id: 'measure', name: '측정' },
  { id: 'notes', name: '메모' },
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

/** 색 팔레트. 'fg' 는 테마 전경색. 빨강 · 파랑은 상승 · 하락색과 같은 값이다. */
export const PALETTE = ['fg', '#ff5165', '#4a8dff', '#f2c14e', '#3ecf9a', '#b57cff', '#ff9f43', '#22d3ee'];

export const DEFAULT_STYLE: Style = { color: 'fg', width: 2, dash: 'solid' };

/** 피보나치 되돌림 기본 수준과 색 */
export const FIB_LEVELS: Array<{ level: number; color: string }> = [
  { level: 0, color: '#a2a2ad' },
  { level: 0.236, color: '#ff5165' },
  { level: 0.382, color: '#ff9f43' },
  { level: 0.5, color: '#3ecf9a' },
  { level: 0.618, color: '#22d3ee' },
  { level: 0.786, color: '#4a8dff' },
  { level: 1, color: '#a2a2ad' },
];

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
      if (pts.length > 0 && pts.every((q) => q && isNum(q.p))) {
        const st = (r.style ?? {}) as Partial<Style>;
        shapes.push({
          ...(r as unknown as Shape),
          id: idOf(r.id),
          pts: pts.map((q) => ({ t: typeof q.t === 'string' ? q.t : '', p: q.p })),
          style: {
            color: typeof st.color === 'string' ? st.color : DEFAULT_STYLE.color,
            width: isNum(st.width) ? st.width : DEFAULT_STYLE.width,
            dash: st.dash === 'dashed' || st.dash === 'dotted' ? st.dash : 'solid',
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

/* ───────── 되돌리기 · 다시하기 ───────── */

export interface History {
  past: Shape[][];
  now: Shape[];
  future: Shape[][];
}

export const HISTORY_LIMIT = 100;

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
