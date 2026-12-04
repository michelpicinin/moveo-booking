import { ConfirmButton } from "@/components/ConfirmButton";
import { StaffHeader } from "@/components/StaffHeader";
import { TimeOffForm } from "@/components/TimeOffForm";
import {
  appointmentArrivedAction,
  appointmentPaidAction,
  removeTimeOffAction,
  staffCancelAppointmentAction,
} from "@/app/staff/actions";
import { dateShort, dayKey, dayLong, money, time, zonedToUtc } from "@/lib/format";
import { requireStaff } from "@/lib/staff-auth";
import { listAppointments, listTreatments, loc, practitionerSetup, type AppointmentView } from "@/lib/treatments";

export const dynamic = "force-dynamic";

const WEEKDAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function PaymentBadge({ a }: { a: AppointmentView }) {
  if (a.paymentMode === "online") return <span className="badge badge-ok">Paid online · {money(a.amountCents, "en")}</span>;
  if (a.paidAt) return <span className="badge badge-ok">Paid here ({a.onsitePayment}) · {money(a.amountCents, "en")}</span>;
  return <span className="badge badge-warn">To pay here · {money(a.amountCents, "en")}</span>;
}

export default async function StaffTreatments() {
  await requireStaff("/staff/treatments");
  const startOfToday = zonedToUtc(dayKey(new Date()), "00:00");
  const [appts, team, treatments] = await Promise.all([
    listAppointments({ from: startOfToday, to: new Date(startOfToday.getTime() + 15 * 86400_000) }),
    practitionerSetup(),
    listTreatments(),
  ]);
  const days = new Map<string, AppointmentView[]>();
  for (const a of appts) days.set(dayKey(a.startsAt), [...(days.get(dayKey(a.startsAt)) ?? []), a]);
  const today = dayKey(new Date());

  return (
    <>
      <StaffHeader current="treatments" />
      <main className="wrap">
        <h1>Treatments</h1>
        <p className="muted small">Massage and facial appointments for the next two weeks. Mark clients as arrived, and record pay-at-the-studio payments.</p>
        {appts.length === 0 && <p className="muted">No appointments yet.</p>}

        {[...days.entries()].map(([key, list]) => (
          <div className="day" key={key}>
            <div className="day-head"><h2>{key === today ? "Today" : dayLong(list[0].startsAt, "en")}</h2></div>
            <ul className="roster">
              {list.map((a) => (
                <li key={a.id} className="appt-row">
                  <div className="who">
                    <strong>{time(a.startsAt, "en")}–{time(a.endsAt, "en")} · {a.customerName}</strong>
                    <span>
                      {loc(a.treatmentName, "en")} · {a.practitionerName} · {a.code}
                      {a.phone ? ` · ${a.phone}` : ""}{a.customerEmail ? ` · ${a.customerEmail}` : ""}
                    </span>
                    {a.notes && <span style={{ display: "block" }}>Note: {a.notes}</span>}
                    <div className="row" style={{ marginTop: 6, gap: 6 }}>
                      <PaymentBadge a={a} />
                      {a.arrivedAt && <span className="badge badge-ok">Arrived</span>}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <form action={appointmentArrivedAction}>
                      <input type="hidden" name="id" value={a.id} />
                      <input type="hidden" name="arrived" value={a.arrivedAt ? "0" : "1"} />
                      <button className={`checkin-btn${a.arrivedAt ? " on" : ""}`}>{a.arrivedAt ? "✓ Arrived" : "Arrived"}</button>
                    </form>
                    {a.paymentMode === "onsite" && !a.paidAt && (
                      <>
                        <form action={appointmentPaidAction}>
                          <input type="hidden" name="id" value={a.id} />
                          <input type="hidden" name="method" value="card" />
                          <button className="btn btn-outline btn-sm">Paid by card</button>
                        </form>
                        <form action={appointmentPaidAction}>
                          <input type="hidden" name="id" value={a.id} />
                          <input type="hidden" name="method" value="cash" />
                          <button className="btn btn-outline btn-sm">Paid cash</button>
                        </form>
                      </>
                    )}
                    {a.paymentMode === "onsite" && a.paidAt && (
                      <form action={appointmentPaidAction}>
                        <input type="hidden" name="id" value={a.id} />
                        <input type="hidden" name="method" value="" />
                        <button className="linkbtn small">Undo payment</button>
                      </form>
                    )}
                    <form action={staffCancelAppointmentAction}>
                      <input type="hidden" name="code" value={a.code} />
                      <input type="hidden" name="refund" value="1" />
                      <ConfirmButton
                        className="linkbtn small"
                        message={a.paymentMode === "online" ? `Cancel ${a.customerName}'s appointment and refund ${money(a.amountCents, "en")}?` : `Cancel ${a.customerName}'s appointment?`}
                      >
                        Cancel{a.paymentMode === "online" ? " + refund" : ""}
                      </ConfirmButton>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}

        <section className="mt" style={{ marginTop: 48 }}>
          <h2>Block time</h2>
          <p className="muted small">Holidays, breaks or patients booked another way. Clients can&apos;t book a therapist during blocked time.</p>
          {team.length > 0 ? <div className="panel"><TimeOffForm practitioners={team.filter((p) => p.active)} /></div> : <p className="muted">No therapists set up yet.</p>}
          {team.some((p) => p.timeOff.length) && (
            <table className="list mt">
              <thead><tr><th>Therapist</th><th>From</th><th>To</th><th>Reason</th><th /></tr></thead>
              <tbody>
                {team.flatMap((p) =>
                  p.timeOff.map((o) => (
                    <tr key={o.id}>
                      <td>{p.name}</td>
                      <td>{dateShort(o.startsAt, "en")} {time(o.startsAt, "en")}</td>
                      <td>{dateShort(o.endsAt, "en")} {time(o.endsAt, "en")}</td>
                      <td>{o.note}</td>
                      <td>
                        <form action={removeTimeOffAction}>
                          <input type="hidden" name="id" value={o.id} />
                          <button className="linkbtn small">Remove</button>
                        </form>
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          )}
        </section>

        <section style={{ marginTop: 48 }}>
          <h2>Menu &amp; therapists</h2>
          <p className="muted small">Set up in the database for now (see README, “Treatments”).</p>
          <table className="list">
            <thead><tr><th>Treatment</th><th>Length</th><th>Price</th><th>Therapists</th></tr></thead>
            <tbody>
              {treatments.map((x) => (
                <tr key={x.id}>
                  <td>{loc(x.name, "en")}</td>
                  <td>{x.durationMin} min (+{x.bufferMin})</td>
                  <td>{money(x.priceCents, "en")}</td>
                  <td>{team.filter((p) => p.treatmentIds.includes(x.id)).map((p) => p.name).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="list mt">
            <thead><tr><th>Therapist</th><th>Working hours</th></tr></thead>
            <tbody>
              {team.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}{!p.active && " (inactive)"}</td>
                  <td>{p.hours.map((h) => `${WEEKDAYS[h.weekday]} ${h.startTime}–${h.endTime}`).join(" · ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </main>
    </>
  );
}
