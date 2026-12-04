"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { config } from "@/lib/config";
import { dayLong, time } from "@/lib/format";
import { isLocale, t, type Locale } from "@/lib/i18n";
import { expireCheckouts, refundMoney, startCheckout } from "@/lib/payments";
import {
  attachAppointmentCheckout,
  cancelAppointment,
  createAppointment,
  getAppointmentByCode,
  loc,
  TreatmentError,
} from "@/lib/treatments";
import { isUuid } from "@/lib/booking";

export type TreatmentFormState = {
  error?: string;
  fieldErrors?: Partial<Record<"name" | "email" | "phone", true>>;
};

const localeOf = (fd: FormData): Locale => {
  const l = String(fd.get("locale") ?? "en");
  return isLocale(l) ? l : "en";
};

const schema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(200),
  phone: z.string().trim().max(40).regex(/^[+0-9 ()./-]*$/).optional(),
  notes: z.string().trim().max(1000).optional(),
});

export async function bookTreatmentAction(_prev: TreatmentFormState, fd: FormData): Promise<TreatmentFormState> {
  const locale = localeOf(fd);
  const d = t(locale);
  const parsed = schema.safeParse({
    name: fd.get("name"),
    email: fd.get("email"),
    phone: String(fd.get("phone") ?? ""),
    notes: String(fd.get("notes") ?? ""),
  });
  if (!parsed.success) {
    const fieldErrors: TreatmentFormState["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const k = issue.path[0];
      if (k === "name" || k === "email" || k === "phone") fieldErrors[k] = true;
    }
    return { error: d.errors.invalid, fieldErrors };
  }
  const startsAt = new Date(String(fd.get("startsAt") ?? ""));
  const practitionerRaw = String(fd.get("practitionerId") ?? "");
  const paymentMode = fd.get("payment") === "onsite" ? "onsite" : "online";
  if (Number.isNaN(startsAt.getTime())) return { error: d.errors.slot_taken };

  let target: string;
  try {
    const a = await createAppointment({
      treatmentId: String(fd.get("treatmentId") ?? ""),
      practitionerId: isUuid(practitionerRaw) ? practitionerRaw : null,
      startsAt,
      ...parsed.data,
      paymentMode,
    });
    await expireCheckouts(a.supersededRefs);
    if (paymentMode === "onsite") {
      const view = await getAppointmentByCode(a.code);
      if (view)
        await import("@/lib/email")
          .then((m) => Promise.all([m.sendAppointmentConfirmation(view), m.notifyStudioAppointment(view)]))
          .catch(console.error);
      target = `/${locale}/a/${a.code}`;
    } else {
      const view = (await getAppointmentByCode(a.code))!;
      const checkout = await startCheckout({
        locale,
        email: parsed.data.email,
        line: {
          name: `${loc(a.treatment.name, locale)} – ${config.studioName}`,
          description: `${dayLong(startsAt, locale)}, ${time(startsAt, locale)} · ${d.with} ${view.practitionerName} · ${d.minutes(a.treatment.durationMin)}`,
          amountCents: a.treatment.priceCents,
        },
        metadata: { appointment_id: a.appointmentId, kind: "treatment" },
      });
      await attachAppointmentCheckout(a.appointmentId, checkout.ref);
      target = checkout.url;
    }
  } catch (e) {
    if (e instanceof TreatmentError) return { error: d.errors[e.code] };
    console.error(e);
    return { error: d.errors.payment };
  }
  redirect(target);
}

export async function cancelAppointmentAction(fd: FormData) {
  const locale = localeOf(fd);
  const code = String(fd.get("code") ?? "");
  let outcome = "none";
  try {
    outcome = (await cancelAppointment(code, refundMoney)).refund;
  } catch (e) {
    if (!(e instanceof TreatmentError)) throw e;
  }
  redirect(`/${locale}/a/${encodeURIComponent(code)}?cancelled=${outcome}`);
}
