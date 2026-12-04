import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { dayKey, zonedToUtc } from "@/lib/format";
import { freeStarts, nextDays, weekdayOf, workingWindows } from "@/lib/slots";

const at = (hhmm: string) => new Date(`2026-12-07T${hhmm}:00Z`);

describe("treatment slots", () => {
  it("knows ISO weekdays", () => {
    expect(weekdayOf("2026-12-07")).toBe(1); // Monday
    expect(weekdayOf("2026-12-13")).toBe(7); // Sunday
  });

  it("turns weekly hours into UTC windows in the studio's zone", () => {
    const w = workingWindows("2026-12-07", [{ weekday: 1, startTime: "09:00:00", endTime: "12:00:00" }, { weekday: 2, startTime: "09:00", endTime: "12:00" }], "Europe/Luxembourg");
    expect(w).toEqual([{ start: new Date("2026-12-07T08:00:00Z"), end: new Date("2026-12-07T11:00:00Z") }]);
    // Summer time
    expect(workingWindows("2026-07-06", [{ weekday: 1, startTime: "09:00", endTime: "10:00" }], "Europe/Luxembourg")[0].start)
      .toEqual(new Date("2026-07-06T07:00:00Z"));
  });

  it("fits the treatment in the window and keeps the buffer clear of other bookings", () => {
    const starts = freeStarts({
      windows: [{ start: at("09:00"), end: at("12:00") }],
      busy: [{ start: at("10:30"), end: at("11:15") }],
      durationMin: 60,
      bufferMin: 15,
      stepMin: 15,
      earliest: at("00:00"),
    });
    // 09:00 + 60 + 15 = 10:15 ≤ 10:30 ok; 09:15 + 75 = 10:30 ok; 09:30 would run into 10:30.
    // After the busy block: 11:15 + 60 = 12:15 > close, so nothing.
    expect(starts.map((d) => d.toISOString().slice(11, 16))).toEqual(["09:00", "09:15"]);
  });

  it("lets the cleanup buffer run past closing, and respects the earliest start", () => {
    const starts = freeStarts({
      windows: [{ start: at("09:00"), end: at("11:00") }],
      busy: [],
      durationMin: 60,
      bufferMin: 15,
      stepMin: 30,
      earliest: at("09:20"),
    });
    expect(starts.map((d) => d.toISOString().slice(11, 16))).toEqual(["09:30", "10:00"]);
  });

  it("lists the next days without duplicates", () => {
    const days = nextDays(3, dayKey, new Date("2026-12-07T10:00:00Z"));
    expect(days).toEqual(["2026-12-07", "2026-12-08", "2026-12-09"]);
  });
});

const url = process.env.DATABASE_URL;
const d = url ? describe : describe.skip;

d("treatment appointments", async () => {
  const tr = await import("@/lib/treatments");
  const { sql } = await import("@/lib/db");
  let refunds: string[] = [];
  const recordRefund = async (ref: string) => { refunds.push(ref); };

  // A Monday well in the future, so the lead time never gets in the way.
  const monday = (() => {
    const d0 = new Date(Date.now() + 14 * 86400_000);
    while (weekdayOf(dayKey(d0)) !== 1) d0.setTime(d0.getTime() + 86400_000);
    return dayKey(d0);
  })();
  const slot = (hhmm: string) => zonedToUtc(monday, hhmm);

  let massage: string; // 60 min + 15 buffer
  let anna: string;
  let ben: string;

  beforeAll(async () => {
    const admin = postgres(url!, { max: 1, onnotice: () => {} });
    await admin.unsafe("drop table if exists processed_events, appointments, practitioner_time_off, practitioner_hours, practitioner_treatments, practitioners, treatments, bookings, cards, customers, classes cascade");
    await admin.unsafe(readFileSync("db/schema.sql", "utf8"));
    await admin.end();
    [{ id: massage }] = await sql`insert into treatments (slug, category, name, duration_min, buffer_min, price_cents)
      values ('relax', 'massage', ${sql.json({ en: "Relaxing massage" })}, 60, 15, 9000) returning id`;
    [{ id: anna }] = await sql`insert into practitioners (name, sort) values ('Anna', 0) returning id`;
    [{ id: ben }] = await sql`insert into practitioners (name, sort) values ('Ben', 1) returning id`;
    for (const p of [anna, ben]) {
      await sql`insert into practitioner_treatments values (${p}, ${massage})`;
      await sql`insert into practitioner_hours (practitioner_id, weekday, start_time, end_time) values (${p}, 1, '09:00', '12:00')`;
    }
  });
  afterAll(async () => { await sql.end(); });

  const book = (o: Partial<Parameters<typeof tr.createAppointment>[0]> = {}) =>
    tr.createAppointment({
      treatmentId: massage,
      practitionerId: anna,
      startsAt: slot("09:00"),
      name: "Client",
      email: "client@example.com",
      paymentMode: "onsite",
      ...o,
    });

  async function slotsFor(practitionerIds: string[]) {
    const t = (await tr.getTreatment("relax"))!;
    return (await tr.availability({ treatment: t, practitionerIds, days: [monday] })).get(monday)!;
  }

  it("pay on site: confirmed straight away and blocks the time incl. cleanup", async () => {
    const a = await book({ email: "ona@example.com" });
    const view = await tr.getAppointmentByCode(a.code);
    expect(view).toMatchObject({ status: "confirmed", paymentMode: "onsite", amountCents: 9000, practitionerName: "Anna", paidAt: null });
    // Anna is busy 09:00–10:15, so her next start is 10:15
    const annaSlots = (await slotsFor([anna])).map((s) => s.startsAt.getTime());
    expect(annaSlots).not.toContain(slot("09:00").getTime());
    expect(annaSlots).not.toContain(slot("10:00").getTime());
    expect(annaSlots).toContain(slot("10:15").getTime());
    // Same time with Anna again: taken
    await expect(book({ email: "other@example.com" })).rejects.toMatchObject({ code: "slot_taken" });
    // Staff record the payment at the desk
    await tr.markPaidOnsite(view!.id, "card");
    expect(await tr.getAppointmentByCode(a.code)).toMatchObject({ onsitePayment: "card" });
    await tr.cancelAppointment(a.code, recordRefund, { forceRefund: true });
  });

  it("no preference: goes to whoever is free", async () => {
    const a1 = await book({ practitionerId: null, startsAt: slot("11:00"), email: "n1@example.com" });
    const a2 = await book({ practitionerId: null, startsAt: slot("11:00"), email: "n2@example.com" });
    expect([a1.practitionerId, a2.practitionerId].sort()).toEqual([anna, ben].sort());
    await expect(book({ practitionerId: null, startsAt: slot("11:00"), email: "n3@example.com" })).rejects.toMatchObject({ code: "slot_taken" });
    // Outside working hours or not on the grid
    await expect(book({ startsAt: slot("11:30"), email: "n4@example.com" })).rejects.toMatchObject({ code: "slot_taken" });
    await expect(book({ startsAt: slot("09:07"), email: "n4@example.com" })).rejects.toMatchObject({ code: "slot_taken" });
    await tr.cancelAppointment(a1.code, recordRefund);
    await tr.cancelAppointment(a2.code, recordRefund);
  });

  it("pay online: holds the slot, confirms once paid (idempotent), refunds on early cancel", async () => {
    refunds = [];
    const a = await book({ paymentMode: "online", startsAt: slot("09:30"), practitionerId: ben, email: "pay@example.com" });
    await tr.attachAppointmentCheckout(a.appointmentId, "cs_t1");
    expect((await tr.getAppointmentByCode(a.code))?.status).toBe("pending");
    // The hold blocks others
    await expect(book({ startsAt: slot("09:30"), practitionerId: ben, email: "x@example.com" })).rejects.toMatchObject({ code: "slot_taken" });
    const r1 = await tr.fulfillAppointmentCheckout("cs_t1", "pi_t1");
    const r2 = await tr.fulfillAppointmentCheckout("cs_t1", "pi_t1");
    expect(r1.confirmed).toEqual([a.code]);
    expect(r2.confirmed).toEqual([]);
    expect(await tr.getAppointmentByCode(a.code)).toMatchObject({ status: "confirmed", paymentRef: "pi_t1" });
    const out = await tr.cancelAppointment(a.code, recordRefund);
    expect(out.refund).toBe("money");
    expect(refunds).toEqual(["pi_t1"]);
    await expect(tr.cancelAppointment(a.code, recordRefund)).rejects.toMatchObject({ code: "already_cancelled" });
  });

  it("abandoned payment frees the slot; a late payment for a taken slot is refunded", async () => {
    const { expireCheckout } = await import("@/lib/booking");
    const a = await book({ paymentMode: "online", startsAt: slot("10:00"), practitionerId: ben, email: "late@example.com" });
    await tr.attachAppointmentCheckout(a.appointmentId, "cs_t2");
    await expireCheckout("cs_t2");
    const other = await book({ startsAt: slot("10:00"), practitionerId: ben, email: "quick@example.com" });
    const r = await tr.fulfillAppointmentCheckout("cs_t2", "pi_t2");
    expect(r.confirmed).toEqual([]);
    expect(r.conflicts).toEqual([{ code: a.code, paymentRef: "pi_t2", amountCents: 9000 }]);
    expect(await tr.getAppointmentByCode(a.code)).toMatchObject({ status: "cancelled", refunded: true });
    await tr.cancelAppointment(other.code, recordRefund);
  });

  it("time off blocks booking", async () => {
    await tr.addTimeOff({ practitionerId: anna, startsAt: slot("09:00"), endsAt: slot("12:00"), note: "Holiday" });
    expect((await slotsFor([anna])).length).toBe(0);
    await expect(book({ startsAt: slot("09:00"), email: "h@example.com" })).rejects.toMatchObject({ code: "slot_taken" });
    const [off] = await sql<{ id: string }[]>`select id from practitioner_time_off`;
    await tr.removeTimeOff(off.id);
    expect((await slotsFor([anna])).length).toBeGreaterThan(0);
  });

  it("late cancel of a paid appointment keeps the money", async () => {
    refunds = [];
    // Book for an hour from now by stretching Anna's hours to today, bypassing the lead time check.
    const soon = new Date(Date.now() + 3 * 3_600_000);
    const [row] = await sql<{ code: string }[]>`
      insert into appointments (code, treatment_id, practitioner_id, customer_id, starts_at, ends_at, blocks_until, status, payment_mode, amount_cents, payment_ref)
      values ('ALATE00001', ${massage}, ${anna}, (select id from customers limit 1), ${soon}, ${new Date(soon.getTime() + 3_600_000)},
              ${new Date(soon.getTime() + 4_500_000)}, 'confirmed', 'online', 9000, 'pi_late') returning code`;
    expect((await tr.cancelAppointment(row.code, recordRefund)).refund).toBe("none");
    expect(refunds).toEqual([]);
  });

  it("never double-books under concurrent requests", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) => book({ practitionerId: null, startsAt: slot("10:30"), email: `c${i}@example.com` })),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2); // Anna and Ben
  });
});
