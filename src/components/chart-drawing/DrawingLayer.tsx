'use client';

/**
 * 차트 위 드로잉 도구: 도구 막대 + SVG 도형 층 + 선택 · 이동 · 핸들 · 속성 막대 · 메뉴 · 목록.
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
  Keyboard,
  ListBullets,
  Lock,
  LockOpen,
  Magnet,
  PushPin,
  Trash,
} from '@phosphor-icons/react/dist/ssr';
import type { IChartApi, ISeriesApi, Logical } from 'lightweight-charts';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { makeTimeIndex, shiftPts, snapPrice, type TF } from './geometry';
import { TOOL_ICON } from './icons';
import {
  DEFAULT_STYLE,
  GROUPS,
  TOOL,
  TOOLS,
  makeShape,
  round2,
  uid,
  type GroupId,
  type Pt,
  type Shape,
  type Style,
  type ToolDef,
  type ToolId,
} from './model';
import { ContextMenu, HelpPopover, ListPanel, PropsBar, TextEditor, altKey, modKey, type MenuItem } from './Panels';
import { AxisLabels, Handles, Markers, ShapeView, channelPts, channelWidth, handlePts, type Part, type Viewport, type XY } from './Shapes';
import type { DrawingStore, SaveStatus } from './useDrawings';

export interface DrawBar {
  date: string;
  o: number;
  h: number;
  l: number;
  c: number;
}

const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
/** 차트를 누르면 도구 막대 버튼에 남은 포커스를 내려놓는다(화살표 키가 도형 이동으로 가게) */
const dropButtonFocus = () => {
  const el = document.activeElement;
  if (el instanceof HTMLButtonElement) el.blur();
};
const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** 768px 아래 · 손가락 입력인지 */
function useMedia(q: string) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [q]);
  return on;
}

type Editing = { kind: 'new'; pt: Pt } | { kind: 'edit'; id: string };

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
  const mobile = useMedia('(max-width: 767px)');
  const coarse = useMedia('(pointer: coarse)');
  /** 끄는 동안의 도형. 놓을 때 한 번만 기록 · 저장한다. */
  const [live, setLive] = useState<Shape | null>(null);
  const shapes = useMemo(() => {
    if (!live) return store.shapes;
    return store.shapes.some((s) => s.id === live.id)
      ? store.shapes.map((s) => (s.id === live.id ? live : s))
      : [...store.shapes, live];
  }, [store.shapes, live]);
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const clipId = useId().replace(/:/g, '');

  const [toolId, setToolId] = useState<ToolId | null>(null);
  const [groupTool, setGroupTool] = useState<Record<GroupId, ToolId>>({
    lines: 'trend',
    fib: 'fib',
    shapes: 'rect',
    notes: 'text',
  });
  const [flyout, setFlyout] = useState<GroupId | null>(null);
  const [draft, setDraft] = useState<{ pts: Pt[]; hover: Pt | null; down?: XY; snapped?: boolean } | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [magnet, setMagnet] = useState(false);
  const [sticky, setSticky] = useState(false);
  const [showAll, setShowAll] = useState(true);
  /** 도구 종류마다 마지막에 고른 스타일(트레이딩뷰처럼 다음 도형에 이어 쓴다) */
  const [lastStyle, setLastStyle] = useState<Partial<Record<Shape['type'], Style>>>({});
  const styleFor = (k: Shape['type']) => (k === 'measure' ? DEFAULT_STYLE : (lastStyle[k] ?? DEFAULT_STYLE));
  const [confirmClear, setConfirmClear] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string | null } | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [dragging, setDragging] = useState(false);
  const tool = toolId ? TOOL[toolId] : null;

  // 마지막 도구 · 연속 그리기 · 자석 · 최근 스타일은 이 브라우저에 기억한다(종목과 무관).
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem('chart-drawing-prefs') ?? '{}') as {
        magnet?: boolean;
        sticky?: boolean;
        groupTool?: Partial<Record<GroupId, ToolId>>;
        styles?: Partial<Record<Shape['type'], Style>>;
      };
      if (typeof v.magnet === 'boolean') setMagnet(v.magnet);
      if (typeof v.sticky === 'boolean') setSticky(v.sticky);
      if (v.groupTool) setGroupTool((g) => ({ ...g, ...Object.fromEntries(Object.entries(v.groupTool!).filter(([, t]) => t && TOOL[t])) }));
      if (v.styles && typeof v.styles === 'object') setLastStyle(v.styles);
    } catch {
      /* 저장소를 못 쓰면 기본값 */
    }
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem('chart-drawing-prefs', JSON.stringify({ magnet, sticky, groupTool, styles: lastStyle }));
    } catch {
      /* 무시 */
    }
  }, [magnet, sticky, groupTool, lastStyle]);
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 1500);
    return () => window.clearTimeout(id);
  }, [notice]);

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
    const h = chart.panes()[0]?.getHeight() ?? 0;
    const total = wrapRef.current?.clientHeight ?? h;
    vp = {
      w: ts.width(),
      h,
      axisW: chart.priceScale('right').width(),
      timeY: total - ts.height(),
      hitW: coarse ? 44 : 12,
      handleR: coarse ? 22 : 8,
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
  const snapOn = (e: { ctrlKey: boolean; metaKey: boolean }) => magnet !== (e.ctrlKey || e.metaKey);

  /* ─── 도형 바꾸기 도우미 ─── */
  const patch = useCallback(
    (id: string, p: Partial<Shape>) => change(shapesRef.current.map((s) => (s.id === id ? { ...s, ...p } : s))),
    [change],
  );
  const remove = useCallback(
    (id: string) => {
      change(shapesRef.current.filter((s) => s.id !== id));
      setSel(null);
    },
    [change],
  );
  const clone = useCallback(
    (id: string) => {
      const s = shapesRef.current.find((x) => x.id === id);
      const v = vpRef.current;
      if (!s || !v) return;
      // 같은 자리에 겹치면 복제된 줄 모르니 세 봉 오른쪽에 놓는다.
      const c: Shape = { ...s, id: uid(), locked: false, hidden: false, pts: shiftPts(s.pts, s.type, 3, 0, v.ix) };
      change([...shapesRef.current, c]);
      setSel(c.id);
    },
    [change],
  );
  const allLocked = store.shapes.length > 0 && store.shapes.every((s) => s.locked);
  const lockAll = useCallback(() => {
    const to = !shapesRef.current.every((s) => s.locked);
    change(shapesRef.current.map((s) => ({ ...s, locked: to })));
  }, [change]);

  /* ─── 도구 고르기 ─── */
  const pickTool = useCallback(
    (id: ToolId | null) => {
      if (id && !store.ready) return;
      setToolId(id);
      setDraft(null);
      setFlyout(null);
      setMenu(null);
      if (id) {
        setSel(null);
        setShowAll(true); // 그리기를 시작하면 숨긴 도형을 다시 보인다
        setGroupTool((g) => ({ ...g, [TOOL[id].group]: id }));
      }
    },
    [store.ready],
  );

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
      const v = vpRef.current;
      if (t.kind === 'text') {
        setEditing({ kind: 'new', pt: pts[0] });
        if (!sticky) setToolId(null);
        return;
      }
      // 같은 자리에 두 번 누른 것은 도형이 아니다(화면에서 4px 안). 사각형 · 측정은 폭이나 높이가 0 이어도 안 된다.
      if (t.clicks >= 2 && v) {
        const a = { x: v.x(pts[0].t) ?? 0, y: v.y(pts[0].p) ?? 0 };
        const b = { x: v.x(pts[1].t) ?? 0, y: v.y(pts[1].p) ?? 0 };
        const flat =
          ((t.kind === 'rect' || t.kind === 'measure') && (Math.abs(a.x - b.x) < 1 || Math.abs(a.y - b.y) < 1)) ||
          (t.kind === 'fib' && Math.abs(a.y - b.y) < 1);
        if (dist(a, b) < 4 || flat) {
          setNotice('두 점이 너무 가까워요. 조금 더 떨어뜨려 주세요');
          return;
        }
      }
      const d = t.kind === 'channel' && pts[2] && v ? channelWidth(pts[0], pts[1], pts[2], v.ix) : undefined;
      const s = makeShape(t, pts, styleFor(t.kind), d);
      if (t.kind === 'hline' || t.kind === 'hray') s.pts[0] = { ...s.pts[0], t: s.pts[0].t || (bars[bars.length - 1]?.date ?? '') };
      change([...shapesRef.current, s]);
      setSel(s.id);
      if (!sticky) setToolId(null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [change, sticky, lastStyle, bars],
  );

  /** Shift: 수평 고정(둘째 점부터 첫 점 가격) */
  const lockH = (pt: Pt, e: { shiftKey: boolean }, pts: Pt[]) => (e.shiftKey && pts.length > 0 ? { ...pt, p: pts[0].p } : pt);

  const downRef = useRef<XY | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    const q = rel(e);
    // 왼쪽 누름만 "빈 곳 누르면 선택 해제" 판정에 쓴다(우클릭 · 메뉴 누름은 제외)
    downRef.current = e.button === 0 ? q : null;
    dropButtonFocus();
    if (!tool || !vp || !store.ready || e.button !== 0) return;
    if (q.x > vp.w || q.y > vp.h) return;
    const raw = vp.toPt(q.x, q.y, snapOn(e));
    if (!raw) return;
    e.preventDefault();
    const pt = lockH(raw, e, draft?.pts ?? []);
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
    const raw = vp.toPt(q.x, q.y, snapOn(e));
    setDraft((d) => ({ pts: d?.pts ?? [], down: d?.down, hover: raw && lockH(raw, e, d?.pts ?? []), snapped: snapOn(e) }));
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
    const raw = vp.toPt(Math.min(q.x, vp.w), Math.min(q.y, vp.h), snapOn(e));
    if (!raw) return;
    const pts = [...draft.pts, lockH(raw, e, draft.pts)];
    if (pts.length >= tool.clicks) finish(tool, pts);
    else setDraft({ pts, hover: pts[pts.length - 1] });
  };

  /* ─── 선택 · 이동 · 핸들 ─── */
  const drag = useRef<{
    id: string;
    part: Part;
    q0: XY;
    L0: number;
    P0: number;
    orig: Shape;
    moved: boolean;
    axis?: 'x' | 'y';
    last?: Shape;
  } | null>(null);

  const onDragMove = useCallback(
    (e: PointerEvent) => {
      const dr = drag.current;
      const v = vpRef.current;
      if (!dr || !v) return;
      const q = rel(e);
      if (!dr.moved && dist(q, dr.q0) < 3) return;
      if (!dr.moved) setDragging(true);
      dr.moved = true;
      const o = dr.orig;
      let next: Shape;
      if (dr.part === 'body') {
        // Shift: 처음 움직인 방향으로만
        if (e.shiftKey && !dr.axis) dr.axis = Math.abs(q.x - dr.q0.x) >= Math.abs(q.y - dr.q0.y) ? 'x' : 'y';
        if (!e.shiftKey) dr.axis = undefined;
        const dI = dr.axis === 'y' ? 0 : Math.round(v.L(q.x) - dr.L0);
        const dP = dr.axis === 'x' ? 0 : v.P(q.y) - dr.P0;
        next = { ...o, pts: shiftPts(o.pts, o.type, dI, dP, v.ix) };
      } else if (dr.part === 'width') {
        const c = v.toPt(q.x, q.y, false);
        if (!c) return;
        next = { ...o, d: round2(channelWidth(o.pts[0], o.pts[1], c, v.ix)) };
      } else {
        const pt = v.toPt(q.x, q.y, magnet !== (e.ctrlKey || e.metaKey));
        if (!pt) return;
        const p = round2(pt.p);
        const i = dr.part;
        if (o.type === 'rect' && i >= 2) {
          // 사각형의 나머지 두 모서리: 한쪽은 날짜, 다른 쪽은 가격을 바꾼다.
          const [a, b] = o.pts;
          next = { ...o, pts: i === 2 ? [{ t: pt.t, p: a.p }, { t: b.t, p }] : [{ t: a.t, p }, { t: pt.t, p: b.p }] };
        } else {
          next = {
            ...o,
            pts: o.pts.map((q0, k) => (k !== i ? q0 : o.type === 'vline' ? { t: pt.t, p: q0.p } : { t: pt.t, p })),
          };
        }
      }
      dr.last = next;
      setLive(next);
    },
    [magnet, rel],
  );

  const endDrag = useCallback(() => {
    const dr = drag.current;
    drag.current = null;
    window.removeEventListener('pointermove', onDragMove);
    setDragging(false);
    setLive(null);
    if (dr?.moved && dr.last) {
      const next = dr.last;
      const exists = shapesRef.current.some((s) => s.id === dr.id);
      change(exists ? shapesRef.current.map((s) => (s.id === dr.id ? next : s)) : [...shapesRef.current, next]);
      setSel(next.id);
    }
  }, [onDragMove, change]);

  const longPress = useRef<number | undefined>(undefined);
  const startDrag = (e: React.PointerEvent, s: Shape, part: Part) => {
    if (e.button !== 0 || tool) return;
    e.stopPropagation();
    dropButtonFocus();
    e.preventDefault();
    setSel(s.id);
    setMenu(null);
    // 손가락은 500ms 길게 누르면 메뉴
    if (e.pointerType === 'touch') {
      const at = rel(e);
      window.clearTimeout(longPress.current);
      longPress.current = window.setTimeout(() => {
        if (!drag.current?.moved) {
          drag.current = null;
          window.removeEventListener('pointermove', onDragMove);
          setMenu({ x: at.x, y: at.y, id: s.id });
        }
      }, 500);
      window.addEventListener('pointerup', () => window.clearTimeout(longPress.current), { once: true });
    }
    const v = vpRef.current;
    if (s.locked || !v) return;
    const q = rel(e);
    // Ctrl(⌘)+끌기: 복제본을 옮긴다
    const orig = part === 'body' && (e.ctrlKey || e.metaKey) ? { ...s, id: uid() } : s;
    drag.current = { id: orig.id, part, q0: q, L0: v.L(q.x), P0: v.P(q.y), orig, moved: false };
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', endDrag, { once: true });
  };
  useEffect(() => () => window.removeEventListener('pointermove', onDragMove), [onDragMove]);

  /* ─── 메뉴 ─── */
  const openMenu = (e: React.MouseEvent, s: Shape | null) => {
    e.preventDefault();
    e.stopPropagation();
    // 맥은 Ctrl+클릭도 우클릭으로 읽는다. Ctrl+끌기(복제)가 시작됐으면 메뉴를 열지 않는다.
    if (drag.current) return;
    if (tool) {
      pickTool(null);
      return;
    }
    const q = rel(e);
    if (s) setSel(s.id);
    setMenu({ x: q.x, y: q.y, id: s?.id ?? null });
  };
  const M = modKey();
  const menuItems = (): MenuItem[] => {
    const s = menu?.id ? store.shapes.find((x) => x.id === menu.id) : null;
    if (s)
      return [
        { label: '복제', hint: `${M}+끌기`, onClick: () => clone(s.id) },
        { label: s.locked ? '잠금 풀기' : '잠그기', onClick: () => patch(s.id, { locked: !s.locked }) },
        { label: '숨기기', onClick: () => patch(s.id, { hidden: true }) },
        { label: '삭제', hint: 'Delete', disabled: s.locked, onClick: () => remove(s.id) },
      ];
    return [
      { label: showAll ? '모두 숨기기' : '모두 보이기', onClick: () => setShowAll((v) => !v) },
      { label: allLocked ? '모두 잠금 풀기' : '모두 잠금', disabled: store.shapes.length === 0, onClick: lockAll },
      { label: '도형 목록', onClick: () => setListOpen(true) },
      { label: '모두 지우기', disabled: store.shapes.length === 0, onClick: () => setConfirmClear(true) },
    ];
  };

  /* ─── 단축키 ─── */
  const inside = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      // 차트 위에 마우스가 있거나 차트 안에 포커스가 있을 때만
      if (!inside.current && !rootRef.current?.contains(document.activeElement)) return;
      const mod = e.ctrlKey || e.metaKey;
      const selShape = sel ? shapesRef.current.find((x) => x.id === sel) : undefined;
      if (e.key === 'Escape') {
        // 그리기 취소 → 열린 메뉴 · 패널 닫기 → 선택 해제, 앞에서부터 하나만
        if (toolId) pickTool(null);
        else if (flyout || confirmClear || menu || helpOpen || listOpen) {
          setFlyout(null);
          setConfirmClear(false);
          setMenu(null);
          setHelpOpen(false);
          setListOpen(false);
        } else setSel(null);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selShape) {
        if (!selShape.locked) {
          e.preventDefault();
          remove(selShape.id);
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
      if (e.key === '?') {
        setHelpOpen((v) => !v);
        return;
      }
      // 메뉴 · 도구 막대가 이미 처리한 화살표(탐색)는 도형 이동으로 쓰지 않는다.
      if (selShape && !selShape.locked && e.key.startsWith('Arrow') && vpRef.current && !e.defaultPrevented && !menu) {
        e.preventDefault();
        const v = vpRef.current;
        const k = e.shiftKey ? 10 : 1;
        const dI = e.key === 'ArrowLeft' ? -k : e.key === 'ArrowRight' ? k : 0;
        // 위아래는 화면 1px 만큼의 가격
        const onePx = Math.abs(v.P(100) - v.P(101));
        const dP = e.key === 'ArrowUp' ? onePx * k : e.key === 'ArrowDown' ? -onePx * k : 0;
        patch(selShape.id, { pts: shiftPts(selShape.pts, selShape.type, dI, dP, v.ix) });
        return;
      }
      if (e.altKey && !mod) {
        const t =
          e.code === 'KeyR' ? (e.shiftKey ? TOOL.rect : undefined) : TOOLS.find((x) => x.key && x.key !== 'R' && e.code === `Key${x.key}`);
        if (t) {
          e.preventDefault();
          pickTool(t.id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toolId, sel, flyout, confirmClear, menu, helpOpen, listOpen, pickTool, remove, patch, store]);

  /* ─── 그리기 ─── */
  const selected = store.ready ? (shapes.find((s) => s.id === sel && !s.hidden) ?? null) : null;
  let preview: Shape | null = null;
  if (tool && draft?.hover && tool.kind !== 'text') {
    const pts = draft.pts.length ? [...draft.pts, draft.hover] : [draft.hover, draft.hover];
    const d = tool.kind === 'channel' && pts.length >= 3 && vp ? channelWidth(pts[0], pts[1], pts[2], vp.ix) : 0;
    preview = { ...makeShape(tool, pts, styleFor(tool.kind), d), id: '__preview' };
  }
  const editShape = editing?.kind === 'edit' ? store.shapes.find((s) => s.id === editing.id) : undefined;

  const propsHandlers = (sh: Shape) => ({
    onPatch: (p: Partial<Shape>) => patch(sh.id, p),
    onStyle: (p: Partial<Style>) => {
      const style = { ...sh.style, ...p };
      setLastStyle((m) => ({ ...m, [sh.type]: style }));
      patch(sh.id, { style });
    },
    onLock: () => patch(sh.id, { locked: !sh.locked }),
    onClone: () => clone(sh.id),
    onHide: () => {
      patch(sh.id, { hidden: true });
      setSel(null);
    },
    onDelete: () => remove(sh.id),
    onEditText: () => setEditing({ kind: 'edit', id: sh.id }),
  });

  /** 속성 막대 자리: 도형 위쪽 바깥 12px, 막히면 아래, 차트 밖이면 안쪽 */
  const barPos = (() => {
    if (!selected || !vp || dragging) return null;
    const hp: XY[] = handlePts(selected, vp);
    if (selected.type === 'channel') {
      const c = channelPts(selected);
      for (const q of [c.a2, c.b2]) hp.push({ x: vp.x(q.t) ?? 0, y: vp.y(q.p) ?? 0 });
    }
    if (selected.type === 'hline' || selected.type === 'hray') {
      const y = vp.y(selected.pts[0].p) ?? 0;
      hp.push({ x: vp.w / 2, y });
    }
    if (hp.length === 0) return null;
    const ys = hp.map((p) => p.y);
    const xs = hp.map((p) => p.x);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    // 도형 라벨(정보 · 측정 · 이름)이 도형에서 30px 안쪽에 붙으므로 그만큼 더 띄운다.
    const pad = 30;
    let y = top - pad - 38;
    if (y < 4) y = bottom + pad;
    // 위아래 모두 막히면(도형이 화면을 거의 다 채움) 차트 맨 위에 둔다.
    if (y > vp.h - 44) y = 4;
    return { cx: Math.min(Math.max(cx, 0), vp.w), y };
  })();

  return (
    <div
      ref={rootRef}
      className={mobile ? 'flex flex-col-reverse' : 'flex'}
      onPointerEnter={() => (inside.current = true)}
      onPointerLeave={() => (inside.current = false)}
    >
      <Toolbar
        mobile={mobile}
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
        allLocked={allLocked}
        onLockAll={lockAll}
        listOpen={listOpen}
        setListOpen={setListOpen}
        helpOpen={helpOpen}
        setHelpOpen={setHelpOpen}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        undo={store.undo}
        redo={store.redo}
        count={store.shapes.length}
        disabled={!store.ready}
        onClear={() => setConfirmClear(true)}
      />
      {mobile && selected && !tool && !editing && !dragging && <PropsBar s={selected} top={0} docked {...propsHandlers(selected)} />}
      <div
        ref={wrapRef}
        className="relative min-w-0 flex-1"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onContextMenu={(e) => {
          // 차트 그림 영역 안에서만 브라우저 메뉴를 막는다.
          const q = rel(e);
          if (vp && q.x <= vp.w && q.y <= vp.h) openMenu(e, null);
        }}
        onPointerLeave={() => tool && setDraft((d) => (d && !d.pts.length ? { ...d, hover: null } : d))}
        style={{ cursor: tool ? 'crosshair' : dragging ? 'grabbing' : undefined, touchAction: tool ? 'none' : undefined }}
      >
        {children}
        {vp && (
          <svg
            className="pointer-events-none absolute inset-0 z-10 h-full w-full"
            // 도형 · 핸들을 손가락으로 끌 때 브라우저가 화면 스크롤로 가져가지 않게(svg 안쪽 요소의 touch-action 은 무시돼서 바깥에 둔다)
            style={{ touchAction: 'none' }}
            role="img" aria-label={`그린 도형 ${shapes.length}개`}>
            <Markers />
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
                      selected={s.id === sel}
                      hovered={s.id === hoverId}
                      interactive={!tool && store.ready}
                      onDown={startDrag}
                      onHover={setHoverId}
                      onMenu={openMenu}
                      onEditText={(x) => !x.locked && setEditing({ kind: 'edit', id: x.id })}
                    />
                  ),
                )}
              {preview && <ShapeView s={preview} vp={vp} selected hovered={false} interactive={false} />}
              {/* 자석이 붙은 자리 */}
              {tool && draft?.hover && draft.snapped && (
                <circle cx={vp.x(draft.hover.t) ?? -9} cy={vp.y(draft.hover.p) ?? -9} r={3} fill="var(--fg)" />
              )}
            </g>
            {/* 축 라벨은 칸 밖(가격축 · 시간축)에 그린다 */}
            {showAll && shapes.map((s) => (s.hidden ? null : <AxisLabels key={s.id} s={s} vp={vp} selected={s.id === sel} />))}
            {preview && <AxisLabels s={preview} vp={vp} selected />}
            {selected && showAll && !tool && <Handles s={selected} vp={vp} onDown={startDrag} />}
          </svg>
        )}

        {/* 안내 한 줄 */}
        <div className={`pointer-events-none absolute top-2 z-20 flex max-w-[calc(100%-90px)] ${mobile ? 'left-1/2 -translate-x-1/2' : 'left-2'}`}>
          {(notice || tool) && (
            <span className="rounded-[var(--r-pill)] bg-surface-3 px-3 py-1 text-[12px] text-fg shadow-[0_4px_14px_rgb(0_0_0/0.3)]" role="status">
              {notice ?? hintOf(tool!, draft?.pts.length ?? 0)}
            </span>
          )}
        </div>

        {selected && barPos && !tool && !editing && !mobile && (
          <BarAt cx={barPos.cx} y={barPos.y} areaW={vp?.w ?? 600}>
            <PropsBar
              s={selected}
              top={0}
              {...propsHandlers(selected)}
            />
          </BarAt>
        )}
        

        {editing && vp && (() => {
          const pt = editing.kind === 'new' ? editing.pt : editShape?.pts[0];
          if (!pt) return null;
          const isLine = editShape?.type === 'hline' || editShape?.type === 'hray';
          const x = isLine ? 12 : (vp.x(pt.t) ?? 0);
          const y = vp.y(pt.p) ?? 0;
          return (
            <TextEditor
              x={Math.max(4, Math.min(x, vp.w - 240))}
              y={Math.max(4, Math.min(y, vp.h - 90))}
              initial={editShape?.text ?? ''}
              max={isLine ? 20 : 100}
              multiline={!isLine}
              onCancel={() => setEditing(null)}
              onDone={(v) => {
                setEditing(null);
                if (editing.kind === 'new') {
                  if (!v) return; // 빈 글이면 만들지 않는다
                  const s = { ...makeShape(TOOL.text, [pt], styleFor('text')), text: v };
                  change([...shapesRef.current, s]);
                  setSel(s.id);
                } else if (editShape && v !== (editShape.text ?? '')) {
                  if (!v && editShape.type === 'text') remove(editShape.id);
                  else patch(editShape.id, { text: v || undefined });
                }
              }}
            />
          );
        })()}

        {menu && <ContextMenu x={Math.min(menu.x, (vp?.w ?? 600) - 204)} y={Math.min(menu.y, (vp?.h ?? 400) - 140)} items={menuItems()} onClose={() => setMenu(null)} sheet={mobile} />}

        {listOpen && (
          <ListPanel
            sheet={mobile}
            shapes={store.shapes}
            unknownCount={store.unknownCount}
            sel={sel}
            showAll={showAll}
            allLocked={allLocked}
            onPick={(s) => {
              if (s.hidden) patch(s.id, { hidden: false });
              setSel(s.id);
              setShowAll(true);
              // 화면 밖이면 차트를 그 도형 첫 점으로 옮긴다.
              const v = vpRef.current;
              const x = s.pts[0].t ? v?.x(s.pts[0].t) : null;
              if (chart && v && s.pts[0].t && (x === null || x === undefined || x < 0 || x > v.w)) {
                const r = chart.timeScale().getVisibleLogicalRange();
                const i = v.ix.idxOf(s.pts[0].t);
                if (r) {
                  const half = (r.to - r.from) / 2;
                  chart.timeScale().setVisibleLogicalRange({ from: i - half, to: i + half });
                }
              }
            }}
            onPatch={patch}
            onDelete={remove}
            onShowAll={() => setShowAll((v) => !v)}
            onLockAll={lockAll}
            onClear={() => setConfirmClear(true)}
            onClose={() => setListOpen(false)}
          />
        )}
        {helpOpen && <HelpPopover onClose={() => setHelpOpen(false)} />}

        {confirmClear && (
          <div className="absolute inset-0 z-50 grid place-items-center bg-[rgb(0_0_0/0.35)]" onPointerDown={(e) => e.stopPropagation()}>
            <div role="alertdialog" aria-modal="true" aria-labelledby="dw-clear-t" className="w-[260px] rounded-[var(--r-panel)] bg-surface-3 p-4 shadow-[0_16px_40px_rgb(0_0_0/0.45)]">
              <p id="dw-clear-t" className="text-[13.5px] font-semibold text-fg">
                도형 {store.shapes.length}개를 모두 지울까요?
              </p>
              <p className="mt-1 text-[12px] text-mute">지운 뒤에도 되돌리기로 살릴 수 있어요.</p>
              <div className="mt-3.5 flex justify-end gap-2">
                <button type="button" className="chip" autoFocus onClick={() => setConfirmClear(false)}>
                  취소
                </button>
                <button
                  type="button"
                  className="chip"
                  data-on="true"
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
      </div>
    </div>
  );
}

/** 속성 막대를 도형 가운데 위에 두되 차트 안쪽으로 붙인다(막대 폭을 재서). */
function BarAt({ cx, y, areaW, children }: { cx: number; y: number; areaW: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current?.firstElementChild?.firstElementChild as HTMLElement | null;
    if (el && el.scrollWidth !== w) setW(el.scrollWidth);
  });
  const width = Math.min(w || 0, areaW - 8);
  const left = Math.max(4, Math.min(cx - width / 2, areaW - width - 4));
  return (
    <div ref={ref} className="absolute z-30" style={{ left, top: y, width: width || undefined, visibility: w ? 'visible' : 'hidden' }}>
      <div className="relative [&>div]:!static [&>div]:!translate-x-0 [&>div]:!max-w-full">{children}</div>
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
    <button type="button" className="rounded-[var(--r-pill)] bg-surface-3 px-2.5 py-0.5 text-[11.5px] font-medium text-fg hover:bg-accent-soft" onClick={retry}>
      다시 시도
    </button>
  );
  if (status === 'loadError') return <span className="flex items-center gap-2 text-[11.5px] text-warn">도형을 못 불러왔어요 {btn}</span>;
  if (status === 'error') return <span className="flex items-center gap-2 text-[11.5px] text-warn">저장 못 했어요 {btn}</span>;
  if (status === 'retrying') return <span className="text-[11.5px] text-warn">저장 못 했어요 · 다시 시도하는 중</span>;
  if (status === 'tooBig') return <span className="text-[11.5px] text-warn">도형이 너무 많아 저장 못 했어요. 몇 개 지워 주세요</span>;
  const text = status === 'saving' || status === 'pending' ? '저장 중' : status === 'saved' ? '저장됨' : '';
  return (
    <span className="text-[11.5px] text-faint" role="status">
      {text}
    </span>
  );
}

/* ───────── 도구 막대 ───────── */

/** 400ms 머무르면 옆에 뜨는 이름표. 같은 이름을 aria-label 에도 둔다. */
function Tip({ label, children, below }: { label: string; children: ReactNode; below?: boolean }) {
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
        <span
          className={`pointer-events-none absolute z-50 whitespace-nowrap rounded-[6px] bg-surface-3 px-2 py-1 text-[11.5px] text-fg shadow-[0_6px_18px_rgb(0_0_0/0.4)] ${
            below ? 'bottom-[calc(100%+6px)] left-1/2 -translate-x-1/2' : 'left-[calc(100%+8px)] top-1/2 -translate-y-1/2'
          }`}
        >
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
  mobile,
}: {
  label: string;
  tip?: string;
  on?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  onPointerDown?: () => void;
  onPointerUp?: () => void;
  mobile?: boolean;
}) {
  return (
    <Tip label={tip ?? label} below={mobile}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={on}
        disabled={disabled}
        onClick={onClick}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        className={`grid shrink-0 place-items-center rounded-[var(--r-field)] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent-line)] disabled:opacity-35 ${
          mobile ? 'h-11 w-11' : 'h-8 w-8'
        } ${on ? 'bg-accent-soft text-fg' : 'text-mute hover:bg-surface-3 hover:text-fg'}`}
      >
        {children}
      </button>
    </Tip>
  );
}

function Toolbar(p: {
  mobile: boolean;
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
  allLocked: boolean;
  onLockAll: () => void;
  listOpen: boolean;
  setListOpen: (f: (v: boolean) => boolean) => void;
  helpOpen: boolean;
  setHelpOpen: (f: (v: boolean) => boolean) => void;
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
  const { flyout, setFlyout, mobile } = p;
  useEffect(() => {
    if (!flyout) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setFlyout(null);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [flyout, setFlyout]);

  const A = altKey();
  const keyOf = (t: ToolDef) => (t.key ? ` · ${A}+${t.key === 'R' ? 'Shift+R' : t.key}` : '');
  const groups = GROUPS.map((g) => ({ ...g, tools: TOOLS.filter((t) => t.group === g.id) }));

  return (
    <div
      ref={ref}
      className={`relative z-30 flex shrink-0 items-center bg-surface-2 ${
        mobile ? 'h-[52px] w-full gap-1 overflow-x-auto px-2 [scrollbar-width:none]' : 'w-10 flex-col gap-0.5 py-2'
      }`}
      role="toolbar"
      aria-label="그리기 도구"
      aria-orientation={mobile ? 'horizontal' : 'vertical'}
      onKeyDown={(e) => {
        // 화살표로 도구 사이를 옮겨 다닌다(도구 막대 안에서만).
        const next = mobile ? ['ArrowRight', 'ArrowLeft'] : ['ArrowDown', 'ArrowUp'];
        if (!next.includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        const list = [...(ref.current?.querySelectorAll<HTMLButtonElement>(':scope button[aria-label]:not(:disabled)') ?? [])].filter(
          (b) => !b.closest('[role=menu]'),
        );
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        list[(i + (e.key === next[0] ? 1 : list.length - 1)) % list.length]?.focus();
      }}
    >
      <IconBtn mobile={mobile} label="선택" tip="선택 · Esc" on={!p.toolId} onClick={() => p.pickTool(null)}>
        <Cursor size={18} />
      </IconBtn>
      {groups.map((g) => {
        const shown = TOOL[g.tools.some((t) => t.id === p.groupTool[g.id]) ? p.groupTool[g.id] : g.tools[0].id];
        const active = p.toolId !== null && TOOL[p.toolId].group === g.id;
        const many = g.tools.length > 1;
        return (
          <div key={g.id} className={`relative ${mobile ? '' : 'mt-2'}`}>
            <IconBtn
              mobile={mobile}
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
                className={`absolute bottom-0 right-0 grid place-items-center text-faint hover:text-fg ${mobile ? 'h-5 w-5' : 'h-3.5 w-3.5'}`}
              >
                <svg width="6" height="6" viewBox="0 0 6 6" aria-hidden>
                  <path d="M6 0V6H0Z" fill="currentColor" />
                </svg>
              </button>
            )}
            {p.flyout === g.id && (
              <div
                className={`z-40 rounded-[var(--r-field)] bg-surface-3 p-1 shadow-[0_10px_28px_rgb(0_0_0/0.4)] ${
                  mobile ? 'fixed inset-x-2 bottom-[60px]' : 'absolute left-[calc(100%+6px)] top-0 w-[196px]'
                }`}
                role="menu"
                aria-label={g.name}
              >
                {g.tools.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={p.toolId === t.id}
                    onClick={() => p.pickTool(t.id)}
                    className={`flex w-full items-center gap-2.5 rounded-[6px] px-2 text-left text-[12.5px] ${mobile ? 'h-11' : 'py-1.5'} ${
                      p.toolId === t.id ? 'bg-accent-soft text-fg' : 'text-mute hover:bg-surface-2 hover:text-fg'
                    }`}
                  >
                    <span className="grid h-5 w-5 place-items-center">{TOOL_ICON[t.id]}</span>
                    <span className="flex-1">{t.name}</span>
                    {t.key && <span className="num text-[11px] text-faint">{keyOf(t).slice(3)}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <div className={`flex items-center gap-0.5 ${mobile ? 'ml-2' : 'mt-auto flex-col pt-3'}`}>
        <IconBtn
          mobile={mobile}
          label="자석"
          tip={`자석 ${p.magnet ? '켜짐' : '꺼짐'} · 봉의 시가·고가·저가·종가에 붙어요 (${modKey()} 누르는 동안 반대)`}
          on={p.magnet}
          onClick={() => p.setMagnet((v) => !v)}
        >
          <Magnet size={18} />
        </IconBtn>
        <IconBtn mobile={mobile} label="연속 그리기" tip={`연속 그리기 ${p.sticky ? '켜짐' : '꺼짐'}`} on={p.sticky} onClick={() => p.setSticky((v) => !v)}>
          <PushPin size={18} />
        </IconBtn>
        <IconBtn mobile={mobile} label={p.allLocked ? '모두 잠금 풀기' : '모두 잠금'} on={p.allLocked} disabled={p.count === 0 || p.disabled} onClick={p.onLockAll}>
          {p.allLocked ? <Lock size={18} /> : <LockOpen size={18} />}
        </IconBtn>
        <IconBtn mobile={mobile} label={p.showAll ? '도형 모두 숨기기' : '도형 모두 보이기'} on={!p.showAll} onClick={() => p.setShowAll((v) => !v)}>
          {p.showAll ? <Eye size={18} /> : <EyeSlash size={18} />}
        </IconBtn>
        <IconBtn mobile={mobile} label="도형 목록" on={p.listOpen} onClick={() => p.setListOpen((v) => !v)}>
          <ListBullets size={18} />
        </IconBtn>
        <IconBtn mobile={mobile} label="되돌리기" tip={`되돌리기 · ${modKey()}+Z`} disabled={!p.canUndo} onClick={p.undo}>
          <ArrowCounterClockwise size={18} />
        </IconBtn>
        <IconBtn mobile={mobile} label="다시하기" tip={`다시하기 · ${modKey() === '⌘' ? '⌘+Shift+Z' : 'Ctrl+Y'}`} disabled={!p.canRedo} onClick={p.redo}>
          <ArrowClockwise size={18} />
        </IconBtn>
        {!mobile && (
          <IconBtn mobile={mobile} label="단축키 도움말" tip="단축키 도움말 · ?" on={p.helpOpen} onClick={() => p.setHelpOpen((v) => !v)}>
            <Keyboard size={18} />
          </IconBtn>
        )}
        <IconBtn mobile={mobile} label={`도형 모두 지우기 (${p.count}개)`} disabled={p.count === 0 || p.disabled} onClick={p.onClear}>
          <Trash size={18} />
        </IconBtn>
      </div>
    </div>
  );
}
