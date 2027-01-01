/**
 * 단일 API 표면.
 *
 *   GET  /api/status
 *   GET  /api/periods
 *   GET  /api/screener?date&n&market&minTradedValue&buyerType&limit&mode&start&end
 *   GET  /api/patterns?date&pattern&minScore&confirmedOnly&limit
 *   GET  /api/stock/{symbol}?date&days
 *   GET  /api/drawings?symbol
 *   PUT  /api/drawings?symbol            (body: 도형 배열)
 *   GET  /api/udf/config|time|symbols|search|history      ← TradingView UDF
 */
import { NextResponse } from 'next/server';
import { env, exec, query, todayKst } from '@/lib/core';
import {
  availablePeriods,
  runScreener,
  runScreenerFromPeriod,
  type MarketFilter,
  type ScreenerParams,
} from '@/domain/screener';
import { INVESTOR_LABEL, activeProviders, type InvestorType } from '@/providers/investor-flow';
import { FLOW_LABEL, HANDBUY_LABEL } from '@/domain/handbuy';
import { dartViewerUrl } from '@/providers/dart';
import { kisInfo } from '@/providers/kis';
import { PATTERN_CATALOG, STAGE_KO } from '@/domain/patterns';
import { SIGNAL_KO, linesForSymbol } from '@/domain/lines';
import { DEFAULT_RULE, runRule, type Rule } from '@/domain/rules';
import { overLimit } from '@/lib/ratelimit';
import { buildAlert } from '@/domain/alert';
import { starBadges } from '@/domain/starBadges';
import { ALERT_FILTER_LINES, ALERT_RULES, alertPreview, describeRule } from '@/domain/alertPreview';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ route: string[] }> };

const json = (data: unknown, status = 200) => NextResponse.json(data, { status });
const bad = (message: string, status = 400) => json({ error: message }, status);
const tooMany = () =>
  NextResponse.json({ error: '요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요.' }, { status: 429, headers: { 'Retry-After': '30' } });
/**
 * 하루 한 번 바뀌는 데이터라 엣지에 잠깐 붙여 둔다. 같은 종목을 다시 열거나 새로고침할 때
 * Neon 까지 다녀오지 않는다. 지난 값을 먼저 주고 뒤에서 새로 받는다(stale-while-revalidate).
 */
const cached = (data: unknown, sec = 60) =>
  NextResponse.json(data, {
    headers: { 'Cache-Control': `public, s-maxage=${sec}, stale-while-revalidate=${sec * 10}` },
  });

/**
 * 쿼리 값 검증(2026-10-17 QA): 날짜가 아니거나 숫자가 아닌 값이 DB 까지 가서 500 + DB 오류 문구를 그대로 내던 문제를 막는다.
 * 문제가 있으면 한국어 안내 문구를, 괜찮으면 null 을 돌려준다.
 */
const DATE_KEYS = ['date', 'start', 'end', 'from', 'to', 'minuteDate'];
const NUM_KEYS = ['days', 'limit', 'n', 'minScore', 'minTradedValue', 'max', 'markerMinPct', 'markerLimit', 'flowMinPct'];
function badQuery(q: URLSearchParams): string | null {
  for (const k of DATE_KEYS) {
    const v = q.get(k);
    if (v === null || v === '') continue;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    const ok = !!m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) === v;
    if (!ok) return `${k} 는 YYYY-MM-DD 모양의 날짜여야 해요.`;
  }
  for (const k of NUM_KEYS) {
    const v = q.get(k);
    if (v === null || v === '') continue;
    if (!Number.isFinite(Number(v))) return `${k} 는 숫자여야 해요.`;
  }
  return null;
}

/** DB 오류 문구는 밖으로 내보내지 않는다(내용은 서버 로그에만). */
function failure(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.startsWith('종목을 찾을 수 없습니다')) return bad(msg, 404);
  if ((e as { code?: unknown })?.code !== undefined || /invalid input syntax|violates|relation |column /.test(msg)) {
    console.error('[api]', msg);
    return bad('데이터를 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.', 500);
  }
  return bad(msg, 500);
}

export async function GET(req: Request, ctx: Ctx) {
  if (overLimit(req, 90)) return tooMany();
  const { route } = await ctx.params;
  const q = new URL(req.url).searchParams;
  const badMsg = badQuery(q);
  if (badMsg) return bad(badMsg, 400);

  try {
    switch (route[0]) {
      case 'status':
        return cached(await statusPayload(), 60);
      case 'periods':
        return cached({ periods: await availablePeriods() }, 300);
      case 'screener':
        return json(await screenerPayload(q));
      case 'patterns':
        return json(await patternsPayload(q));
      case 'stock':
        if (!route[1]) return bad('symbol 이 필요합니다.');
        return cached(await stockPayload(route[1], q), 120);
      case 'catalog':
        return json(catalogPayload());
      case 'handbuy':
        return cached(await handbuyPayload(q), 60);
      case 'alert-rules':
        // 알림 조건의 원천(읽기 전용). defs 는 맥미니 알림 작업이 그대로 쓰고, 못 읽으면 sd-rules.json 으로 되돌아간다.
        return cached({ rules: ALERT_RULES.map((d) => ({ id: d.id, name: d.name, lines: describeRule(d) })), filters: ALERT_FILTER_LINES, defs: ALERT_RULES }, 300);
      case 'alert-preview':
        // 오늘 알림 미리보기: 알림 작업과 같은 순서로 걸러 같은 문구를 만든다.
        return cached(await alertPreview(q.get('date') ?? todayKst()), 120);
      case 'stars': {
        // 웹 화면용 별 배지: ?date=YYYY-MM-DD&symbols=a,b,c (알림과 같은 기준)
        const sdate = q.get('date') ?? todayKst();
        const symbols = (q.get('symbols') ?? '').split(',').map((x) => x.trim()).filter((x) => /^[0-9A-Za-z]{6}$/.test(x));
        if (symbols.length === 0) return bad('symbols 가 필요합니다.');
        return cached({ date: sdate, badges: await starBadges(sdate, symbols) }, 60);
      }
      case 'alert': {
        // 장 마감 알림 문구: ?date=YYYY-MM-DD&symbols=a,b,c&max=5 (맥미니 알림 작업이 그대로 보낸다)
        const adate = q.get('date') ?? todayKst();
        const symbols = (q.get('symbols') ?? '').split(',').map((x) => x.trim()).filter((x) => /^[0-9A-Za-z]{6}$/.test(x));
        if (symbols.length === 0) return bad('symbols 가 필요합니다.');
        const max = Math.min(10, Math.max(1, Number(q.get('max') ?? 5)));
        return cached(await buildAlert(adate, symbols, max), 60);
      }
      case 'insider':
        return cached(await insiderPayload(q), 300);
      case 'find':
        return json({ items: await findInstruments(q.get('q') ?? '') });
      case 'lines':
        return json(await linesPayload(q));
      case 'series':
        return json(await marketSeries(q));
      case 'rule':
        return json(await runRule(ruleFromQuery(q)));
      case 'drawings':
        return json(await getDrawings(q.get('symbol')));
      case 'udf':
        return udf(route.slice(1), q);
      default:
        return bad(`알 수 없는 경로: /api/${route.join('/')}`, 404);
    }
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request, ctx: Ctx) {
  if (overLimit(req, 30, 'post')) return tooMany();
  const { route } = await ctx.params;
  try {
    if (route[0] === 'rule') {
      const body = (await req.json()) as Partial<Rule>;
      // POST 본문 date 도 같은 규칙으로 검증
      if (body.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(body.date))) return bad('date 는 YYYY-MM-DD 모양의 날짜여야 해요.', 400);
      const rule: Rule = { ...DEFAULT_RULE, date: todayKst(), ...body } as Rule;
      return json(await runRule(rule));
    }
    return bad(`알 수 없는 경로: /api/${route.join('/')}`, 404);
  } catch (e) {
    return failure(e);
  }
}

export async function PUT(req: Request, ctx: Ctx) {
  if (overLimit(req, 20, 'put')) return tooMany();
  const { route } = await ctx.params;
  if (route[0] !== 'drawings') return bad('지원하지 않는 경로', 404);
  // 로그인이 없는 서비스라 우리 화면에서 온 저장만 받고, 크기 · 모양 · 종목을 확인한다(2027-01-01 보안 점검).
  const origin = req.headers.get('origin');
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== req.headers.get('host')) return bad('이 화면에서만 저장할 수 있어요.', 403);
  const symbol = new URL(req.url).searchParams.get('symbol');
  if (!symbol || !/^[0-9A-Z]{6}$/.test(symbol)) return bad('symbol 이 필요합니다.');
  // content-length 는 보내는 쪽이 속이거나 뺄 수 있어 받은 글자 수로 센다.
  const text = await req.text();
  if (text.length > 200_000) return bad('본문이 너무 커요.', 413);
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return bad('도형 배열이 필요해요.');
  }
  if (!Array.isArray(payload) || payload.length > 500) return bad('도형은 500개까지 저장할 수 있어요.');
  if ((await query('select 1 from instruments where symbol = $1', [symbol])).length === 0) return bad('없는 종목이에요.', 404);
  await exec(
    `insert into chart_drawings (user_id, symbol, payload_json, updated_at)
     values ($1,$2,$3, now())
     on conflict (user_id, symbol) do update
       set payload_json = excluded.payload_json, updated_at = now()`,
    [env.defaultUserId, symbol, JSON.stringify(payload)],
  );
  return json({ ok: true, symbol, count: payload.length });
}

/* ───────────────────────────── status ───────────────────────────── */

/**
 * 시장 전체 수급 30일 시계열. 개인·외국인·기관합계의 일별 순매수 금액 합.
 * 상단 벤토의 미니 차트가 이걸 그린다. 종목 화면과 같은 색 규약을 쓴다.
 */
async function marketSeries(q: URLSearchParams) {
  // 보고 싶은 주체는 화면에서 갈아끼운다. 기본은 개인·외국인·기관합계.
  const investors = (q.get('investors') ?? 'individual,foreign,institution_total')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 6);
  const days = Math.min(240, Math.max(10, Number(q.get('days') ?? 60)));
  const cumulative = q.get('mode') === 'cumulative';

  const dates = (
    await query<{ d: string }>(
      `select to_char(date,'YYYY-MM-DD') d from trading_days
        where is_open order by date desc limit $1`,
      [days],
    )
  ).map((r) => r.d).reverse();
  if (dates.length === 0) return { rows: [], investors, cumulative };
  const from = dates[0];

  const flow = await query<{ d: string; t: string; amt: string }>(
    `select to_char(date,'YYYY-MM-DD') d, investor_type t, sum(net_buy_amount)::bigint amt
       from investor_flow_daily
      where investor_type = any($1) and date >= $2::date and net_buy_amount is not null
      group by date, investor_type
      order by date`,
    [investors, from],
  );

  /**
   * KOSPI 지수. 별도 지수 데이터를 받지 않고 보유한 일봉으로 시가총액 가중해
   * 산출한 근사치다. 시작일을 100 으로 두고 상대 변화만 본다.
   * 수급과 지수의 방향 비교가 목적이라 절대 레벨은 필요 없다.
   */
  /**
   * 시장 지수. 별도 지수 데이터를 받지 않고 보유 일봉으로 만든다.
   *
   * 시가총액 가중은 쓰지 않는다. 날짜마다 존재하는 종목이 다르면(폴백 수집으로
   * 일부만 채운 날) 합계가 종목 수를 따라 움직여 시세와 무관한 선이 나온다.
   * 실제로 그 방식은 30거래일에 25% 하락으로 찍혔다.
   *
   * 대신 구성종목을 구간 내내 존재하는 것으로 고정하고, 일별 수익률의
   * 중앙값을 연쇄한다. 중앙값이라 소수 종목의 급등락에도 흔들리지 않는다.
   */
  const idx = await query<{ d: string; v: string }>(
    `with span as (
       select date from trading_days where is_open and date >= $1::date
     ), members as (
       select o.symbol
         from ohlcv_daily o
         join instruments i on i.symbol = o.symbol
        where o.date >= $1::date and i.market = 'KOSPI'
        group by o.symbol
       having count(distinct o.date) = (select count(*) from span)
     ), rets as (
       select o.date,
              o.c / nullif(lag(o.c) over (partition by o.symbol order by o.date), 0) - 1 as r
         from ohlcv_daily o
        where o.date >= $1::date and o.symbol in (select symbol from members)
     )
     select to_char(date,'YYYY-MM-DD') d,
            coalesce(percentile_cont(0.5) within group (order by r), 0)::text v
       from rets
      where r is not null
      group by date
      order by date`,
    [from],
  );


  const byDate = new Map<string, Record<string, string | number>>();
  for (const d of dates) byDate.set(d, { date: d.slice(5) });
  for (const r of flow) {
    const row = byDate.get(r.d);
    if (row) row[r.t] = Math.round(Number(r.amt) / 1e8); // 억원
  }
  // 중앙값 수익률을 연쇄해 시작일 100 기준의 지수로 만든다.
  let level = 100;
  for (const r of idx) {
    level *= 1 + Number(r.v);
    const row = byDate.get(r.d);
    if (row) row.kospi = Number(level.toFixed(2));
  }

  const rows = [...byDate.values()];
  if (cumulative) {
    const acc: Record<string, number> = {};
    for (const row of rows) {
      for (const t of investors) {
        acc[t] = (acc[t] ?? 0) + Number(row[t] ?? 0);
        row[t] = acc[t];
      }
    }
  }
  return { rows, investors, cumulative };
}

async function statusPayload() {
  const runsRaw = await query(
    `select to_char(date,'YYYY-MM-DD') date, step, status, row_count, error, provider,
            to_char(ran_at, 'YYYY-MM-DD HH24:MI') ran_at
       from batch_runs
      -- 주말·휴장일에도 수집 워크플로우가 돌아 "수급 대기·프로그램 일부"가 찍힌다.
      -- 장이 열린 날의 실행만 상태로 보여 준다(열린 날이 하나도 없으면 가장 최근 실행).
      where date = coalesce(
              (select max(b.date) from batch_runs b
                 join trading_days t on t.date = b.date and t.is_open
                where extract(dow from b.date) not in (0, 6)),
              (select max(date) from batch_runs))
      order by step`,
  );
  // 금융위 공공데이터 일봉은 장 마감 당일에 공시되지 않아 늘 "대기"로 남는다. 일봉은 KIS 가 이미 채우므로
  // 문제가 아니라는 설명을 붙여 실제 장애로 읽히지 않게 한다(2026-10-13).
  const runs = runsRaw.map((r) =>
    r.step === 'ohlcv' && r.status === 'pending'
      ? { ...r, note: '공공데이터(금융위) 일봉은 장 마감 당일 공시되지 않아요. 일봉은 KIS 로 이미 채워져 있어요.' }
      : r,
  );
  const counts = await query(
    `select
       -- 큰 테이블은 정확한 count(*) 가 전수 스캔이다. 일봉이 100만 행이 되면서
       -- 상태 조회 한 번에 1초 넘게 걸렸고 콜드 스타트가 겹치면 함수가 타임아웃했다.
       -- 화면에 쓰는 값은 규모 표시용이라 통계 추정치로 충분하다.
       greatest((select reltuples from pg_class where oid = to_regclass('ohlcv_daily')), 0)::bigint         as ohlcv,
       greatest((select reltuples from pg_class where oid = to_regclass('investor_flow_daily')), 0)::bigint as flow_daily,
       (select count(*) from investor_flow_period) as flow_period,
       (select count(*) from insider_trades)       as insider,
       (select count(*) from pattern_hits)         as patterns,
       (select count(*) from pattern_hits where confirmed) as patterns_confirmed,
       (select count(*) from instruments)          as instruments,
       (select count(*) from instruments where free_float_basis = 'computed') as float_computed,
       (select to_char(max(date),'YYYY-MM-DD') from trading_days where is_open) as last_trading_day,
       -- 화면이 기본으로 잡아야 할 날. 거래일 달력은 수급만 들어와도 개장으로 표시되지만
       -- 일봉·패턴은 그보다 늦게 채워진다. 그 반쯤 찬 날을 기본값으로 두면
       -- 어떤 조건을 걸어도 0건이 나와 "검색이 안 된다"로 보인다.
       (select to_char(max(date),'YYYY-MM-DD') from pattern_hits) as last_complete_day,
       -- 원천 표시도 전수 스캔이었다. 최근 것만 본다.
       (select string_agg(distinct source, ', ') from investor_flow_daily
         where date >= (select max(date) - 7 from investor_flow_daily)) as flow_source`,
  );
  const providers = (await activeProviders()).map((p) => ({
    id: p.id,
    label: p.label,
    covers: p.covers.map((c) => INVESTOR_LABEL[c]),
  }));
  const failed = runs.filter((r) => r.status === 'failed').length;
  return {
    runs,
    counts: counts[0] ?? {},
    providers,
    configuredProviders: env.investorFlowProviders,
    overall: runs.length === 0 ? 'none' : failed > 0 ? 'partial' : 'ok',
  };
}

/* ──────────────────────────── catalog ──────────────────────────── */

/** UI 드롭다운이 참조하는 단일 카탈로그 (투자자 구분 / 패턴 / 단계 / 라인 시그널) */
function catalogPayload() {
  return {
    investors: (Object.keys(INVESTOR_LABEL) as InvestorType[]).map((id) => ({
      id,
      ko: INVESTOR_LABEL[id],
      group:
        id === 'individual' ? '개인'
        : id === 'foreign' || id === 'other_foreign' ? '외국인'
        : id === 'other_corp' ? '기타법인'
        : '기관',
    })),
    // 조건 검색은 손매수 가상 주체까지 고를 수 있다. 상단 비교 차트(investors)는 원자료 주체만.
    flowInvestors: [
      ...(Object.keys(INVESTOR_LABEL) as InvestorType[]).map((id) => ({ id, ko: INVESTOR_LABEL[id] })),
      ...Object.entries(HANDBUY_LABEL).map(([id, ko]) => ({ id, ko })),
    ],
    patterns: PATTERN_CATALOG,
    stages: Object.entries(STAGE_KO).map(([id, ko]) => ({ id, ko })),
    lineSignals: Object.entries(SIGNAL_KO).map(([id, ko]) => ({ id, ko })),
    metrics: [
      { id: 'float_pct', ko: '유통주식수 대비 %' },
      { id: 'amount', ko: '순매수 금액(원)' },
      { id: 'turnover_x', ko: '평소 거래대금 대비 배수' },
      { id: 'qty', ko: '순매수 수량(주)' },
      { id: 'z_score', ko: '평소 대비 이탈(σ, 20일)' },
      { id: 'streak', ko: '연속 순매수 일수' },
    ],
    kis: kisInfo(),
    defaultRule: DEFAULT_RULE,
  };
}

/* ────────────────────────── 조건 빌더 ────────────────────────── */

/** GET 으로도 규칙을 넘길 수 있게 rule=<json> 을 받는다. */
function ruleFromQuery(q: URLSearchParams): Rule {
  const raw = q.get('rule');
  const base: Rule = { ...DEFAULT_RULE, date: q.get('date') ?? todayKst() } as Rule;
  if (!raw) return base;
  try {
    return { ...base, ...(JSON.parse(raw) as Partial<Rule>) } as Rule;
  } catch {
    return base;
  }
}

/* ──────────────────────────── lines ──────────────────────────── */

async function linesPayload(q: URLSearchParams) {
  const date = q.get('date') ?? todayKst();
  const from = q.get('from') || null;
  const signal = q.get('signal');
  const minScore = Number(q.get('minScore') ?? 40);
  const limit = Math.min(300, Number(q.get('limit') ?? 100));
  const market = q.get('market') ?? 'ALL';
  const minTradedValue = Number(q.get('minTradedValue') ?? 1_000_000_000);

  const rows = await query(
    `select s.symbol, i.name, i.market, s.signal, s.score, s.detail_json as detail,
            o.c as close, o.traded_value,
            case when prev.c is not null and prev.c <> 0
                 then round((o.c - prev.c) / prev.c * 100, 2) end as change_pct,
            coalesce(pat.tags, '[]'::jsonb) as patterns
       from (
         select distinct on (symbol, signal) *
           from line_signals
          where date between coalesce($7::date, $1::date) and $1::date
          order by symbol, signal, date desc
       ) s
       join instruments i on i.symbol = s.symbol
       join ohlcv_daily o on o.symbol = s.symbol and o.date = s.date
       left join lateral (
         select c from ohlcv_daily p where p.symbol = s.symbol and p.date < s.date
          order by p.date desc limit 1
       ) prev on true
       left join lateral (
         select jsonb_agg(jsonb_build_object(
                  'pattern', ph.pattern, 'direction', ph.direction,
                  'stage', ph.stage, 'score', ph.score)) as tags
           from pattern_hits ph
          where ph.symbol = s.symbol and ph.date = s.date and ph.score >= 55
       ) pat on true
      where ($2::text is null or s.signal = $2)
        and s.score >= $3
        and o.traded_value >= $4
        and ($5 = 'ALL' or i.market = $5)
      order by s.score desc
      limit $6`,
    [date, signal, minScore, minTradedValue, market, limit, from],
  );
  return { date, signal, minScore, count: rows.length, signalLabels: SIGNAL_KO, rows };
}

/* ──────────────────────────── screener ──────────────────────────── */

function screenerParams(q: URLSearchParams): ScreenerParams {
  return {
    date: q.get('date') ?? todayKst(),
    n: Number(q.get('n') ?? 5),
    market: (q.get('market') ?? 'ALL') as MarketFilter,
    minTradedValue: Number(q.get('minTradedValue') ?? 1_000_000_000),
    buyerType: (q.get('buyerType') ?? 'private_fund') as InvestorType,
    limit: Math.min(500, Number(q.get('limit') ?? 100)),
  };
}

async function screenerPayload(q: URLSearchParams) {
  const params = screenerParams(q);
  if (q.get('mode') === 'period') {
    const start = q.get('start');
    const end = q.get('end');
    if (!start || !end) throw new Error('period 모드는 start/end 가 필요합니다.');
    return runScreenerFromPeriod(params, start, end);
  }
  return runScreener(params);
}

/* ──────────────────────────── patterns ──────────────────────────── */

async function patternsPayload(q: URLSearchParams) {
  const date = q.get('date') ?? todayKst();
  const patterns = q.get('patterns')?.split(',').filter(Boolean) ?? null;
  const directions = q.get('directions')?.split(',').filter(Boolean) ?? null;
  const stages = q.get('stages')?.split(',').filter(Boolean) ?? null;
  const minScore = Number(q.get('minScore') ?? 60);
  const limit = Math.min(300, Number(q.get('limit') ?? 150));
  const market = q.get('market') ?? 'ALL';
  const minTradedValue = Number(q.get('minTradedValue') ?? 1_000_000_000);
  // 수급 태그: 이 임계값 이상 들어온 주체만 칩으로 붙인다
  const flowMinPct = Number(q.get('flowMinPct') ?? 0.3);
  // 기간 모드: from 이 오면 [from, date] 범위의 스캔을 모두 훑되,
  // 같은 종목·패턴은 기간 내 최신 스캔 하나만 대표로 남긴다.
  const from = q.get('from') || null;

  const rows = await query(
    `select p.symbol, i.name, i.market, p.pattern, p.direction, p.kind, p.stage,
            p.score, p.confirmed, p.pivot_price, p.distance_pct,
            to_char(p.breakout_date,'YYYY-MM-DD') breakout_date,
            to_char(p.start_date,'YYYY-MM-DD') start_date,
            to_char(p.end_date,'YYYY-MM-DD') end_date,
            p.evidence_json as evidence,
            o.c as close, o.traded_value,
            coalesce(fl.tags, '[]'::jsonb) as flow_tags,
            coalesce(ls.tags, '[]'::jsonb) as line_tags
       from (
         select distinct on (symbol, pattern) *
           from pattern_hits
          where date between coalesce($10::date, $1::date) and $1::date
          order by symbol, pattern, date desc
       ) p
       join instruments i on i.symbol = p.symbol
       join ohlcv_daily o on o.symbol = p.symbol and o.date = p.date
       left join lateral (
         select jsonb_agg(t) as tags from (
           select e.investor_type, max(e.float_ratio_pct) as float_pct,
                  to_char(max(e.date),'YYYY-MM-DD') as on_date
             from flow_events e
            where e.symbol = p.symbol
              and e.date between coalesce(p.start_date, p.date - 60) and p.date
              and e.float_ratio_pct >= $6
            group by e.investor_type
            order by max(e.float_ratio_pct) desc
            limit 4
         ) t
       ) fl on true
       left join lateral (
         select jsonb_agg(jsonb_build_object('signal', s.signal, 'score', s.score)) as tags
           from line_signals s where s.symbol = p.symbol and s.date = p.date
       ) ls on true
      where p.score >= $2
        and ($3::text[] is null or p.pattern = any($3))
        and ($4::text[] is null or p.direction = any($4))
        and ($5::text[] is null or p.stage = any($5))
        and o.traded_value >= $7
        and ($8 = 'ALL' or i.market = $8)
      order by p.score desc
      limit $9`,
    [date, minScore, patterns, directions, stages, flowMinPct, minTradedValue, market, limit, from],
  );
  return {
    date,
    from,
    minScore,
    count: rows.length,
    stageLabels: STAGE_KO,
    signalLabels: SIGNAL_KO,
    investorLabels: FLOW_LABEL,
    catalog: PATTERN_CATALOG,
    rows,
  };
}

/* ───────────────────────────── stock ───────────────────────────── */

/**
 * 종목 찾기. 이름 앞부분 · 이름 포함 · 종목코드 세 가지를 한 번에 받는다.
 * 정렬은 최근 거래대금 순이다. "삼성"으로 20개가 나올 때 삼성전자가 위에 있어야 한다.
 */
async function findInstruments(raw: string) {
  const term = raw.trim();
  if (term.length === 0) return [];
  const like = `%${term}%`;
  return query<{ symbol: string; name: string; market: string; traded_value: string | null }>(
    `select i.symbol, i.name, i.market, o.traded_value
       from instruments i
       left join lateral (
         select traded_value from ohlcv_daily o2
          where o2.symbol = i.symbol order by o2.date desc limit 1
       ) o on true
      where i.name ilike $1 or i.symbol like $1
      order by (i.name ilike $2) desc, coalesce(o.traded_value, 0) desc
      limit 12`,
    [like, `${term}%`],
  );
}

/**
 * 손매수 상위. 외국인·기관·합계 중 하나를 골라 그날 직접 주문으로 가장 많이 산(판) 종목을 준다.
 * 손매수는 (외국인+기관 순매수) − 프로그램 순매수이고, flow_events 의 가상 주체로 들어 있다.
 */
/** 최근 임원 장내매수 목록(등기·비등기 임원, 공시 원문에서 취득방법이 장내매수로 확인된 건만). */
async function insiderPayload(q: URLSearchParams) {
  const days = Math.min(120, Math.max(1, Number(q.get('days') ?? 14)));
  const limit = Math.min(100, Math.max(1, Number(q.get('limit') ?? 30)));
  const rows = await query(
    `select t.symbol, i.name, i.market,
            to_char(t.trade_date,'YYYY-MM-DD') trade_date,
            to_char(t.disclosed_at,'YYYY-MM-DD') disclosed_at,
            t.officer_name, t.position, t.registered,
            t.change_qty::text qty, t.unit_price::text price,
            (t.change_qty * t.unit_price)::text amount, t.rcept_no
       from insider_trades t
       join instruments i on i.symbol = t.symbol
      where t.is_open_market_buy and t.trade_date >= current_date - $1::int
      order by t.trade_date desc, (t.change_qty * t.unit_price) desc nulls last
      limit $2`,
    [days, limit],
  );
  return {
    days,
    rows: rows.map((r) => ({ ...r, dartUrl: dartViewerUrl(String(r.rcept_no)) })),
    notes: ['공시 원문에서 취득방법이 장내매수로 확인된 건만 보여줘요. 거래일은 공시일보다 며칠 앞서요.'],
  };
}

async function handbuyPayload(q: URLSearchParams) {
  const date = q.get('date') ?? todayKst();
  const kindRaw = q.get('kind') ?? 'total';
  const kind = kindRaw === 'foreign' || kindRaw === 'institution' ? kindRaw : 'total';
  const side = q.get('side') === 'sell' ? 'sell' : 'buy';
  const market = q.get('market');
  const limit = Math.min(100, Math.max(1, Number(q.get('limit') ?? 30)));
  const type = kind === 'foreign' ? 'handbuy_foreign' : kind === 'institution' ? 'handbuy_institution' : 'handbuy_total';

  const day = (
    await query<{ d: string | null }>(
      `select to_char(max(date),'YYYY-MM-DD') d from flow_events
        where investor_type = 'handbuy_total' and date <= $1::date`,
      [date],
    )
  )[0]?.d;
  if (!day) {
    return {
      date: null,
      rows: [],
      notes: ['아직 손매수를 계산할 프로그램매매 데이터가 없어요. 다음 수집 때부터 쌓여요.'],
    };
  }

  const rows = await query(
    `select e.symbol, i.name, i.market,
            e.net_buy_amount::text amt, e.net_buy_qty::text qty,
            e.float_ratio_pct::text pct, e.z20::text z, e.streak,
            o.c::text close,
            round((o.c / nullif(po.c, 0) - 1) * 100, 2)::text chg,
            o.traded_value::text tv,
            p.net_amt::text prog
       from flow_events e
       join instruments i on i.symbol = e.symbol
       left join ohlcv_daily o on o.symbol = e.symbol and o.date = e.date
       left join lateral (
         select c from ohlcv_daily where symbol = e.symbol and date < e.date order by date desc limit 1
       ) po on true
       left join program_trade_daily p on p.symbol = e.symbol and p.date = e.date
      where e.date = $1::date and e.investor_type = $2 and e.net_buy_amount is not null
        and ($3::text is null or i.market = $3)
      order by e.net_buy_amount ${side === 'buy' ? 'desc' : 'asc'}
      limit $4::int`,
    [day, type, market, limit],
  );
  return {
    date: day,
    kind,
    side,
    rows,
    notes: [
      '손매수 = (외국인+기관 순매수) − 프로그램 순매수. 프로그램매매가 외국인·기관이라고 보고 뺀 근사치예요.',
    ],
  };
}

async function stockPayload(symbol: string, q: URLSearchParams) {
  const date = q.get('date') ?? todayKst();
  const days = Math.min(400, Number(q.get('days') ?? 120));

  // 서로 의존하지 않는 질의는 한꺼번에 던진다. 순서대로 await 하면 Neon(싱가포르)까지의
  // 왕복이 질의 수만큼 쌓여 상세 페이지가 몇 초씩 걸렸다. 아래에서 한 번에 받는다.
  const instrumentP = query(
    `select symbol, name, market, isin, corp_code,
            listed_shares, major_holder_shares, treasury_shares,
            free_float_shares, free_float_basis,
            to_char(free_float_updated_at,'YYYY-MM-DD') free_float_updated_at
       from instruments where symbol = $1`,
    [symbol],
  );

  const barsP = query(
    // 거래정지·무거래일은 KIS 가 시가·고가·저가를 0 으로 준다(전체의 약 5%). 0 으로 그리면 차트가 바닥까지 꺼져서 종가로 채운다.
    `select to_char(date,'YYYY-MM-DD') date,
            case when o > 0 then o else c end o, case when h > 0 then h else c end h, case when l > 0 then l else c end l,
            c, volume, traded_value
       from ohlcv_daily where symbol = $1 and date <= $2
       order by date desc limit $3`,
    [symbol, date, days],
  );

  const flowP = query(
    `select to_char(date,'YYYY-MM-DD') date, investor_type, net_buy_qty, net_buy_amount, source
       from investor_flow_daily
      where symbol = $1 and date <= $2
      order by date desc limit $3`,
    [symbol, date, days * 12],
  );

  const periodsP = query(
    `select to_char(start_date,'YYYY-MM-DD') start, to_char(end_date,'YYYY-MM-DD') "end",
            investor_type, net_buy_qty, net_buy_amount, source
       from investor_flow_period where symbol = $1 order by end_date desc`,
    [symbol],
  );

  const membersP = query(
    `select to_char(date,'YYYY-MM-DD') date, member_name, buy_qty, sell_qty,
            (buy_qty - sell_qty) as net_qty, source
       from member_flow_daily where symbol = $1 and date <= $2
       order by date desc, (buy_qty - sell_qty) desc limit 60`,
    [symbol, date],
  );

  const insidersP = query(
    `select rcept_no, to_char(trade_date,'YYYY-MM-DD') trade_date,
            to_char(disclosed_at,'YYYY-MM-DD') disclosed_at,
            officer_name, position, registered, change_qty, method, is_open_market_buy
       from insider_trades where symbol = $1
       order by trade_date desc nulls last limit 50`,
    [symbol],
  );

  // 스캔 날짜를 섞으면 같은 패턴이 날짜별로 중복돼 내려간다(쌍바닥 08-05 + 08-06).
  // 종목 상세가 보여줄 것은 "지금 이 종목의 패턴"이므로 최신 스캔 날짜 하나로 한정한다.
  const patternsP = query(
    `select pattern, score, confirmed, evidence_json as evidence,
            to_char(date,'YYYY-MM-DD') date, direction, stage,
            pivot_price, distance_pct, hist_win, hist_n
       from pattern_hits
      where symbol = $1
        and date = (select max(date) from pattern_hits where symbol = $1)
      order by score desc
      limit 8`,
    [symbol],
  );

  // 차트 봉에 얹을 수급 마커.
  // 고정 임계값만 쓰면 대형주는 유통주식수가 커서 아무것도 안 잡힌다(삼성전자 0.3% = 1,750만주).
  // 그래서 임계값을 넘긴 날이 없으면 "유입/유출이 가장 컸던 상위 N일"을 대신 보여준다.
  // 차트에서 주체·임계값을 직접 고르므로 넉넉히 내려보내고 거르는 건 화면이 한다.
  // 서버가 미리 30건으로 줄여 두면 "사모만 보기" 를 눌렀을 때 표본이 몇 개 안 남는다.
  const markerMinPct = Number(q.get('markerMinPct') ?? 0.3);
  const markerLimit = Math.min(600, Number(q.get('markerLimit') ?? 30));
  const markerSql = (minPct: number) =>
    query(
      `select to_char(e.date,'YYYY-MM-DD') date, e.investor_type, e.net_buy_qty, e.net_buy_amount,
              e.float_ratio_pct, e.turnover_x, e.float_basis, e.z20, e.streak
         from flow_events e
        where e.symbol = $1 and e.date <= $2::date and e.date >= ($2::date - $3::int)
          and e.investor_type <> 'institution_total'
          and abs(coalesce(e.float_ratio_pct, 0)) >= $4::numeric
        order by abs(e.float_ratio_pct) desc nulls last
        limit $5::int`,
      [symbol, date, days, minPct, markerLimit],
    );
  // 임계값 질의와 대체(0) 질의를 둘 다 미리 던져 두고, 앞쪽이 비었을 때만 뒤쪽을 쓴다.
  const markersP = markerSql(markerMinPct);
  const markersAnyP = markerMinPct > 0 ? markerSql(0) : markersP;

  // 손매수(프로그램 제외) 일별. 외국인·기관·합계가 flow_events 의 가상 주체로 들어 있다.
  const handbuyP = query(
    `select to_char(date,'YYYY-MM-DD') date, investor_type, net_buy_amount::text amt,
            float_ratio_pct::text pct
       from flow_events
      where symbol = $1 and date <= $2::date and investor_type like 'handbuy\\_%'
      order by date`,
    [symbol, date],
  );

  const programDailyP = query(
    `select to_char(date,'YYYY-MM-DD') date, buy_qty, sell_qty, net_qty, net_amt
       from program_trade_daily where symbol = $1 and date <= $2
       order by date desc limit 60`,
    [symbol, date],
  );

  // KIS 분봉 API 는 요청 날짜와 무관하게 "최근 세션" 분봉만 준다.
  // 그래서 일봉 기준일로 조회하면 대개 빈 결과가 나온다.
  // 명시 지정이 없으면 이 종목이 실제로 보유한 최신 분봉 날짜를 쓴다.
  const minuteP = (async () => {
    const minuteDate =
      q.get('minuteDate') ??
      (
        await query<{ d: string | null }>(
          `select to_char(max(ts) at time zone 'Asia/Seoul', 'YYYY-MM-DD') d
             from ohlcv_minute where symbol = $1`,
          [symbol],
        )
      )[0]?.d ??
      date;
    return query(
      `select to_char(m.ts at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS') ts,
              m.o, m.h, m.l, m.c, m.volume,
              p.buy_qty as pgm_buy, p.sell_qty as pgm_sell, p.net_qty as pgm_net, p.net_amt as pgm_net_amt
         from ohlcv_minute m
         left join program_trade_minute p on p.symbol = m.symbol and p.ts = m.ts
        where m.symbol = $1 and m.ts >= $2::date and m.ts < ($2::date + 1)
        order by m.ts`,
      [symbol, minuteDate],
    );
  })();

  const linesP = linesForSymbol(symbol, date);
  const lineSignalsP = query(
    `select signal, score, detail_json as detail from line_signals
      where symbol = $1
        and date = (select max(date) from line_signals where symbol = $1 and date <= $2)`,
    [symbol, date],
  );

  // 일별 수급은 25거래일만 보관하므로, 월별 합계(flow_monthly)로 최근 1년을 보여 준다.
  const monthlyP = query(
    `select to_char(month,'YYYY-MM') m, investor_type, net_buy_amount::text amt, days, buy_days
       from flow_monthly
      where symbol = $1 and month >= (date_trunc('month', current_date) - interval '12 months')::date
        and investor_type in ('individual','foreign','institution_total','pension','private_fund','handbuy_total')
      order by month desc`,
    [symbol],
  );

  const [
    instrument, bars, flow, periods, members, insiderRows, patterns,
    markersFirst, markersAny, programDaily, handbuy, minute, lines, lineSignals, monthly,
  ] = await Promise.all([
    instrumentP.then((r) => r[0]),
    barsP, flowP, periodsP, membersP, insidersP, patternsP,
    markersP, markersAnyP, programDailyP, handbuyP, minuteP, linesP, lineSignalsP, monthlyP,
  ]);
  if (!instrument) throw new Error(`종목을 찾을 수 없습니다: ${symbol}`);
  bars.reverse();
  const insiders = insiderRows.map((r) => ({ ...r, dartUrl: dartViewerUrl(String(r.rcept_no)) }));
  const markerFallback = markersFirst.length === 0 && markersAny.length > 0;
  const flowMarkers = markerFallback ? markersAny : markersFirst;

  return {
    instrument,
    bars,
    flow,
    flowMarkers,
    markerFallback,
    markerMinPct,
    periods,
    members,
    insiders,
    patterns,
    programDaily,
    handbuy,
    monthly,
    minute,
    lines,
    lineSignals,
    signalLabels: SIGNAL_KO,
    stageLabels: STAGE_KO,
    investorLabels: FLOW_LABEL,
  };
}

async function getDrawings(symbol: string | null) {
  if (!symbol) throw new Error('symbol 이 필요합니다.');
  const row = (
    await query<{ payload_json: unknown }>(
      `select payload_json from chart_drawings where user_id = $1 and symbol = $2`,
      [env.defaultUserId, symbol],
    )
  )[0];
  return { symbol, drawings: row?.payload_json ?? [] };
}

/* ───────────────────────── TradingView UDF ───────────────────────── */

/**
 * Charting Library(Advanced Charts) 는 시세를 직접 주지 않는다.
 * 승인 전에도 개발이 막히지 않도록 UDF 엔드포인트를 먼저 만들어 둔다.
 * 라이브러리를 넣으면 datafeed URL 만 /api/udf 로 가리키면 된다.
 */
async function udf(path: string[], q: URLSearchParams) {
  switch (path[0]) {
    case 'config':
      return json({
        supports_search: true,
        supports_group_request: false,
        supports_marks: false,
        supports_timescale_marks: false,
        supports_time: true,
        supported_resolutions: ['1D', '1W', '1M'],
        exchanges: [
          { value: '', name: '전체', desc: '전체' },
          { value: 'KOSPI', name: 'KOSPI', desc: '유가증권' },
          { value: 'KOSDAQ', name: 'KOSDAQ', desc: '코스닥' },
        ],
        symbols_types: [{ name: '주식', value: 'stock' }],
      });

    case 'time':
      return new NextResponse(String(Math.floor(Date.now() / 1000)), {
        headers: { 'Content-Type': 'text/plain' },
      });

    case 'symbols': {
      const raw = q.get('symbol') ?? '';
      const symbol = raw.includes(':') ? raw.split(':')[1] : raw;
      const row = (
        await query(`select symbol, name, market from instruments where symbol = $1`, [symbol])
      )[0];
      if (!row) return json({ s: 'error', errmsg: 'unknown_symbol' });
      return json({
        name: row.symbol,
        ticker: row.symbol,
        description: `${row.name} (${row.symbol})`,
        type: 'stock',
        session: '0900-1530',
        timezone: 'Asia/Seoul',
        exchange: row.market,
        listed_exchange: row.market,
        minmov: 1,
        pricescale: 1,
        has_intraday: false,
        has_daily: true,
        has_weekly_and_monthly: true,
        supported_resolutions: ['1D', '1W', '1M'],
        volume_precision: 0,
        data_status: 'endofday',
      });
    }

    case 'search': {
      const term = (q.get('query') ?? '').trim();
      const rows = await query(
        `select symbol, name, market from instruments
          where symbol like $1 or name ilike $2
          order by symbol limit 30`,
        [`${term}%`, `%${term}%`],
      );
      return json(
        rows.map((r) => ({
          symbol: r.symbol,
          full_name: r.symbol,
          description: `${r.name} (${r.symbol})`,
          exchange: r.market,
          ticker: r.symbol,
          type: 'stock',
        })),
      );
    }

    case 'history': {
      const raw = q.get('symbol') ?? '';
      const symbol = raw.includes(':') ? raw.split(':')[1] : raw;
      const from = Number(q.get('from') ?? 0);
      const to = Number(q.get('to') ?? Math.floor(Date.now() / 1000));
      const rows = await query<{ t: string; o: string; h: string; l: string; c: string; v: string }>(
        `select extract(epoch from date)::bigint::text t, o, h, l, c, volume v
           from ohlcv_daily
          where symbol = $1
            and date >= to_timestamp($2)::date
            and date <= to_timestamp($3)::date
            and c is not null
          order by date`,
        [symbol, from, to],
      );
      if (rows.length === 0) {
        const next = (
          await query<{ d: string | null }>(
            `select extract(epoch from max(date))::bigint::text d from ohlcv_daily where symbol = $1`,
            [symbol],
          )
        )[0];
        return json({ s: 'no_data', nextTime: next?.d ? Number(next.d) : undefined });
      }
      return json({
        s: 'ok',
        t: rows.map((r) => Number(r.t)),
        o: rows.map((r) => Number(r.o)),
        h: rows.map((r) => Number(r.h)),
        l: rows.map((r) => Number(r.l)),
        c: rows.map((r) => Number(r.c)),
        v: rows.map((r) => Number(r.v)),
      });
    }

    default:
      return bad(`알 수 없는 UDF 경로: ${path.join('/')}`, 404);
  }
}
