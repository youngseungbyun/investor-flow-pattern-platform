'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { StarMark } from '@/components/StarBadges';

interface RulesPayload {
  rules: Array<{ id: string; name: string; lines: string[] }>;
  filters: string[];
}
interface PreviewPayload {
  date: string;
  prev: string | null;
  rules: Array<{
    id: string;
    section: string;
    name: string;
    lines: string[];
    signals: Array<{ symbol: string; name: string; flowPct: number | null; on: string | null; stars: number }>;
  }>;
}

async function load<T>(path: string): Promise<T> {
  const res = await fetch(path);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || typeof body.error === 'string') throw new Error(body?.error ?? `응답 ${res.status}`);
  return body as T;
}

export default function AlertsPage() {
  const [rules, setRules] = useState<RulesPayload | null>(null);
  const [date, setDate] = useState('');
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [homeHref, setHomeHref] = useState('/');

  useEffect(() => {
    try { setHomeHref(sessionStorage.getItem('sd-home') || '/'); } catch { /* 기본 주소 */ }
    load<RulesPayload>('/api/alert-rules').then(setRules).catch((e: unknown) => setErr(e instanceof Error ? e.message : '불러오지 못했어요'));
    load<{ counts: Record<string, string | null> }>('/api/status')
      .then((st) => setDate(String(st.counts.last_complete_day || st.counts.last_trading_day || '')))
      .catch(() => { /* 날짜는 직접 고를 수 있다 */ });
  }, []);

  useEffect(() => {
    if (!date) return;
    let alive = true;
    setLoading(true);
    setErr(null);
    load<PreviewPayload>(`/api/alert-preview?date=${date}`)
      .then((p) => { if (alive) setPreview(p); })
      .catch((e: unknown) => { if (alive) { setPreview(null); setErr(e instanceof Error ? e.message : '미리보기를 만들지 못했어요'); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [date]);

  return (
    <main className="min-h-screen bg-bg text-fg">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1100px] flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5">
          <Link href={homeHref} className="btn btn-quiet !px-2 !py-1 !text-[12.5px]">← 스크리너</Link>
          <h1 className="text-[15px] font-semibold tracking-[-0.012em]">알림 설정</h1>
          <span className="text-[12.5px] text-faint">장 마감 텔레그램 알림이 어떤 조건으로 만들어지는지 보여줘요</span>
        </div>
      </header>

      <div className="mx-auto max-w-[1100px] space-y-4 px-5 py-5">
        {err && <p className="rounded-xl bg-[var(--gold-soft)] px-4 py-3 text-[13px] text-warn">{err}</p>}

        <section className="panel">
          <div className="panel-head"><div>
            <h2 className="panel-title">지금 돌고 있는 알림 조건</h2>
            <p className="panel-desc">평일 장 마감 직후(16:35) 아래 조건마다 새로 걸린 종목을 찾아 한 통으로 보내요. 위에 있는 조건이 먼저예요. 조건을 바꾸려면 아직은 AI에게 요청해야 해요.</p>
          </div></div>
          <div className="panel-body space-y-3">
            {rules?.rules.map((r) => (
              <div key={r.id} className="rounded-xl bg-surface-2 p-4">
                <div className="text-[14px] font-semibold">{r.name}</div>
                <ul className="mt-2 space-y-1 text-[12.5px] text-mute">
                  {r.lines.map((l) => <li key={l}>{l}</li>)}
                </ul>
              </div>
            ))}
            {rules && (
              <div className="rounded-xl bg-surface-2 p-4">
                <div className="text-[14px] font-semibold">모든 조건에 공통으로 거르는 기준</div>
                <ul className="mt-2 space-y-1 text-[12.5px] text-mute">
                  {rules.filters.map((l) => <li key={l}>{l}</li>)}
                </ul>
              </div>
            )}
            {!rules && !err && <div className="skel h-24" />}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head flex-wrap gap-y-2">
            <div>
              <h2 className="panel-title">오늘 걸린 신호 종목 미리보기</h2>
              <p className="panel-desc">선택한 날짜 기준으로 같은 순서로 걸러 낸 종목이에요. 텔레그램 공지 글 모양은 여기서 만들지 않아요. 실제 발송은 그날 수집이 끝난 뒤 한 번만 가요.</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="input" aria-label="기준일" />
            </div>
          </div>
          <div className="panel-body space-y-3">
            {loading && <div className="skel h-40" />}
            {!loading && preview && (
              <>
                {preview.rules.map((r) => (
                  <div key={r.id} className="rounded-xl bg-surface-2 p-4">
                    <div className="text-[13.5px] font-semibold">{r.section} <span className="font-normal text-faint">· {r.signals.length}종목</span></div>
                    {r.signals.length === 0 ? (
                      <p className="mt-2 text-[12.5px] text-faint">새로 걸린 종목이 없어요</p>
                    ) : (
                      <ul className="mt-2 space-y-1.5">
                        {r.signals.map((x) => (
                          <li key={x.symbol} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px]">
                            <Link href={`/stock/${x.symbol}`} className="font-semibold hover:underline">{x.name}</Link>
                            <span className="num text-[12px] text-faint">{x.symbol}</span>
                            {x.flowPct !== null && (
                              <span className="text-[12.5px] text-mute">
                                손매수 유통 대비 <b className="num text-fg">{x.flowPct}%</b>
                                {x.on && <span className="num ml-1 text-faint">{x.on.slice(5)}</span>}
                              </span>
                            )}
                            {x.stars > 0 && (
                              <span className="flex items-center gap-px text-gold" aria-label={`별 ${x.stars}개`}>
                                {Array.from({ length: x.stars }, (_, i) => <StarMark key={i} />)}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
                {preview.prev && <p className="text-[12px] text-faint">신규 판단 기준일 {preview.prev}</p>}
              </>
            )}
          </div>
        </section>

        <p className="text-[11.5px] leading-relaxed text-faint">
          수집한 데이터의 사실과 순위만 보여줘요. 종목 추천이 아니며, 투자 판단과 책임은 이용자 본인에게 있어요.
        </p>
      </div>
    </main>
  );
}
