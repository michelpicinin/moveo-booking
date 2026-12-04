import Link from "next/link";
import { t, type Locale } from "@/lib/i18n";

export function Header({ locale, path = "", section = "yoga" }: { locale: Locale; path?: string; section?: "yoga" | "treatments" }) {
  const d = t(locale);
  return (
    <header className="site-header">
      <div className="wrap">
        {/* The logo leads back to the main MOVEO website, in the same language. */}
        <a className="logo" href={`https://moveo.lu/${locale}/index.html`}>
          <span className="dot" />
          MOVEO
        </a>
        <nav className="site-nav" aria-label="Booking">
          <Link href={`/${locale}`} aria-current={section === "yoga" ? "page" : undefined}>{d.treat.navYoga}</Link>
          <Link href={`/${locale}/treatments`} aria-current={section === "treatments" ? "page" : undefined}>{d.treat.nav}</Link>
        </nav>
        <nav className="lang" aria-label="Language">
          {(["de", "en", "fr"] as const).map((l) => (
            <a key={l} href={`/${l}${path}`} aria-current={l === locale ? "true" : undefined} hrefLang={l}>
              {l.toUpperCase()}
            </a>
          ))}
        </nav>
      </div>
    </header>
  );
}
