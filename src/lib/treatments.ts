// Massages & facial treatments: one client, one therapist, one time slot.
import type postgres from "postgres";
import { sql } from "./db";
import { config } from "./config";
import { appointmentCode } from "./codes";
import { dayKey } from "./format";
import type { Locale } from "./i18n";
import { freeCancellation } from "./policy";
import { freeStarts, workingWindows, type Interval, type WeeklyHours } from "./slots";

type Tx = postgres.TransactionSql;

export class TreatmentError extends Error {
  constructor(
    public code:
      | "treatment_not_found"
      | "slot_taken"
      | "onsite_disabled"
      | "appointment_not_found"
      | "already_cancelled",
  ) {
    super(code);
  }
}

export type Localized = Partial<Record<Locale, string>>;
export const loc = (v: Localized | null | undefined, locale: Locale) => v?.[locale] || v?.en || "";

export type Treatment = {
  id: string;
  slug: string;
  category: "massage" | "facial";
  name: Localized;
  description: Localized;
  durationMin: number;
  bufferMin: number;
  priceCents: number;
};

export type Practitioner = { id: string; name: string; bio: Localized };

const TREATMENT_COLUMNS = () => sql`
  t.id, t.slug, t.category, t.name, t.description, t.duration_min as "durationMin",
  t.buffer_min as "bufferMin", t.price_cents as "priceCents"`;

export async function listTreatments(): Promise<Treatment[]> {
  return sql<Treatment[]>`
    select ${TREATMENT_COLUMNS()} from treatments t
    where t.active and exists (
      select 1 from practitioner_treatments pt join practitioners p on p.id = pt.practitioner_id
      where pt.treatment_id = t.id and p.active)
    order by t.category, t.sort, t.price_cents`;
}

export async function getTreatment(slugOrId: string): Promise<Treatment | null> {
  const [row] = await sql<Treatment[]>`
    select ${TREATMENT_COLUMNS()} from treatments t
    where t.active and (t.slug = ${slugOrId} or t.id::text = ${slugOrId})`;
  return row ?? null;
}

export async function practitionersFor(treatmentId: string): Promise<Practitioner[]> {
  return sql<Practitioner[]>`
    select p.id, p.name, p.bio from practitioners p
    join practitioner_treatments pt on pt.practitioner_id = p.id
    where pt.treatment_id = ${treatmentId} and p.active
    order by p.sort, p.name`;
}

type Schedule = { hours: WeeklyHours[]; busy: Interval[] };

/** Working hours and busy times (appointments + time off) of the given therapists in a date range. */
async function schedules(s: typeof sql | Tx, practitionerIds: string[], from: Date, to: Date) {
  const map = new Map<string, Schedule>(practitionerIds.map((id) => [id, { hours: [], busy: [] }]));
  if (!practitionerIds.length) return map;
  const hours = await s<{ pid: string; weekday: number; startTime: string; endTime: string }[]>`
    select practitioner_id as pid, weekday, start_time::text as "startTime", end_time::text as "endTime"
    from practitioner_hours where practitioner_id in ${s(practitionerIds)}`;
  const busy = await s<{ pid: string; start: Date; end: Date }[]>`
    select practitioner_id as pid, starts_at as start, blocks_until as end from appointments
    where practitioner_id in ${s(practitionerIds)} and starts_at < ${to} and blocks_until > ${from}
      and (status = 'confirmed' or (status = 'pending' and hold_expires_at > now()))
    union all
    select practitioner_id, starts_at, ends_at from practitioner_time_off
    where practitioner_id in ${s(practitionerIds)} and starts_at < ${to} and ends_at > ${from}`;
  for (const h of hours) map.get(h.pid)!.hours.push(h);
  for (const b of busy) map.get(b.pid)!.busy.push({ start: b.start, end: b.end });
  return map;
}

export const earliestStart = (now = new Date()) => new Date(now.getTime() + config.treatmentLeadMinutes * 60_000);

export type Slot = { startsAt: Date; practitionerIds: string[] };

/** Free start times per day for a treatment, optionally with one therapist only. */
export async function availability(input: {
  treatment: Treatment;
  practitionerIds: string[];
  days: string[];
  now?: Date;
  tx?: Tx;
}): Promise<Map<string, Slot[]>> {
  const s = input.tx ?? sql;
  const out = new Map<string, Slot[]>(input.days.map((d) => [d, []]));
  if (!input.days.length) return out;
  const from = new Date(`${input.days[0]}T00:00:00Z`).getTime() - 86400_000;
  const to = new Date(`${input.days.at(-1)}T00:00:00Z`).getTime() + 2 * 86400_000;
  const sched = await schedules(s, input.practitionerIds, new Date(from), new Date(to));
  const earliest = earliestStart(input.now);
  for (const day of input.days) {
    const byTime = new Map<number, string[]>();
    for (const [pid, sc] of sched) {
      const starts = freeStarts({
        windows: workingWindows(day, sc.hours, config.timeZone),
        busy: sc.busy,
        durationMin: input.treatment.durationMin,
        bufferMin: input.treatment.bufferMin,
        stepMin: config.treatmentSlotStepMinutes,
        earliest,
      });
      for (const st of starts) byTime.set(st.getTime(), [...(byTime.get(st.getTime()) ?? []), pid]);
    }
    out.set(
      day,
      [...byTime.entries()].sort(([a], [b]) => a - b).map(([t, pids]) => ({ startsAt: new Date(t), practitionerIds: pids })),
    );
  }
  return out;
}

async function upsertCustomer(tx: Tx, email: string, name: string): Promise<string> {
  const [row] = await tx<{ id: string }[]>`
    insert into customers (email, name) values (${email.trim()}, ${name.trim()})
    on conflict (lower(email)) do update set name = excluded.name
    returning id`;
  return row.id;
}

/**
 * Books a treatment slot. Locks the therapist(s) so two clients can never get the same time.
 * Online payment: the slot is held while the client pays. On site: confirmed straight away.
 */
export async function createAppointment(input: {
  treatmentId: string;
  /** null = no preference: the first free therapist gets it. */
  practitionerId: string | null;
  startsAt: Date;
  name: string;
  email: string;
  phone?: string | null;
  notes?: string | null;
  paymentMode: "online" | "onsite";
}) {
  if (input.paymentMode === "onsite" && !config.treatmentPayOnsite) throw new TreatmentError("onsite_disabled");
  return sql.begin(async (tx) => {
    const treatment = await getTreatmentTx(tx, input.treatmentId);
    if (!treatment) throw new TreatmentError("treatment_not_found");
    const offering = (await tx<{ id: string }[]>`
      select p.id from practitioners p join practitioner_treatments pt on pt.practitioner_id = p.id
      where pt.treatment_id = ${treatment.id} and p.active order by p.sort, p.name`).map((r) => r.id);
    const candidates = input.practitionerId ? offering.filter((id) => id === input.practitionerId) : offering;
    if (!candidates.length) throw new TreatmentError("slot_taken");
    // Serialize bookings per therapist (same order every time, so no deadlocks).
    await tx`select id from practitioners where id in ${tx(candidates)} order by id for update`;

    const customerId = await upsertCustomer(tx, input.email, input.name);
    // An earlier checkout this client abandoned for the same treatment and time: release it.
    const superseded = await tx<{ checkout_ref: string | null }[]>`
      update appointments set status = 'expired'
      where customer_id = ${customerId} and treatment_id = ${treatment.id} and starts_at = ${input.startsAt}
        and status = 'pending'
      returning checkout_ref`;

    const day = dayKey(input.startsAt);
    const slots = (await availability({ treatment, practitionerIds: candidates, days: [day], tx })).get(day) ?? [];
    const slot = slots.find((s) => s.startsAt.getTime() === input.startsAt.getTime());
    if (!slot) throw new TreatmentError("slot_taken");
    const practitionerId = candidates.find((id) => slot.practitionerIds.includes(id))!;

    const code = appointmentCode();
    const endsAt = new Date(input.startsAt.getTime() + treatment.durationMin * 60_000);
    const blocksUntil = new Date(endsAt.getTime() + treatment.bufferMin * 60_000);
    const online = input.paymentMode === "online";
    const [a] = await tx<{ id: string }[]>`
      insert into appointments (code, treatment_id, practitioner_id, customer_id, starts_at, ends_at, blocks_until,
        status, payment_mode, amount_cents, hold_expires_at, phone, notes)
      values (${code}, ${treatment.id}, ${practitionerId}, ${customerId}, ${input.startsAt}, ${endsAt}, ${blocksUntil},
        ${online ? "pending" : "confirmed"}, ${input.paymentMode}, ${treatment.priceCents},
        ${online ? new Date(Date.now() + config.holdMinutes * 60_000) : null},
        ${input.phone?.trim() || null}, ${input.notes?.trim() || null})
      returning id`;
    return {
      appointmentId: a.id,
      code,
      treatment,
      practitionerId,
      supersededRefs: superseded.map((r) => r.checkout_ref).filter((r): r is string => Boolean(r)),
    };
  });
}

async function getTreatmentTx(tx: Tx, id: string): Promise<Treatment | null> {
  const [row] = await tx<Treatment[]>`
    select t.id, t.slug, t.category, t.name, t.description, t.duration_min as "durationMin",
      t.buffer_min as "bufferMin", t.price_cents as "priceCents"
    from treatments t where t.active and (t.slug = ${id} or t.id::text = ${id})`;
  return row ?? null;
}

export async function attachAppointmentCheckout(appointmentId: string, ref: string) {
  await sql`update appointments set checkout_ref = ${ref} where id = ${appointmentId}`;
}

export type AppointmentFulfillment = {
  confirmed: string[];
  /** Paid after the hold ran out and someone else took the time: refund these. */
  conflicts: { code: string; paymentRef: string | null; amountCents: number }[];
};

/** Marks an appointment paid. Idempotent: safe from both the webhook and the return page. */
export async function fulfillAppointmentCheckout(ref: string, paymentRef: string | null): Promise<AppointmentFulfillment> {
  return sql.begin(async (tx) => {
    const rows = await tx<{ id: string; code: string; status: string; practitioner_id: string; starts_at: Date; blocks_until: Date; amount_cents: number }[]>`
      select id, code, status, practitioner_id, starts_at, blocks_until, amount_cents from appointments
      where checkout_ref = ${ref} and status in ('pending','expired') for update`;
    const out: AppointmentFulfillment = { confirmed: [], conflicts: [] };
    for (const a of rows) {
      if (a.status === "expired") {
        await tx`select id from practitioners where id = ${a.practitioner_id} for update`;
        const [clash] = await tx`
          select 1 from appointments where practitioner_id = ${a.practitioner_id} and id <> ${a.id}
            and starts_at < ${a.blocks_until} and blocks_until > ${a.starts_at}
            and (status = 'confirmed' or (status = 'pending' and hold_expires_at > now()))`;
        if (clash) {
          await tx`update appointments set status = 'cancelled', cancelled_at = now(), refunded = true,
                   payment_ref = ${paymentRef} where id = ${a.id}`;
          out.conflicts.push({ code: a.code, paymentRef, amountCents: a.amount_cents });
          continue;
        }
      }
      await tx`update appointments set status = 'confirmed', payment_ref = ${paymentRef}, paid_at = now(),
               hold_expires_at = null where id = ${a.id}`;
      out.confirmed.push(a.code);
    }
    return out;
  });
}

export type AppointmentView = {
  id: string;
  code: string;
  status: "pending" | "confirmed" | "cancelled" | "expired";
  paymentMode: "online" | "onsite";
  amountCents: number;
  checkoutRef: string | null;
  paymentRef: string | null;
  onsitePayment: "card" | "cash" | null;
  paidAt: Date | null;
  arrivedAt: Date | null;
  refunded: boolean;
  phone: string | null;
  notes: string | null;
  startsAt: Date;
  endsAt: Date;
  treatmentId: string;
  treatmentSlug: string;
  treatmentName: Localized;
  category: "massage" | "facial";
  durationMin: number;
  practitionerId: string;
  practitionerName: string;
  customerName: string;
  customerEmail: string | null;
};

const APPOINTMENT_VIEW = () => sql`
  select a.id, a.code, a.status, a.payment_mode as "paymentMode", a.amount_cents as "amountCents",
    a.checkout_ref as "checkoutRef", a.payment_ref as "paymentRef", a.onsite_payment as "onsitePayment",
    a.paid_at as "paidAt", a.arrived_at as "arrivedAt", a.refunded, a.phone, a.notes,
    a.starts_at as "startsAt", a.ends_at as "endsAt",
    t.id as "treatmentId", t.slug as "treatmentSlug", t.name as "treatmentName", t.category, t.duration_min as "durationMin",
    p.id as "practitionerId", p.name as "practitionerName",
    cu.name as "customerName", cu.email as "customerEmail"
  from appointments a
  join treatments t on t.id = a.treatment_id
  join practitioners p on p.id = a.practitioner_id
  join customers cu on cu.id = a.customer_id`;

export async function getAppointmentByCode(code: string): Promise<AppointmentView | null> {
  const [row] = await sql<AppointmentView[]>`${APPOINTMENT_VIEW()} where a.code = ${code.toUpperCase()}`;
  return row ?? null;
}

export async function getAppointmentsByCheckoutRef(ref: string): Promise<AppointmentView[]> {
  return sql<AppointmentView[]>`${APPOINTMENT_VIEW()} where a.checkout_ref = ${ref}`;
}

export async function listAppointments(opts: { from: Date; to: Date }): Promise<AppointmentView[]> {
  return sql<AppointmentView[]>`${APPOINTMENT_VIEW()}
    where a.starts_at >= ${opts.from} and a.starts_at < ${opts.to} and a.status = 'confirmed'
    order by a.starts_at, p.name`;
}

export type AppointmentCancel = { refund: "money" | "none"; appointment: AppointmentView };

/**
 * Cancel an appointment. Paid online and in time (TREATMENT_CANCEL_HOURS before): refunded via
 * `refundMoney`. Pay-on-site bookings have nothing to refund. Staff can force a refund.
 */
export async function cancelAppointment(
  code: string,
  refundMoney: (paymentRef: string, amountCents: number) => Promise<void>,
  opts: { forceRefund?: boolean } = {},
): Promise<AppointmentCancel> {
  const r = await sql.begin(async (tx) => {
    const [a] = await tx<{ id: string; status: string; payment_mode: string; payment_ref: string | null; amount_cents: number; starts_at: Date }[]>`
      select id, status, payment_mode, payment_ref, amount_cents, starts_at from appointments
      where code = ${code.toUpperCase()} for update`;
    if (!a) throw new TreatmentError("appointment_not_found");
    if (a.status !== "confirmed") throw new TreatmentError("already_cancelled");
    const inTime = opts.forceRefund || freeCancellation(a.starts_at, config.treatmentCancelHours);
    const refund: AppointmentCancel["refund"] = inTime && a.payment_mode === "online" && a.payment_ref ? "money" : "none";
    await tx`update appointments set status = 'cancelled', cancelled_at = now(), refunded = ${refund === "money"}
             where id = ${a.id}`;
    return { refund, paymentRef: a.payment_ref, amount: a.amount_cents };
  });
  if (r.refund === "money" && r.paymentRef) await refundMoney(r.paymentRef, r.amount);
  return { refund: r.refund, appointment: (await getAppointmentByCode(code))! };
}

export async function setArrived(id: string, arrived: boolean) {
  await sql`update appointments set arrived_at = ${arrived ? sql`now()` : null} where id = ${id} and status = 'confirmed'`;
}

/** Pay-on-site appointment settled at the desk (card terminal or cash). */
export async function markPaidOnsite(id: string, method: "card" | "cash" | null) {
  await sql`update appointments set onsite_payment = ${method}, paid_at = ${method ? sql`now()` : null}
            where id = ${id} and payment_mode = 'onsite' and status = 'confirmed'`;
}

// --- Staff setup -----------------------------------------------------------------

export type PractitionerSetup = Practitioner & {
  active: boolean;
  hours: WeeklyHours[];
  treatmentIds: string[];
  timeOff: { id: string; startsAt: Date; endsAt: Date; note: string | null }[];
};

export async function practitionerSetup(): Promise<PractitionerSetup[]> {
  const ps = await sql<{ id: string; name: string; bio: Localized; active: boolean }[]>`
    select id, name, bio, active from practitioners order by sort, name`;
  const hours = await sql<{ pid: string; weekday: number; startTime: string; endTime: string }[]>`
    select practitioner_id as pid, weekday, to_char(start_time, 'HH24:MI') as "startTime", to_char(end_time, 'HH24:MI') as "endTime"
    from practitioner_hours order by weekday, start_time`;
  const offers = await sql<{ pid: string; tid: string }[]>`select practitioner_id as pid, treatment_id as tid from practitioner_treatments`;
  const off = await sql<{ id: string; pid: string; startsAt: Date; endsAt: Date; note: string | null }[]>`
    select id, practitioner_id as pid, starts_at as "startsAt", ends_at as "endsAt", note from practitioner_time_off
    where ends_at > now() order by starts_at`;
  return ps.map((p) => ({
    ...p,
    hours: hours.filter((h) => h.pid === p.id),
    treatmentIds: offers.filter((o) => o.pid === p.id).map((o) => o.tid),
    timeOff: off.filter((o) => o.pid === p.id),
  }));
}

export async function addTimeOff(input: { practitionerId: string; startsAt: Date; endsAt: Date; note?: string | null }) {
  await sql`insert into practitioner_time_off (practitioner_id, starts_at, ends_at, note)
            values (${input.practitionerId}, ${input.startsAt}, ${input.endsAt}, ${input.note || null})`;
}

export async function removeTimeOff(id: string) {
  await sql`delete from practitioner_time_off where id = ${id}`;
}
