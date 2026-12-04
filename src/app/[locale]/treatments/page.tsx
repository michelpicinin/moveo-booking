import Link from "next/link";
import { Header } from "@/components/Header";
import { config } from "@/lib/config";
import { money } from "@/lib/format";
import { t, type Locale } from "@/lib/i18n";
import { listTreatments, loc, type Treatment } from "@/lib/treatments";

export const dynamic = "force-dynamic";

export default async function TreatmentsPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  const d = t(locale);
  const all = await listTreatments();
  const groups: [string, Treatment[]][] = [
    [d.treat.massage, all.filter((x) => x.category === "massage")],
    [d.treat.facial, all.filter((x) => x.category === "facial")],
  ];

  return (
    <>
      <Header locale={locale} path="/treatments" section="treatments" />
      <main className="wrap">
        <h1 className="page-title">{d.treat.title}</h1>
        <p className="lead">{d.treat.lead}</p>
        {all.length === 0 && <p className="muted mt">{d.treat.none}</p>}
        {groups
          .filter(([, list]) => list.length)
          .map(([label, list]) => (
            <section key={label} className="day">
              <div className="day-head">
                <h2>{label}</h2>
              </div>
              {list.map((x) => (
                <Link key={x.id} href={`/${locale}/treatments/${x.slug}`} className="class-row treatment-row">
                  <div>
                    <div className="title">{loc(x.name, locale)}</div>
                    {loc(x.description, locale) && <div className="meta">{loc(x.description, locale)}</div>}
                  </div>
                  <div className="side">
                    <span className="price-tag">{money(x.priceCents, locale)}</span>
                    <span className="muted small">{d.minutes(x.durationMin)}</span>
                    <span className="btn btn-primary btn-sm">{d.book}</span>
                  </div>
                </Link>
              ))}
            </section>
          ))}
        <p className="small muted mt">{d.treat.policy(config.treatmentCancelHours)}</p>
      </main>
    </>
  );
}
