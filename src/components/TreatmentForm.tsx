"use client";

import { useActionState, useEffect, useState } from "react";
import { bookTreatmentAction, type TreatmentFormState } from "@/app/[locale]/treatment-actions";
import { t, type Locale } from "@/lib/i18n";

type Props = {
  locale: Locale;
  treatmentId: string;
  practitionerId: string;
  startsAt: string;
  price: string;
  payOnsite: boolean;
};

// Shared with the yoga form, so a returning client's name and email are already filled in.
const STORE = "moveo.booker";

export function TreatmentForm({ locale, treatmentId, practitionerId, startsAt, price, payOnsite }: Props) {
  const d = t(locale);
  const [state, action, pending] = useActionState<TreatmentFormState, FormData>(bookTreatmentAction, {});
  const [payment, setPayment] = useState<"online" | "onsite">("online");
  const [saved, setSaved] = useState<{ name?: string; email?: string; phone?: string }>({});

  useEffect(() => {
    try {
      setSaved(JSON.parse(localStorage.getItem(STORE) ?? "{}"));
    } catch {}
  }, []);

  function remember(e: React.FormEvent<HTMLFormElement>) {
    const fd = new FormData(e.currentTarget);
    try {
      const prev = JSON.parse(localStorage.getItem(STORE) ?? "{}");
      localStorage.setItem(
        STORE,
        JSON.stringify({ ...prev, name: String(fd.get("name") ?? ""), email: String(fd.get("email") ?? ""), phone: String(fd.get("phone") ?? "") }),
      );
    } catch {}
  }

  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} onSubmit={remember} className="stack" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="treatmentId" value={treatmentId} />
      <input type="hidden" name="practitionerId" value={practitionerId} />
      <input type="hidden" name="startsAt" value={startsAt} />

      <p className="eyebrow" style={{ marginBottom: 0 }}>{d.treat.yourDetails}</p>
      <div className="field">
        <label htmlFor="name">{d.yourName}</label>
        <input id="name" name="name" type="text" autoComplete="name" required defaultValue={saved.name} key={`n${saved.name}`} aria-invalid={fe.name || undefined} />
      </div>
      <div className="field">
        <label htmlFor="email">{d.yourEmail}</label>
        <input id="email" name="email" type="email" autoComplete="email" inputMode="email" required defaultValue={saved.email} key={`e${saved.email}`} aria-invalid={fe.email || undefined} />
      </div>
      <div className="field">
        <label htmlFor="phone">{d.treat.phone}</label>
        <input id="phone" name="phone" type="tel" autoComplete="tel" inputMode="tel" defaultValue={saved.phone} key={`p${saved.phone}`} aria-invalid={fe.phone || undefined} />
        <span className="hint">{d.treat.phoneHint}</span>
      </div>
      <div className="field">
        <label htmlFor="notes">{d.treat.notes}</label>
        <textarea id="notes" name="notes" rows={3} maxLength={1000} />
        <span className="hint">{d.treat.notesHint}</span>
      </div>

      {payOnsite ? (
        <fieldset className="choices" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="eyebrow" style={{ marginBottom: 10 }}>{d.treat.howToPay}</legend>
          <label className="choice">
            <input type="radio" name="payment" value="online" checked={payment === "online"} onChange={() => setPayment("online")} />
            <span className="name">
              {d.treat.payNow}
              <span className="sub">{d.treat.payNowHint}</span>
            </span>
            <span className="price-tag">{price}</span>
          </label>
          <label className="choice">
            <input type="radio" name="payment" value="onsite" checked={payment === "onsite"} onChange={() => setPayment("onsite")} />
            <span className="name">
              {d.treat.payOnsite}
              <span className="sub">{d.treat.payOnsiteHint}</span>
            </span>
            <span className="price-tag">{price}</span>
          </label>
        </fieldset>
      ) : (
        <input type="hidden" name="payment" value="online" />
      )}

      {state.error && <div className="alert alert-error" role="alert">{state.error}</div>}

      <button className="btn btn-primary btn-block" type="submit" disabled={pending}>
        {pending ? "…" : payment === "onsite" ? d.treat.confirmOnsite : d.continuePay(price)}
      </button>
      {payment === "online" && <p className="small muted center">{d.payMethods}</p>}
    </form>
  );
}
