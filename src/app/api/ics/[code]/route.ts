import { getBookingByCode } from "@/lib/booking";
import { config } from "@/lib/config";
import { getAppointmentByCode, loc } from "@/lib/treatments";

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const esc = (s: string) => s.replace(/[\;,]/g, (m) => `\\${m}`).replace(/\n/g, "\\n");

export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (code.toUpperCase().startsWith("A")) return appointmentIcs(code);
  const b = await getBookingByCode(code);
  if (!b || b.status !== "confirmed") return new Response("Not found", { status: 404 });
  const end = new Date(b.startsAt.getTime() + b.durationMin * 60_000);
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MOVEO//Yoga booking//EN",
    "BEGIN:VEVENT",
    `UID:${b.code}@moveo.lu`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(b.startsAt)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${esc(`${b.title} – MOVEO Yoga`)}`,
    `LOCATION:${esc(`${b.location}, ${config.studioAddress}`)}`,
    `DESCRIPTION:${esc(`With ${b.instructor}. Booking ${b.code}: ${config.appUrl}/en/b/${b.code}`)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  return calendarFile(b.code, ics);
}

const calendarFile = (code: string, ics: string) =>
  new Response(ics, {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="moveo-${code}.ics"` },
  });

async function appointmentIcs(code: string) {
  const a = await getAppointmentByCode(code);
  if (!a || a.status !== "confirmed") return new Response("Not found", { status: 404 });
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MOVEO//Treatment booking//EN",
    "BEGIN:VEVENT",
    `UID:${a.code}@moveo.lu`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(a.startsAt)}`,
    `DTEND:${stamp(a.endsAt)}`,
    `SUMMARY:${esc(`${loc(a.treatmentName, "en")} – MOVEO`)}`,
    `LOCATION:${esc(`${config.studioName}, ${config.studioAddress}`)}`,
    `DESCRIPTION:${esc(`With ${a.practitionerName}. Appointment ${a.code}: ${config.appUrl}/en/a/${a.code}`)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  return calendarFile(a.code, ics);
}
