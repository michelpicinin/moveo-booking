import Link from "next/link";
import { notFound } from "next/navigation";
import { Header } from "@/components/Header";
import { TreatmentForm } from "@/components/TreatmentForm";
import { config } from "@/lib/config";
import { dayChip, dayKey, dayLong, money, time } from "@/lib/format";
import { t, type Locale } from "@/lib/i18n";
import { nextDays } from "@/lib/slots";
import { availability, getTreatment, loc, practitionersFor } from "@/lib/treatments";

export const dynamic = "force-dynamic";

/**
 * One page, three steps, no client-side state: therapist (?p=), day (?d=) and time (?t=) live in the
 * URL, so the back button works and the page renders the same on every phone.
 */
export default async function TreatmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: Locale; slug: string }>;
  searchParams: Promise<{ p?: string; d?: string; t?: string }>;
}) {
  const { locale, slug } = await params;
  const q = await searchParams;
  const d = t(locale);
  const treatment = await getTreatment(slug);
  if (!treatment) notFound();
  const team = await practitionersFor(treatment.id);
  const chosen = team.find((p) => p.id === q.p) ?? null;
  const ids = chosen ? [chosen.id] : team.map((p) => p.id);

  const days = nextDays(config.treatmentHorizonDays, dayKey);
  const avail = await availability({ treatment, practitionerIds: ids, days });
  const openDays = days.filter((k) => avail.get(k)!.length);
  const day = q.d && days.includes(q.d) ? q.d : (openDays[0] ?? days[0]);
  const slots = avail.get(day) ?? [];
  const picked = q.t ? slots.find((s) => String(s.startsAt.getTime()) === q.t) : undefined;
  const pickedTherapist = picked && (chosen ?? team.find((p) => p.id === picked.practitionerIds[0]));

  const href = (o: { p?: string | null; d?: string; t?: string }) => {
    const qs = new URLSearchParams();
    const p = o.p === undefined ? chosen?.id : o.p;
    if (p) qs.set("p", p);
    if (o.d) qs.set("d", o.d);
    if (o.t) qs.set("t", o.t);
    const s = qs.toString();
    return `/${locale}/treatments/${treatment.slug}${s ? `?${s}` : ""}`;
  };

  return (
    <>
      <Header locale={locale} path={`/treatments/${treatment.slug}`} section="treatments" />
      <main className="wrap stack">
        <Link href={`/${locale}/treatments`} className="small muted">← {d.treat.back}</Link>
        <div>
          <p className="eyebrow">{treatment.category === "massage" ? d.treat.massage : d.treat.facial}</p>
          <h1>{loc(treatment.name, locale)}</h1>
          <p className="muted">
            {d.minutes(treatment.durationMin)} · {money(treatment.priceCents, locale)}
          </p>
          {loc(treatment.description, locale) && <p>{loc(treatment.description, locale)}</p>}
        </div>

        {team.length > 1 && (
          <section>
            <h2 className="eyebrow">{d.treat.therapist}</h2>
            <div className="chips" role="list">
              <Link role="listitem" className="chip" aria-current={!chosen || undefined} href={href({ p: null, d: day })}>
                {d.treat.anyTherapist}
              </Link>
              {team.map((p) => (
                <Link role="listitem" key={p.id} className="chip" aria-current={chosen?.id === p.id || undefined} href={href({ p: p.id, d: day })}>
                  {p.name}
                </Link>
              ))}
            </div>
          </section>
        )}

        {openDays.length === 0 ? (
          <div className="alert alert-warn">{d.treat.noSlots(config.treatmentHorizonDays)}</div>
        ) : (
          <>
            <section>
              <h2 className="eyebrow">{d.treat.day}</h2>
              <div className="day-strip">
                {days.map((k) => {
                  const c = dayChip(k, locale);
                  const has = avail.get(k)!.length > 0;
                  return has ? (
                    <Link key={k} href={href({ d: k })} className="day-chip" aria-current={k === day || undefined}>
                      <small>{c.weekday}</small>
                      {c.day}
                    </Link>
                  ) : (
                    <span key={k} className="day-chip is-off" aria-disabled="true">
                      <small>{c.weekday}</small>
                      {c.day}
                    </span>
                  );
                })}
              </div>
            </section>

            <section id="times">
              <h2 className="eyebrow">{d.treat.time} · <span style={{ textTransform: "none", letterSpacing: 0 }}>{dayLong(new Date(`${day}T12:00:00Z`), locale)}</span></h2>
              {slots.length === 0 ? (
                <p className="muted">{d.treat.noSlotsDay}</p>
              ) : (
                <div className="slots">
                  {slots.map((s) => {
                    const key = String(s.startsAt.getTime());
                    return (
                      <Link key={key} className="slot" aria-current={picked && q.t === key ? true : undefined} href={`${href({ d: day, t: key })}#details`} scroll={false}>
                        {time(s.startsAt, locale)}
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}

        {picked && (
          <section id="details" className="panel stack">
            <div>
              <p className="eyebrow">{d.treat.selected}</p>
              <p style={{ margin: 0, fontWeight: 500 }}>
                {loc(treatment.name, locale)} · {dayLong(picked.startsAt, locale)}, {time(picked.startsAt, locale)}
              </p>
              <p className="small muted" style={{ margin: 0 }}>
                {chosen ? `${d.with} ${chosen.name} · ` : pickedTherapist ? `${d.with} ${pickedTherapist.name} · ` : ""}
                {d.minutes(treatment.durationMin)} · {money(treatment.priceCents, locale)}{" "}
                <Link href={href({ d: day })} className="small">{d.treat.change}</Link>
              </p>
            </div>
            <TreatmentForm
              locale={locale}
              treatmentId={treatment.id}
              practitionerId={chosen?.id ?? (picked.practitionerIds.length === 1 ? picked.practitionerIds[0] : "")}
              startsAt={picked.startsAt.toISOString()}
              price={money(treatment.priceCents, locale)}
              payOnsite={config.treatmentPayOnsite}
            />
          </section>
        )}
        <p className="small muted">{d.treat.policy(config.treatmentCancelHours)}</p>
      </main>
    </>
  );
}
