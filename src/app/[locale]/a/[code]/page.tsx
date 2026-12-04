import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { CancelForm } from "@/components/CancelForm";
import { Header } from "@/components/Header";
import { syncCheckout } from "@/lib/checkout";
import { config } from "@/lib/config";
import { dayLong, money, time } from "@/lib/format";
import { t, type Locale } from "@/lib/i18n";
import { freeCancellation } from "@/lib/policy";
import { getAppointmentByCode, loc } from "@/lib/treatments";

export const dynamic = "force-dynamic";

export default async function AppointmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: Locale; code: string }>;
  searchParams: Promise<{ cancelled?: string }>;
}) {
  const { locale, code } = await params;
  const { cancelled } = await searchParams;
  const d = t(locale);
  let a = await getAppointmentByCode(code);
  if (!a) notFound();
  if (a.status === "pending" && a.checkoutRef) {
    await syncCheckout(a.checkoutRef).catch(console.error);
    a = (await getAppointmentByCode(code))!;
  }

  const inTime = freeCancellation(a.startsAt, config.treatmentCancelHours);
  const upcoming = a.startsAt.getTime() > Date.now();
  const paidOnline = a.paymentMode === "online";
  const paymentText = paidOnline
    ? `${d.treat.paidOnline} · ${money(a.amountCents, locale)}`
    : a.paidAt
      ? `${d.treat.paidAtStudio} · ${money(a.amountCents, locale)}`
      : d.treat.payAtStudio(money(a.amountCents, locale));
  const cancelNote = inTime
    ? `${d.treat.policy(config.treatmentCancelHours)}${paidOnline ? ` ${d.treat.cancelFreePaid}` : ""}`
    : paidOnline
      ? d.treat.cancelLatePaid(config.treatmentCancelHours)
      : d.treat.cancelLateOnsite(config.treatmentCancelHours);
  // Paid after the hold ran out and the time had gone meanwhile: cancelled and refunded automatically.
  const conflict = a.status === "cancelled" && a.refunded && a.paymentRef && !cancelled && paidOnline && a.paidAt === null;

  return (
    <>
      <Header locale={locale} path={`/a/${a.code}`} section="treatments" />
      <main className="wrap stack">
        {a.status === "pending" && <AutoRefresh />}
        {cancelled && (
          <div className="alert alert-ok" role="status">
            {cancelled === "money" ? d.treat.cancelledMoney : d.treat.cancelledNone}
          </div>
        )}

        <div className="panel ticket">
          {a.status === "confirmed" && (
            <>
              <div className="check-big" aria-hidden="true">✓</div>
              <h1>{d.treat.booked}</h1>
            </>
          )}
          {a.status === "pending" && (
            <>
              <h1>{d.bookingPending}</h1>
              <p className="muted">{d.bookingPendingHint}</p>
            </>
          )}
          {a.status === "cancelled" && <h1>{conflict ? d.treat.conflictRefunded : d.treat.cancelled}</h1>}
          {a.status === "expired" && <h1>{d.bookingExpired}</h1>}

          {a.status === "confirmed" && (
            <>
              <div className="code mono">{a.code}</div>
              <p className="small muted">{d.reference}</p>
            </>
          )}

          <dl className="ticket-details">
            <dt>{loc(a.treatmentName, locale)}</dt>
            <dd>{dayLong(a.startsAt, locale)}, {time(a.startsAt, locale)}</dd>
            <dt>{d.with}</dt>
            <dd>{a.practitionerName} · {d.minutes(a.durationMin)}</dd>
            <dt>{d.yourName}</dt>
            <dd>{a.customerName}</dd>
            <dt>{d.treat.payment}</dt>
            <dd>{paymentText}</dd>
          </dl>
        </div>

        {a.status === "confirmed" && upcoming && (
          <div className="stack">
            <div className="row" style={{ justifyContent: "center" }}>
              <a className="btn btn-outline" href={`/api/ics/${a.code}`}>{d.addToCalendar}</a>
            </div>
            <div className="panel stack">
              <p className="small muted" style={{ margin: 0 }}>{cancelNote}</p>
              <CancelForm appointment locale={locale} code={a.code} label={d.treat.cancel} confirm={`${d.treat.cancelConfirm} ${cancelNote}`} />
            </div>
          </div>
        )}
        <Link className="btn btn-outline" href={`/${locale}/treatments`}>{d.treat.bookAnother}</Link>
      </main>
    </>
  );
}
