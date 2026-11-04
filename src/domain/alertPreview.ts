/**
 * 알림 설정 화면(/alerts)용: 지금 돌고 있는 알림 조건과, 그 조건으로 오늘 걸린 신호 종목 미리보기.
 *
 * 실제 알림은 맥미니 예약 `sd-after-close` 가 `sd-notice`(orchestration-system/macmini/bin/sd-notice)로 만든다.
 * 조건은 `orchestration-system/macmini/schedules/sd-rules.json` 이 원천이고 이 사이트의 `src/data/alert-rules.json` 은
 * 같은 내용의 사본이다(sd-notice 는 같은 id 가 사이트에 있으면 `rule` 만 사이트 것을 쓰고, `hand`·별 기준은 sd-rules.json 것을 쓴다).
 * 조건을 바꾸면 두 파일을 같이 고친다.
 *
 * 판정 순서는 sd-notice 와 같다:
 *   손매수 조건 = 패턴 후보 중 최근 N일 손매수 하루 최대 % 가 기준 이상이고, 직전 창에는 없던 종목
 *   순매수 조건 = 오늘 결과 − 직전 거래일 결과
 *   → 같은 종목은 앞선 조건에만 → 당일 상승 마감 → 종가 ≥ 20일 이동평균.
 * 이 화면은 "어떤 종목이 걸리는지"만 보여 주고, 텔레그램 공지 글 모양은 만들지 않는다.
 */
import { query } from '../lib/core';
import rulesJson from '../data/alert-rules.json';
import { FLOW_LABEL } from './handbuy';
import { STAGE_KO, type Stage } from './patterns';
import { runRule, type Rule, type RuleRow } from './rules';

export interface HandCond {
  type: 'handbuy_foreign' | 'handbuy_institution';
  value: number;
  windowDays: number;
  stars: [number, number, number];
}

export interface AlertRuleDef {
  id: string;
  name: string;
  section?: string;
  hand?: HandCond;
  rule: Omit<Rule, 'date'>;
}

export const ALERT_RULES = rulesJson as unknown as AlertRuleDef[];

const SECTION_KO: Record<string, string> = { foreign: '외국인 손매수', inst: '기관 손매수', private: '사모 순매수' };
const MARKET_KO: Record<string, string> = { ALL: '전체 시장', KOSPI: 'KOSPI', KOSDAQ: 'KOSDAQ' };
const SORT_KO: Record<string, string> = { flow: '수급 강도순', score: '패턴 점수순', traded_value: '거래대금순' };

function money(v: number): string {
  return v >= 1e8 ? `${v / 1e8}억` : `${v.toLocaleString('ko-KR')}원`;
}

const amountText = (metric: string, v: number): string =>
  metric === 'float_pct' ? `유통주식수 대비 ${v}%` : metric === 'z_score' ? `${v}σ` : metric === 'amount' ? money(v)
  : metric === 'turnover_x' ? `거래대금 회전 ${v}배` : metric === 'streak' ? `${v}일 연속` : `${metric} ${v}`;

/** 조건 한 건을 사람이 읽는 줄들로 풀어 쓴다. */
export function describeRule(def: AlertRuleDef): string[] {
  const r = def.rule;
  const lines: string[] = [];
  if (def.hand) {
    const h = def.hand;
    lines.push(
      `수급 · ${FLOW_LABEL[h.type] ?? h.type} 유통주식수 대비 ${h.value}% 이상 · 최근 ${h.windowDays}거래일 중 하루라도 (프로그램매매를 뺀 직접 주문)`,
    );
    lines.push(`별 기준 · 유통 대비 ${h.stars[0]}% · ${h.stars[1]}% · ${h.stars[2]}% 이상이면 별 1 · 2 · 3개`);
  }
  const logic = r.flowLogic === 'OR' ? ' 또는 ' : ' 그리고 ';
  const flows = r.flow.map((f) => {
    const who = FLOW_LABEL[f.investorType] ?? f.investorType;
    const side = f.side === 'buy' ? '순매수' : '순매도';
    const how = f.agg === 'daily_max' ? '하루라도' : '기간 합계가';
    return `${who} ${side} ${amountText(f.metric, f.value)} ${f.op === '>=' ? '이상' : '이하'} · 최근 ${f.windowDays}거래일 중 ${how}`;
  });
  if (flows.length) lines.push(`수급 · ${flows.join(logic)}`);
  if (r.pattern) {
    const p = r.pattern;
    const parts = [
      p.directions?.length ? (p.directions.includes('bullish') && p.directions.length === 1 ? '상승형 패턴' : '패턴') : '패턴',
      p.stages?.length ? p.stages.map((s) => STAGE_KO[s as Stage] ?? s).join('·') : null,
      p.minScore ? `점수 ${p.minScore} 이상` : null,
      p.maxDistancePct ? `돌파선 거리 ${p.maxDistancePct}% 이내` : null,
    ].filter(Boolean);
    lines.push(`패턴 · ${parts.join(' · ')}`);
  }
  lines.push(`공통 · ${MARKET_KO[r.market] ?? r.market} · 거래대금 ${money(r.minTradedValue)} 이상 · ${SORT_KO[r.sortBy] ?? r.sortBy}`);
  return lines;
}

/** 알림 작업이 조건과 별개로 마지막에 거르는 기준(sd-after-close 3절). */
export const ALERT_FILTER_LINES = [
  '신규 · 직전 거래일에는 조건에 없다가 오늘 새로 걸린 종목만',
  '상승 마감 · 당일 등락률이 0보다 큰 종목만',
  '추세 · 종가가 20일 이동평균 이상인 종목만',
  '같은 종목은 위에서부터 먼저 걸린 조건에만 표시',
];

export interface PreviewSignal {
  symbol: string;
  name: string;
  /** 손매수 조건이면 유통 대비 하루 최대 %, 아니면 null */
  flowPct: number | null;
  on: string | null;
  stars: number;
}

export interface PreviewRule {
  id: string;
  section: string;
  name: string;
  lines: string[];
  signals: PreviewSignal[];
}

export interface AlertPreview {
  date: string;
  prev: string | null;
  rules: PreviewRule[];
}

/** 당일 상승 마감 + 종가 ≥ 20일 이동평균을 만족하는 종목. */
async function aboveMa20(symbols: string[], date: string): Promise<Set<string>> {
  const ok = new Set<string>();
  if (symbols.length === 0) return ok;
  const ma = await query<{ symbol: string; last: string; n: string; c: string; ma: string }>(
    `with r as (
       select symbol, date, c::float8 c, row_number() over (partition by symbol order by date desc) rn
         from ohlcv_daily where symbol = any($1::text[]) and date <= $2::date and date > ($2::date - 60)
     )
     select symbol,
            to_char(max(date) filter (where rn = 1),'YYYY-MM-DD') last,
            (count(*) filter (where rn <= 20))::text n,
            (max(c) filter (where rn = 1))::text c,
            (avg(c) filter (where rn <= 20))::text ma
       from r group by symbol`,
    [symbols, date],
  );
  for (const m of ma) if (m.last === date && Number(m.n) >= 20 && Number(m.c) >= Number(m.ma)) ok.add(m.symbol);
  return ok;
}

export async function alertPreview(date: string): Promise<AlertPreview> {
  // 기준일 포함 최근 거래일 4개(최근 순)
  const dayRows = await query<{ d: string }>(
    `select to_char(date,'YYYY-MM-DD') d from ohlcv_daily where symbol = '005930' and date <= $1::date order by date desc limit 4`,
    [date],
  );
  const days = dayRows.map((x) => x.d);
  const prev = days[1] ?? null;

  const rowsOf = async (rule: Omit<Rule, 'date'>, d: string): Promise<RuleRow[]> => (await runRule({ ...rule, date: d })).rows;
  const seen = new Set<string>();
  const rules: PreviewRule[] = [];

  for (const def of ALERT_RULES) {
    const base = { id: def.id, section: SECTION_KO[def.section ?? ''] ?? def.id, name: def.name, lines: describeRule(def) };
    let signals: PreviewSignal[] = [];

    if (def.hand && days.length >= 2) {
      const h = def.hand;
      const [today, before] = await Promise.all([rowsOf(def.rule, days[0]), rowsOf(def.rule, days[1])]);
      const hadPattern = new Set(before.map((x) => x.symbol));
      const cands = today.filter((x) => (x.changePct ?? 0) > 0);
      const hb = cands.length
        ? await query<{ symbol: string; d: string; pct: string }>(
            `select symbol, to_char(date,'YYYY-MM-DD') d, float_ratio_pct::text pct
               from flow_events
              where symbol = any($1::text[]) and investor_type = $2 and date = any($3::date[]) and float_ratio_pct is not null`,
            [cands.map((x) => x.symbol), h.type, days],
          )
        : [];
      const maxIn = (sym: string, win: string[]): { v: number; on: string } | null => {
        let best: { v: number; on: string } | null = null;
        for (const r of hb) if (r.symbol === sym && win.includes(r.d) && (!best || Number(r.pct) > best.v)) best = { v: Number(r.pct), on: r.d };
        return best;
      };
      const w = h.windowDays;
      const hit = cands.flatMap((x) => {
        const cur = maxIn(x.symbol, days.slice(0, w));
        if (!cur || cur.v < h.value) return [];
        const pv = maxIn(x.symbol, days.slice(1, w + 1));
        if (hadPattern.has(x.symbol) && pv && pv.v >= h.value) return [];
        return [{ x, cur }];
      });
      const ok = await aboveMa20(hit.map((k) => k.x.symbol), date);
      signals = hit
        .filter((k) => ok.has(k.x.symbol) && !seen.has(k.x.symbol))
        .map((k) => ({
          symbol: k.x.symbol,
          name: k.x.name,
          flowPct: Math.round(k.cur.v * 100) / 100,
          on: k.cur.on,
          stars: h.stars.filter((t) => k.cur.v >= t).length,
        }))
        .sort((a, b) => b.stars - a.stars || (b.flowPct ?? 0) - (a.flowPct ?? 0));
    } else if (!def.hand && prev) {
      const [today, before] = await Promise.all([rowsOf(def.rule, date), rowsOf(def.rule, prev)]);
      const had = new Set(before.map((x) => x.symbol));
      const fresh = today.filter((x) => !had.has(x.symbol) && (x.changePct ?? 0) > 0);
      const ok = await aboveMa20(fresh.map((x) => x.symbol), date);
      signals = fresh
        .filter((x) => ok.has(x.symbol) && !seen.has(x.symbol))
        .map((x) => ({ symbol: x.symbol, name: x.name, flowPct: null, on: null, stars: 0 }));
    }

    signals.forEach((s) => seen.add(s.symbol));
    rules.push({ ...base, signals });
  }
  return { date, prev, rules };
}
