import {
  expireCheckout,
  fulfillCheckout,
  getBookingByCode,
  getCardByCode,
} from "./booking";
import {
  notifyStudioAppointment,
  notifyStudioBooking,
  notifyStudioCard,
  sendAppointmentConfirmation,
  sendBookingConfirmation,
  sendCardConfirmation,
} from "./email";
import { checkoutStatus, refundMoney } from "./payments";
import { fulfillAppointmentCheckout, getAppointmentByCode } from "./treatments";

/** Confirms a paid checkout and emails the client. Emails go out only the first time. */
export async function completeCheckout(ref: string, paymentRef: string | null) {
  const done = await fulfillCheckout(ref, paymentRef);
  for (const code of done.cardCodes) {
    const c = await getCardByCode(code);
    if (c) await Promise.all([sendCardConfirmation(c), notifyStudioCard(c)]).catch((e) => console.error("[email]", e));
  }
  for (const code of done.bookingCodes) {
    const b = await getBookingByCode(code);
    if (b) await Promise.all([sendBookingConfirmation(b), notifyStudioBooking(b)]).catch((e) => console.error("[email]", e));
  }
  const appts = await fulfillAppointmentCheckout(ref, paymentRef);
  for (const code of appts.confirmed) {
    const a = await getAppointmentByCode(code);
    if (a) await Promise.all([sendAppointmentConfirmation(a), notifyStudioAppointment(a)]).catch((e) => console.error("[email]", e));
  }
  // Paid after the hold ran out and the time was taken meanwhile: give the money back.
  for (const c of appts.conflicts) {
    if (c.paymentRef) await refundMoney(c.paymentRef, c.amountCents).catch((e) => console.error("[refund]", c.code, e));
  }
  return done;
}

/** Asks Stripe for the latest state of a checkout and applies it (backup for a slow webhook). */
export async function syncCheckout(ref: string) {
  if (ref.startsWith("mock_")) return;
  const s = await checkoutStatus(ref);
  if (s.paid) await completeCheckout(ref, s.paymentRef);
  else if (!s.open) await expireCheckout(ref);
}
