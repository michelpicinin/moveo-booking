"use client";
import { useActionState } from "react";
import { addTimeOffAction, type StaffState } from "@/app/staff/actions";

export function TimeOffForm({ practitioners }: { practitioners: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState<StaffState, FormData>(addTimeOffAction, {});
  return (
    <form action={action} className="stack">
      <div className="grid2">
        <div className="field">
          <label htmlFor="practitionerId">Therapist</label>
          <select id="practitionerId" name="practitionerId" required>
            {practitioners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="field"><label htmlFor="note">Reason (only staff see it)</label><input id="note" name="note" type="text" placeholder="Holiday, physio patient…" /></div>
        <div className="field"><label htmlFor="date">From date</label><input id="date" name="date" type="date" required /></div>
        <div className="field"><label htmlFor="from">From time</label><input id="from" name="from" type="time" defaultValue="08:00" required /></div>
        <div className="field"><label htmlFor="toDate">To date (empty = same day)</label><input id="toDate" name="toDate" type="date" /></div>
        <div className="field"><label htmlFor="to">To time</label><input id="to" name="to" type="time" defaultValue="20:00" required /></div>
      </div>
      {state.error && <div className="alert alert-error">{state.error}</div>}
      {state.ok && <div className="alert alert-ok">{state.ok}</div>}
      <button className="btn btn-primary" disabled={pending}>Block this time</button>
    </form>
  );
}
