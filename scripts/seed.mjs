// Seeds a sample weekly yoga schedule for the next 4 weeks (local dev / demo only).
import postgres from "postgres";

const sql = postgres(process.env.DATABASE_URL, { max: 1 });
const TZ_OFFSET = "+01:00"; // Luxembourg winter time; good enough for demo data

const weekly = [
  // weekday (1=Mon), time, title, instructor, minutes, capacity
  [1, "18:30", "Vinyasa Flow", "Anna", 60, 12],
  [3, "07:15", "Morning Hatha", "Louis", 60, 10],
  [3, "19:00", "Yin Yoga", "Anna", 75, 12],
  [5, "12:15", "Lunch Flow", "Florian", 45, 8],
  [6, "09:30", "Saturday Slow Flow", "Anna", 75, 14],
];

const today = new Date();
today.setHours(0, 0, 0, 0);
let n = 0;
for (let d = 0; d < 28; d++) {
  const day = new Date(today.getTime() + d * 86400000);
  const wd = day.getDay() === 0 ? 7 : day.getDay();
  for (const [w, time, title, instructor, mins, cap] of weekly) {
    if (w !== wd) continue;
    const ymd = day.toISOString().slice(0, 10);
    const startsAt = new Date(`${ymd}T${time}:00${TZ_OFFSET}`);
    await sql`insert into classes (title, instructor, starts_at, duration_min, capacity)
              values (${title}, ${instructor}, ${startsAt}, ${mins}, ${cap})`;
    n++;
  }
}
console.log(`Seeded ${n} classes`);

// Sample massage & facial menu (placeholder names and prices: replace with MOVEO's real menu).
const [{ count }] = await sql`select count(*)::int from treatments`;
if (count === 0) {
  const treatments = [
    // slug, category, en, fr, de, minutes, buffer, price €
    ["relax-60", "massage", "Relaxing massage", "Massage relaxant", "Entspannungsmassage", 60, 15, 90],
    ["relax-90", "massage", "Relaxing massage (90 min)", "Massage relaxant (90 min)", "Entspannungsmassage (90 Min.)", 90, 15, 125],
    ["deep-tissue-60", "massage", "Deep tissue & sports massage", "Massage profond & sportif", "Tiefengewebs- & Sportmassage", 60, 15, 95],
    ["back-neck-30", "massage", "Back, neck & shoulders", "Dos, nuque & épaules", "Rücken, Nacken & Schultern", 30, 10, 55],
    ["facial-classic-60", "facial", "Classic facial", "Soin du visage classique", "Klassische Gesichtsbehandlung", 60, 15, 85],
    ["facial-express-30", "facial", "Express facial", "Soin du visage express", "Express-Gesichtsbehandlung", 30, 10, 50],
    ["facial-antiage-75", "facial", "Anti-ageing facial", "Soin du visage anti-âge", "Anti-Aging-Gesichtsbehandlung", 75, 15, 110],
  ];
  const ids = {};
  let sort = 0;
  for (const [slug, category, en, fr, de, mins, buffer, eur] of treatments) {
    const [row] = await sql`insert into treatments (slug, category, name, duration_min, buffer_min, price_cents, sort)
      values (${slug}, ${category}, ${sql.json({ en, fr, de })}, ${mins}, ${buffer}, ${eur * 100}, ${sort++}) returning id`;
    ids[slug] = { id: row.id, category };
  }
  const team = [
    // name, does massages, does facials, weekly hours [weekday, from, to]
    ["Sophie", true, false, [[1, "09:00", "18:00"], [2, "09:00", "18:00"], [4, "12:00", "20:00"], [6, "09:00", "14:00"]]],
    ["Laura", true, true, [[2, "10:00", "19:00"], [3, "10:00", "19:00"], [5, "09:00", "17:00"]]],
    ["Claire", false, true, [[1, "13:00", "20:00"], [3, "09:00", "13:00"], [5, "12:00", "20:00"], [6, "09:00", "15:00"]]],
  ];
  let ps = 0;
  for (const [name, massage, facial, hours] of team) {
    const [p] = await sql`insert into practitioners (name, sort) values (${name}, ${ps++}) returning id`;
    for (const t of Object.values(ids)) {
      if ((t.category === "massage" && massage) || (t.category === "facial" && facial))
        await sql`insert into practitioner_treatments (practitioner_id, treatment_id) values (${p.id}, ${t.id})`;
    }
    for (const [weekday, from, to] of hours)
      await sql`insert into practitioner_hours (practitioner_id, weekday, start_time, end_time) values (${p.id}, ${weekday}, ${from}, ${to})`;
  }
  console.log(`Seeded ${treatments.length} treatments and ${team.length} therapists`);
}
await sql.end();
