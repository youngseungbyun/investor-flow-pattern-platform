'use client';

/**
 * 차트 위 드로잉 도구: 왼쪽 도구 막대 + SVG 도형 층 + 선택 · 이동 · 핸들.
 *
 * 도형은 날짜 · 가격으로 저장하고, 그릴 때마다 차트 좌표로 바꾼다(geometry.ts).
 * 차트가 움직였는지는 requestAnimationFrame 으로 좌표 몇 개만 비교해 알아낸다.
 * 가격축만 끌어 늘리는 경우처럼 차트가 이벤트를 주지 않는 변화도 놓치지 않기 위해서다.
 */
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  Cursor,
  Eye,
  EyeSlash,
  Magnet,
  PushPin,
  Trash,
} from '@phosphor-icons/react/dist/ssr';
import type { IChartApi, ISeriesApi, Logical } from 'lightweight-charts';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { extendSeg, makeTimeIndex, shiftPts, snapPrice, won, type TF, type TimeIndex } from './geometry';
import { TOOL_ICON } from './icons';
import {
  DEFAULT_STYLE,
  GROUPS,
  TOOL,
  TOOLS,
  makeShape,
  shapeName,
  type GroupId,
  type Pt,
  type Shape,
  type ToolDef,
  type ToolId,
} from './model';
import type { DrawingStore, SaveStatus } from './useDrawings';

export interface DrawBar {
  date: string;
  o: number;
  h: number;
  l: number;
  c: number;
}

interface XY {
  x: number;
  y: number;
}

/** 지금 화면의 좌표 변환 묶음 */
interface Viewport {
  /** 캔들 칸(가격축 왼쪽) 폭 · 높이 */
  w: number;
  h: number;
  axisW: number;
  /** 시간축이 시작하는 y */
  timeY: number;
  ix: TimeIndex;
  x(t: string): number | null;
  y(p: number): number | null;
  L(x: number): number;
  P(y: number): number;
  toPt(x: number, y: number, snap: boolean): Pt | null;
}

/** R1 에서 쓰는 도구 */
const ENABLED: ToolId[] = ['trend', 'ray', 'extended', 'hline', 'hray', 'vline', 'rect'];

const col = (c: string) => (c === 'fg' ? 'var(--fg)' : c);
const dashOf = (dash: string, w: number) =>
  dash === 'dashed' ? `${w * 3} ${w * 2}` : dash === 'dotted' ? `${w} ${w * 1.6}` : undefined;
const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export default function DrawingLayer({
  chart,
  series,
  bars,
  tf,
  store,
  children,
}: {
  chart: IChartApi | null;
  series: ISeriesApi<'Candlestick'> | null;
  bars: DrawBar[];
  tf: TF;
  store: DrawingStore;
  children: ReactNode;
}) {
  const { change } = store;
  /** 끄는 동안의 도형. 놓을 때 한 번만 기록 · 저장한다. */
  const [live, setLive] = useState<Shape | null>(null);
  const shapes = live ? store.shapes.map((s) => (s.id === live.id ? live : s)) : store.shapes;
  const wrapRef = useRef<HTMLDivElement>(null);
  const clipId = useId().replace(/:/g, '');

  const [toolId, setToolId] = useState<ToolId | null>(null);
  const [groupTool, setGroupTool] = useState<Record<GroupId, ToolId>>({
    lines: 'trend',
    fib: 'fib',
    shapes: 'rect',
    measure: 'measure',
    notes: 'text',
  });
  const [flyout, setFlyout] = useState<GroupId | null>(null);
  const [draft, setDraft] = useState<{ pts: Pt[]; hover: Pt | null; down?: XY } | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [magnet, setMagnet] = useState(true);
  const [sticky, setSticky] = useState(false);
  const [showAll, setShowAll] = useState(true);
  const [confirmClear, setConfirmClear] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // 마지막 도구 · 연속 그리기 · 자석은 이 브라우저에 기억한다(종목과 무관).
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem('chart-drawing-prefs') ?? '{}') as {
        magnet?: boolean;
        sticky?: boolean;
        groupTool?: Partial<Record<GroupId, ToolId>>;
      };
      if (typeof v.magnet === 'boolean') setMagnet(v.magnet);
      if (typeof v.sticky === 'boolean') setSticky(v.sticky);
      if (v.groupTool) setGroupTool((g) => ({ ...g, ...v.groupTool }));
    } catch {
      /* 저장소를 못 쓰면 기본값 */
    }
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem('chart-drawing-prefs', JSON.stringify({ magnet, sticky, groupTool }));
    } catch {
      /* 무시 */
    }
  }, [magnet, sticky, groupTool]);
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 1500);
    return () => window.clearTimeout(id);
  }, [notice]);
  const tool = toolId ? TOOL[toolId] : null;

  /* ─── 차트가 움직이면 다시 그린다 ─── */
  const [, setFrame] = useState(0);
  const refPrice = bars.length ? bars[bars.length - 1].c : 0;
  useEffect(() => {
    if (!chart || !series) return;
    let raf = 0;
    let last = '';
    const loop = () => {
      const ts = chart.timeScale();
      const sig = [
        ts.logicalToCoordinate(0 as Logical),
        ts.options().barSpacing,
        ts.width(),
        series.priceToCoordinate(refPrice),
        series.priceToCoordinate(refPrice * 1.1),
        chart.panes()[0]?.getHeight(),
        wrapRef.current?.clientHeight,
      ].join(',');
      if (sig !== last) {
        last = sig;
        setFrame((f) => f + 1);
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [chart, series, refPrice]);

  const ix = useMemo(() => makeTimeIndex(bars.map((b) => b.date), tf), [bars, tf]);

  let vp: Viewport | null = null;
  if (chart && series && bars.length > 0) {
    const ts = chart.timeScale();
    const w = ts.width();
    const h = chart.panes()[0]?.getHeight() ?? 0;
    const total = wrapRef.current?.clientHeight ?? h;
    vp = {
      w,
      h,
      axisW: chart.priceScale('right').width(),
      timeY: total - ts.height(),
      ix,
      x: (t) => ts.logicalToCoordinate(ix.idxOf(t) as Logical),
      y: (p) => series.priceToCoordinate(p),
      L: (x) => ts.coordinateToLogical(x) ?? 0,
      P: (y) => series.coordinateToPrice(y) ?? 0,
      toPt(x, y, snap) {
        const lg = ts.coordinateToLogical(x);
        const free = series.coordinateToPrice(y);
        if (lg === null || free === null) return null;
        const i = Math.round(lg);
        const p = snap ? snapPrice(bars[i], y, (q) => series.priceToCoordinate(q), free) : free;
        return { t: ix.dateOf(i), p };
      },
    };
  }
  const vpRef = useRef(vp);
  vpRef.current = vp;
  const shapesRef = useRef(store.shapes);
  shapesRef.current = store.shapes;

  const rel = useCallback((e: { clientX: number; clientY: number }): XY => {
    const r = wrapRef.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  }, []);

  /* ─── 도구 고르기 ─── */
  const pickTool = useCallback((id: ToolId | null) => {
    setToolId(id);
    setDraft(null);
    setFlyout(null);
    if (id) {
      setSel(null);
      setGroupTool((g) => ({ ...g, [TOOL[id].group]: id }));
    }
  }, []);

  // 그리는 동안은 끌어서 차트 옮기기를 막는다(휠 확대는 그대로).
  useEffect(() => {
    if (!chart) return;
    chart.applyOptions({
      handleScroll: !toolId,
      handleScale: toolId ? { mouseWheel: true, pinch: false, axisPressedMouseMove: true, axisDoubleClickReset: true } : true,
    });
  }, [chart, toolId]);

  /* ─── 그리기 ─── */
  const finish = useCallback(
    (t: ToolDef, pts: Pt[]) => {
      setDraft(null);
      // 같은 자리에 두 번 누른 것은 도형이 아니다(화면에서 4px 안).
      const v = vpRef.current;
      if (t.clicks >= 2 && v) {
        const a = { x: v.x(pts[0].t) ?? 0, y: v.y(pts[0].p) ?? 0 };
        const b = { x: v.x(pts[1].t) ?? 0, y: v.y(pts[1].p) ?? 0 };
        const flat = (t.kind === 'rect' || t.kind === 'measure') && (Math.abs(a.x - b.x) < 1 || Math.abs(a.y - b.y) < 1);
        if (dist(a, b) < 4 || flat) {
          setNotice('두 점이 너무 가까워요. 조금 더 떨어뜨려 주세요');
          return;
        }
      }
      const s = makeShape(t, pts, DEFAULT_STYLE);
      change([...shapesRef.current, s]);
      setSel(s.id);
      if (!sticky) setToolId(null);
    },
    [change, sticky],
  );

  const downRef = useRef<XY | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    const q = rel(e);
    downRef.current = q;
    if (!tool || !vp || !store.ready || e.button !== 0) return;
    if (q.x > vp.w || q.y > vp.h) return;
    const pt = vp.toPt(q.x, q.y, magnet !== (e.ctrlKey || e.metaKey));
    if (!pt) return;
    e.preventDefault();
    const pts = [...(draft?.pts ?? []), pt];
    if (pts.length >= tool.clicks) {
      // 이 누름으로 끝났으니 손을 뗄 때 선택 해제로 읽지 않게 한다.
      downRef.current = null;
      finish(tool, pts);
    } else setDraft({ pts, hover: pt, down: q });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!tool || !vp) return;
    const q = rel(e);
    if (q.x > vp.w || q.y > vp.h) return;
    const pt = vp.toPt(q.x, q.y, magnet !== (e.ctrlKey || e.metaKey));
    setDraft((d) => ({ pts: d?.pts ?? [], down: d?.down, hover: pt }));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const q = rel(e);
    if (!tool) {
      // 빈 곳을 누르면(끌지 않고) 선택을 푼다.
      if (downRef.current && dist(q, downRef.current) < 4) setSel(null);
      return;
    }
    // 끌어서 그리기: 첫 점을 누른 채 끌다가 놓으면 거기가 둘째 점.
    if (!vp || !draft || draft.pts.length !== 1 || !draft.down || tool.clicks < 2) return;
    if (dist(q, draft.down) < 8) return;
    const pt = vp.toPt(Math.min(q.x, vp.w), Math.min(q.y, vp.h), magnet !== (e.ctrlKey || e.metaKey));
    if (!pt) return;
    const pts = [...draft.pts, pt];
    if (pts.length >= tool.clicks) finish(tool, pts);
    else setDraft({ pts, hover: pt });
  };

  /* ─── 선택 · 이동 · 핸들 ─── */
  const drag = useRef<{
    id: string;
    part: 'body' | number;
    q0: XY;
    L0: number;
    P0: number;
    orig: Shape;
    moved: boolean;
    last?: Shape;
  } | null>(null);

  const onDragMove = useCallback(
    (e: PointerEvent) => {
      const dr = drag.current;
      const v = vpRef.current;
      if (!dr || !v) return;
      const q = rel(e);
      if (!dr.moved && dist(q, dr.q0) < 3) return;
      let next: Shape;
      if (dr.part === 'body') {
        const dI = Math.round(v.L(q.x) - dr.L0);
        const dP = v.P(q.y) - dr.P0;
        next = { ...dr.orig, pts: shiftPts(dr.orig.pts, dr.orig.type, dI, dP, v.ix) };
      } else {
        const pt = v.toPt(q.x, q.y, magnet !== (e.ctrlKey || e.metaKey));
        if (!pt) return;
        const i = dr.part;
        next = {
          ...dr.orig,
          pts: dr.orig.pts.map((o, k) => {
            if (k !== i) return o;
            if (dr.orig.type === 'vline') return { t: pt.t, p: o.p };
            return { t: pt.t, p: Math.round(pt.p * 100) / 100 };
          }),
        };
      }
      dr.moved = true;
      dr.last = next;
      setLive(next);
    },
    [magnet, rel],
  );

  const endDrag = useCallback(() => {
    const dr = drag.current;
    drag.current = null;
    window.removeEventListener('pointermove', onDragMove);
    setLive(null);
    if (dr?.moved && dr.last) {
      const next = dr.last;
      change(shapesRef.current.map((s) => (s.id === dr.id ? next : s)));
    }
  }, [onDragMove, change]);

  const startDrag = (e: React.PointerEvent, s: Shape, part: 'body' | number) => {
    if (e.button !== 0 || tool) return;
    e.stopPropagation();
    e.preventDefault();
    setSel(s.id);
    const v = vpRef.current;
    if (s.locked || !v) return;
    const q = rel(e);
    drag.current = { id: s.id, part, q0: q, L0: v.L(q.x), P0: v.P(q.y), orig: s, moved: false };
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', endDrag, { once: true });
  };
  useEffect(() => () => window.removeEventListener('pointermove', onDragMove), [onDragMove]);

  const remove = useCallback(
    (id: string) => {
      change(shapesRef.current.filter((s) => s.id !== id));
      setSel(null);
    },
    [change],
  );

  /* ─── 단축키 ─── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape') {
        // 그리기 취소 → 열린 메뉴 닫기 → 선택 해제, 앞에서부터 하나만
        if (toolId) pickTool(null);
        else if (flyout || confirmClear) {
          setFlyout(null);
          setConfirmClear(false);
        } else setSel(null);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
        const s = shapesRef.current.find((x) => x.id === sel);
        if (s && !s.locked) {
          e.preventDefault();
          remove(sel);
        }
        return;
      }
      if (mod && e.code === 'KeyZ') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (mod && e.code === 'KeyY') {
        e.preventDefault();
        store.redo();
        return;
      }
      if (e.altKey && !mod) {
        const t = TOOLS.find((x) => x.key && e.code === `Key${x.key}` && ENABLED.includes(x.id));
        if (t) {
          e.preventDefault();
          pickTool(t.id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toolId, sel, flyout, confirmClear, pickTool, remove, store]);


  /* ─── 그리기 ─── */
  const selected = shapes.find((s) => s.id === sel) ?? null;
  const preview: Shape | null =
    tool && draft?.hover
      ? makeShape(tool, draft.pts.length ? [...draft.pts, draft.hover] : [draft.hover, draft.hover], DEFAULT_STYLE)
      : null;
  if (preview) preview.id = '__preview';

  return (
    <div className="flex">
      <Toolbar
        toolId={toolId}
        groupTool={groupTool}
        flyout={flyout}
        setFlyout={setFlyout}
        pickTool={pickTool}
        magnet={magnet}
        setMagnet={setMagnet}
        sticky={sticky}
        setSticky={setSticky}
        showAll={showAll}
        setShowAll={setShowAll}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        undo={store.undo}
        redo={store.redo}
        count={shapes.length + store.unknownCount}
        disabled={!store.ready}
        onClear={() => setConfirmClear(true)}
      />
      <div
        ref={wrapRef}
        className="relative min-w-0 flex-1"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => tool && setDraft((d) => (d && !d.pts.length ? { ...d, hover: null } : d))}
        style={{ cursor: tool ? 'crosshair' : undefined, touchAction: tool ? 'none' : undefined }}
      >
        {children}
        {vp && (
          <svg className="pointer-events-none absolute inset-0 z-10 h-full w-full" aria-hidden={false} role="img" aria-label={`그린 도형 ${shapes.length}개`}>
            <defs>
              <clipPath id={clipId}>
                <rect x={0} y={0} width={vp.w} height={vp.h} />
              </clipPath>
            </defs>
            <g clipPath={`url(#${clipId})`}>
              {showAll &&
                shapes.map((s) =>
                  s.hidden ? null : (
                    <ShapeView
                      key={s.id}
                      s={s}
                      vp={vp}
                      active={s.id === sel || s.id === hoverId}
                      interactive={!tool}
                      onDown={startDrag}
                      onHover={setHoverId}
                    />
                  ),
                )}
              {preview && <ShapeView s={preview} vp={vp} active interactive={false} />}
            </g>
            {/* 축 라벨은 칸 밖(가격축 · 시간축)에 그린다 */}
            {showAll && shapes.map((s) => (s.hidden ? null : <AxisLabels key={s.id} s={s} vp={vp} selected={s.id === sel} />))}
            {preview && <AxisLabels s={preview} vp={vp} selected />}
            {selected && showAll && !selected.hidden && !tool && (
              <Handles s={selected} vp={vp} onDown={startDrag} />
            )}
          </svg>
        )}

        {/* 안내 한 줄 · 저장 상태 */}
        <div className="pointer-events-none absolute left-2 top-2 z-20 flex max-w-[calc(100%-90px)] flex-wrap items-center gap-1.5">
          {(notice || tool) && (
            <span className="rounded-[var(--r-pill)] bg-surface-3 px-3 py-1 text-[12px] text-fg shadow-[0_4px_14px_rgb(0_0_0/0.3)]" role="status">
              {notice ?? hintOf(tool!, draft?.pts.length ?? 0)}
            </span>
          )}
        </div>

        {confirmClear && (
          <div className="absolute inset-0 z-40 grid place-items-center bg-[rgb(0_0_0/0.35)]" onPointerDown={(e) => e.stopPropagation()}>
            <div role="alertdialog" aria-modal="true" aria-label="모두 지우기" className="w-[260px] rounded-[var(--r-panel)] bg-surface-3 p-4 shadow-[0_16px_40px_rgb(0_0_0/0.45)]">
              <p className="text-[13.5px] font-semibold text-fg">도형 {shapes.length + store.unknownCount}개를 모두 지울까요?</p>
              <p className="mt-1 text-[12px] text-mute">지운 뒤에도 되돌리기로 살릴 수 있어요.</p>
              <div className="mt-3.5 flex justify-end gap-2">
                <button type="button" className="chip" autoFocus onClick={() => setConfirmClear(false)}>
                  취소
                </button>
                <button
                  type="button"
                  className="chip"
                  data-on="true"
                  data-tone="up"
                  onClick={() => {
                    setConfirmClear(false);
                    store.clearAll();
                    setSel(null);
                  }}
                >
                  지우기
                </button>
              </div>
            </div>
          </div>
        )}

        {selected && !tool && vp && (
          <SelectionBar s={selected} vp={vp} onDelete={() => remove(selected.id)} />
        )}
      </div>
    </div>
  );
}

function hintOf(t: ToolDef, n: number) {
  if (t.kind === 'hline' || t.kind === 'hray') return '차트를 누르면 그 가격에 선을 그려요 · Esc 로 취소';
  if (t.kind === 'vline') return '차트를 누르면 그 날짜에 선을 그려요 · Esc 로 취소';
  if (t.kind === 'text') return '글을 넣을 곳을 눌러 주세요 · Esc 로 취소';
  if (n === 0) return '시작점을 누르거나 끌어서 그려요 · Esc 로 취소';
  if (t.kind === 'channel' && n === 2) return '평행선 위치를 눌러 주세요';
  return '끝점을 눌러 주세요';
}

/** 저장 상태 한 줄. 차트 카드 첫 줄 오른쪽에 둔다. */
export function SaveLine({ status, retry }: { status: SaveStatus; retry: () => void }) {
  const btn = (
    <button type="button" className="chip !py-0.5 !text-[11.5px]" onClick={retry}>
      다시 시도
    </button>
  );
  if (status === 'loadError') return <span className="flex items-center gap-2 text-[11.5px] text-warn">도형을 못 불러왔어요 {btn}</span>;
  if (status === 'error') return <span className="flex items-center gap-2 text-[11.5px] text-warn">저장 못 했어요 {btn}</span>;
  if (status === 'retrying') return <span className="text-[11.5px] text-warn">저장 못 했어요 · 다시 시도하는 중</span>;
  if (status === 'tooBig') return <span className="text-[11.5px] text-warn">도형이 너무 많아 저장 못 했어요. 몇 개 지워 주세요</span>;
  const text = status === 'saving' || status === 'pending' ? '저장 중' : status === 'saved' ? '저장됨' : '';
  return <span className="text-[11.5px] text-faint" role="status">{text}</span>;
}

/* ───────── 도형 하나 ───────── */

function segOf(s: Shape, vp: Viewport): [XY, XY] | null {
  const a = s.pts[0];
  const b = s.pts[1] ?? s.pts[0];
  const x1 = vp.x(a.t);
  const y1 = vp.y(a.p);
  const x2 = vp.x(b.t);
  const y2 = vp.y(b.p);
  if (x1 === null || y1 === null || x2 === null || y2 === null) return null;
  return [
    { x: x1, y: y1 },
    { x: x2, y: y2 },
  ];
}

function ShapeView({
  s,
  vp,
  active,
  interactive,
  onDown,
  onHover,
}: {
  s: Shape;
  vp: Viewport;
  active: boolean;
  interactive: boolean;
  onDown?: (e: React.PointerEvent, s: Shape, part: 'body' | number) => void;
  onHover?: (id: string | null) => void;
}) {
  const color = col(s.style.color);
  const w = s.style.width + (active ? 0.5 : 0);
  const dash = dashOf(s.style.dash, s.style.width);
  const hit = interactive
    ? {
        onPointerDown: (e: React.PointerEvent) => onDown?.(e, s, 'body'),
        onPointerEnter: () => onHover?.(s.id),
        onPointerLeave: () => onHover?.(null),
        style: { pointerEvents: 'auto' as const, cursor: s.locked ? 'default' : 'move', touchAction: 'none' as const },
      }
    : null;
  const line = (a: XY, b: XY, key?: string) => (
    <g key={key}>
      <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={color} strokeWidth={w} strokeDasharray={dash} strokeLinecap="round" />
      {hit && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={12} {...hit} />}
    </g>
  );

  switch (s.type) {
    case 'hline':
    case 'hray': {
      const y = vp.y(s.pts[0].p);
      if (y === null || y < -20 || y > vp.h + 20) return null;
      const x0 = s.type === 'hray' ? vp.x(s.pts[0].t) : 0;
      if (x0 === null) return null;
      return (
        <g>
          {line({ x: Math.max(-10, x0), y }, { x: vp.w + 10, y })}
          {s.text && (
            <text x={Math.max(6, x0 + 6)} y={y - 5} fill={color} fontSize={11} style={{ paintOrder: 'stroke', stroke: 'var(--s1)', strokeWidth: 3 }}>
              {s.text}
            </text>
          )}
        </g>
      );
    }
    case 'vline': {
      const x = vp.x(s.pts[0].t);
      if (x === null || x < -20 || x > vp.w + 20) return null;
      return line({ x, y: -10 }, { x, y: vp.h + 10 });
    }
    case 'rect': {
      const seg = segOf(s, vp);
      if (!seg) return null;
      const [a, b] = seg;
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const rw = Math.abs(a.x - b.x);
      const rh = Math.abs(a.y - b.y);
      if (x > vp.w || x + rw < 0 || y > vp.h || y + rh < 0) return null;
      return (
        <g>
          <rect
            x={x}
            y={y}
            width={rw}
            height={rh}
            fill={s.fill ? color : 'transparent'}
            fillOpacity={s.fill ? 0.12 : 0}
            stroke={color}
            strokeWidth={w}
            strokeDasharray={dash}
            {...(hit ?? {})}
          />
        </g>
      );
    }
    case 'trend':
    default: {
      const seg = segOf(s, vp);
      if (!seg) return null;
      // 같은 봉 두 점(세로 선분)은 연장하지 않는다.
      const [a, b] = extendSeg(seg[0], seg[1], seg[0].x === seg[1].x ? 'none' : (s.extend ?? 'none'), vp.w, vp.h);
      if (Math.max(a.x, b.x) < -20 || Math.min(a.x, b.x) > vp.w + 20) return null;
      return line(a, b);
    }
  }
}

/** 선택한 도형의 끝점 핸들 */
function Handles({ s, vp, onDown }: { s: Shape; vp: Viewport; onDown: (e: React.PointerEvent, s: Shape, part: 'body' | number) => void }) {
  const pts: Array<XY & { i: number }> = [];
  s.pts.forEach((q, i) => {
    let x = q.t ? vp.x(q.t) : vp.w / 2;
    let y = vp.y(q.p);
    if (s.type === 'hline') x = Math.min(Math.max(x ?? vp.w / 2, 14), vp.w - 14);
    if (s.type === 'vline') y = vp.h / 2;
    if (x !== null && y !== null) pts.push({ x, y, i });
  });
  if (s.locked) return null;
  return (
    <g>
      {pts.map((p) => (
        <g key={p.i}>
          <circle cx={p.x} cy={p.y} r={5} fill="var(--s1)" stroke={col(s.style.color)} strokeWidth={2} />
          <circle
            cx={p.x}
            cy={p.y}
            r={11}
            fill="transparent"
            style={{ pointerEvents: 'auto', cursor: 'grab', touchAction: 'none' }}
            onPointerDown={(e) => onDown(e, s, p.i)}
          />
        </g>
      ))}
    </g>
  );
}

/** 가격축 · 시간축 라벨. 가로선 · 가로 광선은 늘, 나머지는 선택했을 때 끝점마다. */
function AxisLabels({ s, vp, selected }: { s: Shape; vp: Viewport; selected: boolean }) {
  const always = s.type === 'hline' || s.type === 'hray';
  if (!always && !selected) return null;
  const color = col(s.style.color);
  const out: ReactNode[] = [];
  const seen = new Set<string>();
  s.pts.forEach((q, i) => {
    if (s.type !== 'vline') {
      const y = vp.y(q.p);
      if (y !== null && y >= 0 && y <= vp.h && !seen.has(`p${Math.round(y)}`)) {
        seen.add(`p${Math.round(y)}`);
        out.push(
          <g key={`p${i}`}>
            <rect x={vp.w + 1} y={y - 9} width={Math.max(40, vp.axisW - 2)} height={18} rx={3} fill={color} />
            <text x={vp.w + 1 + Math.max(40, vp.axisW - 2) / 2} y={y + 4} textAnchor="middle" fontSize={11} fontWeight={600} fill={s.style.color === 'fg' ? 'var(--s0)' : '#0b0b0d'}>
              {won(q.p)}
            </text>
          </g>,
        );
      }
    }
    if (s.type !== 'hline' && s.type !== 'hray' && selected && q.t) {
      const x = vp.x(q.t);
      if (x !== null && x >= 0 && x <= vp.w && !seen.has(`t${Math.round(x)}`)) {
        seen.add(`t${Math.round(x)}`);
        out.push(
          <g key={`t${i}`}>
            <rect x={x - 38} y={vp.timeY + 2} width={76} height={18} rx={3} fill={color} />
            <text x={x} y={vp.timeY + 15} textAnchor="middle" fontSize={11} fontWeight={600} fill={s.style.color === 'fg' ? 'var(--s0)' : '#0b0b0d'}>
              {q.t.replace(/-/g, '.')}
            </text>
          </g>,
        );
      }
    }
  });
  return <g>{out}</g>;
}

/** 선택한 도형 옆에 뜨는 작은 막대 */
function SelectionBar({ s, vp, onDelete }: { s: Shape; vp: Viewport; onDelete: () => void }) {
  // 도형의 가장 위 점 위쪽에 띄운다. 칸 밖으로 나가지 않게 가둔다.
  let top = Infinity;
  let left = 0;
  for (const q of s.pts) {
    const y = vp.y(q.p);
    const x = q.t ? vp.x(q.t) : vp.w / 2;
    if (y !== null && y < top) {
      top = y;
      left = x ?? vp.w / 2;
    }
  }
  if (s.type === 'vline') top = 40;
  if (!Number.isFinite(top)) return null;
  const y = top - 46 < 4 ? top + 16 : top - 46;
  return (
    <div
      className="absolute z-30 flex items-center gap-1 rounded-[var(--r-field)] bg-surface-3 p-1 shadow-[0_8px_24px_rgb(0_0_0/0.38)]"
      style={{ left: Math.max(4, Math.min(left - 40, vp.w - 120)), top: Math.max(4, Math.min(y, vp.h - 40)) }}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
    >
      <span className="px-1.5 text-[11.5px] text-mute">{shapeName(s)}</span>
      <IconBtn label="삭제" onClick={onDelete} disabled={s.locked}>
        <Trash size={16} />
      </IconBtn>
    </div>
  );
}

/* ───────── 도구 막대 ───────── */

/** 400ms 머무르면 오른쪽에 뜨는 이름표. 같은 이름을 aria-label 에도 둔다. */
function Tip({ label, children }: { label: string; children: ReactNode }) {
  const [show, setShow] = useState(false);
  const t = useRef<number | undefined>(undefined);
  return (
    <div
      className="relative"
      onPointerEnter={(e) => {
        if (e.pointerType !== 'mouse') return;
        t.current = window.setTimeout(() => setShow(true), 400);
      }}
      onPointerLeave={() => {
        window.clearTimeout(t.current);
        setShow(false);
      }}
      onPointerDown={() => {
        window.clearTimeout(t.current);
        setShow(false);
      }}
    >
      {children}
      {show && (
        <span className="pointer-events-none absolute left-[calc(100%+8px)] top-1/2 z-50 -translate-y-1/2 whitespace-nowrap rounded-[6px] bg-surface-3 px-2 py-1 text-[11.5px] text-fg shadow-[0_6px_18px_rgb(0_0_0/0.4)]">
          {label}
        </span>
      )}
    </div>
  );
}

function IconBtn({
  label,
  tip,
  on,
  disabled,
  onClick,
  children,
  onPointerDown,
  onPointerUp,
}: {
  label: string;
  tip?: string;
  on?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  onPointerDown?: () => void;
  onPointerUp?: () => void;
}) {
  return (
    <Tip label={tip ?? label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={on}
        disabled={disabled}
        onClick={onClick}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        className={`grid h-8 w-8 shrink-0 place-items-center rounded-[var(--r-field)] transition-colors disabled:opacity-35 ${
          on ? 'bg-accent-soft text-fg' : 'text-mute hover:bg-surface-3 hover:text-fg'
        }`}
      >
        {children}
      </button>
    </Tip>
  );
}

function Toolbar(p: {
  toolId: ToolId | null;
  groupTool: Record<GroupId, ToolId>;
  flyout: GroupId | null;
  setFlyout: (g: GroupId | null) => void;
  pickTool: (id: ToolId | null) => void;
  magnet: boolean;
  setMagnet: (f: (v: boolean) => boolean) => void;
  sticky: boolean;
  setSticky: (f: (v: boolean) => boolean) => void;
  showAll: boolean;
  setShowAll: (f: (v: boolean) => boolean) => void;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  count: number;
  disabled: boolean;
  onClear: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const press = useRef<{ timer?: number; long: boolean }>({ long: false });
  const { flyout, setFlyout } = p;
  useEffect(() => {
    if (!flyout) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setFlyout(null);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [flyout, setFlyout]);

  const groups = GROUPS.map((g) => ({ ...g, tools: TOOLS.filter((t) => t.group === g.id && ENABLED.includes(t.id)) })).filter(
    (g) => g.tools.length > 0,
  );
  const keyOf = (t: ToolDef) => (t.key ? ` · Alt+${t.key}` : '');

  return (
    <div
      ref={ref}
      className="relative z-30 flex w-10 shrink-0 flex-col items-center gap-0.5 bg-surface-2 py-2"
      role="toolbar"
      aria-label="그리기 도구"
      aria-orientation="vertical"
      aria-disabled={p.disabled}
    >
      <IconBtn label="선택" tip="선택 · Esc" on={!p.toolId} onClick={() => p.pickTool(null)}>
        <Cursor size={18} />
      </IconBtn>
      {groups.map((g) => {
        const shown = TOOL[g.tools.some((t) => t.id === p.groupTool[g.id]) ? p.groupTool[g.id] : g.tools[0].id];
        const active = p.toolId !== null && TOOL[p.toolId].group === g.id;
        const many = g.tools.length > 1;
        return (
          <div key={g.id} className="relative mt-2 first-of-type:mt-2">
            <IconBtn
              label={shown.name}
              tip={`${shown.name}${keyOf(shown)}`}
              on={active}
              disabled={p.disabled}
              // 누르면 마지막에 쓴 도구로 바로 그린다. 300ms 길게 누르면 목록을 편다.
              onPointerDown={() => {
                if (!many) return;
                press.current.long = false;
                press.current.timer = window.setTimeout(() => {
                  press.current.long = true;
                  p.setFlyout(g.id);
                }, 300);
              }}
              onPointerUp={() => window.clearTimeout(press.current.timer)}
              onClick={() => {
                if (press.current.long) {
                  press.current.long = false;
                  return;
                }
                p.pickTool(active && p.toolId === shown.id ? null : shown.id);
              }}
            >
              {TOOL_ICON[active && p.toolId ? p.toolId : shown.id]}
            </IconBtn>
            {many && (
              <button
                type="button"
                aria-label={`${g.name} 도구 목록 열기`}
                aria-haspopup="menu"
                aria-expanded={p.flyout === g.id}
                disabled={p.disabled}
                onClick={() => p.setFlyout(p.flyout === g.id ? null : g.id)}
                className="absolute bottom-0 right-0 grid h-3.5 w-3.5 place-items-center text-faint hover:text-fg"
              >
                <svg width="6" height="6" viewBox="0 0 6 6" aria-hidden>
                  <path d="M6 0V6H0Z" fill="currentColor" />
                </svg>
              </button>
            )}
            {p.flyout === g.id && (
              <div className="absolute left-[calc(100%+6px)] top-0 z-40 w-[188px] rounded-[var(--r-field)] bg-surface-3 p-1 shadow-[0_10px_28px_rgb(0_0_0/0.4)]" role="menu" aria-label={g.name}>
                {g.tools.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={p.toolId === t.id}
                    onClick={() => p.pickTool(t.id)}
                    className={`flex w-full items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left text-[12.5px] ${
                      p.toolId === t.id ? 'bg-accent-soft text-fg' : 'text-mute hover:bg-surface-2 hover:text-fg'
                    }`}
                  >
                    <span className="grid h-5 w-5 place-items-center">{TOOL_ICON[t.id]}</span>
                    <span className="flex-1">{t.name}</span>
                    {t.key && <span className="num text-[11px] text-faint">Alt+{t.key}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <div className="mt-auto flex flex-col items-center gap-0.5 pt-3">
        <IconBtn
          label="자석"
          tip={`자석 ${p.magnet ? '켜짐' : '꺼짐'} · 봉의 시가·고가·저가·종가에 붙어요 (Ctrl 누르는 동안 반대)`}
          on={p.magnet}
          onClick={() => p.setMagnet((v) => !v)}
        >
          <Magnet size={18} />
        </IconBtn>
        <IconBtn label="연속 그리기" tip={`연속 그리기 ${p.sticky ? '켜짐' : '꺼짐'}`} on={p.sticky} onClick={() => p.setSticky((v) => !v)}>
          <PushPin size={18} />
        </IconBtn>
        <IconBtn label={p.showAll ? '도형 모두 숨기기' : '도형 모두 보이기'} on={!p.showAll} onClick={() => p.setShowAll((v) => !v)}>
          {p.showAll ? <Eye size={18} /> : <EyeSlash size={18} />}
        </IconBtn>
        <IconBtn label="되돌리기" tip="되돌리기 · Ctrl+Z" disabled={!p.canUndo} onClick={p.undo}>
          <ArrowCounterClockwise size={18} />
        </IconBtn>
        <IconBtn label="다시하기" tip="다시하기 · Ctrl+Shift+Z" disabled={!p.canRedo} onClick={p.redo}>
          <ArrowClockwise size={18} />
        </IconBtn>
        <IconBtn label={`도형 모두 지우기 (${p.count}개)`} disabled={p.count === 0 || p.disabled} onClick={p.onClear}>
          <Trash size={18} />
        </IconBtn>
      </div>
    </div>
  );
}
