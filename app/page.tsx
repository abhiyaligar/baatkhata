import type { Metadata } from "next";
import { Archivo_Black, Space_Grotesk, IBM_Plex_Mono } from "next/font/google";
import "./landing/landing.css";

const hardDisplay = Archivo_Black({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-land-hard",
  display: "swap",
});

const plainBody = Space_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-land-plain",
  display: "swap",
});

const codeMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-land-code",
  display: "swap",
});

export const metadata: Metadata = {
  title: "BaatKhata — Infer-a-Thon",
  description:
    "Kirana counter + shelf agent for Infer-a-Thon. Built with SIE. Partners: Superlinked, GeekRoom, Kiro.",
};

const PARTNERS = [
  {
    role: "Organizer",
    name: "Superlinked",
    note: "Hosts Infer-a-Thon and ships SIE — the inference stack every project must use.",
  },
  {
    role: "Organizer",
    name: "GeekRoom",
    note: "Co-organizer with Superlinked. Community, mentoring, and the India build track.",
  },
  {
    role: "Required stack",
    name: "SIE",
    note: "Superlinked Inference Engine — speech, OCR, extract, match, guard. No bypass.",
  },
  {
    role: "Credits partner",
    name: "Kiro IDE",
    note: "Participant IDE credits named in Infer-a-Thon for the build window.",
  },
] as const;

export default function LandingPage() {
  return (
    <div className={`bk-land ${hardDisplay.variable} ${plainBody.variable} ${codeMono.variable}`}>
      <header className="bk-land-mast">
        <p className="bk-land-mast-brand">
          <span aria-hidden="true" />
          BaatKhata
        </p>
        <nav className="bk-land-mast-meta" aria-label="Product links">
          <span className="bk-land-mast-hack">Infer-a-Thon</span>
          <a href="/counter">Counter</a>
          <a href="/owner">Owner</a>
        </nav>
      </header>

      <section className="bk-land-hero" aria-label="BaatKhata hero">
        <div className="bk-land-hero-copy">
          <h1 className="bk-land-brand">BaatKhata</h1>
          <p className="bk-land-headline">Lists become held bills. Shelves draft their own restock.</p>
          <p className="bk-land-lede">
            A kirana counter agent reads messy Hindi, Hinglish, voice, and chit photos — then matches SKUs,
            applies stock, and holds the order. Built for Infer-a-Thon on SIE.
          </p>
          <div className="bk-land-ctas" role="group" aria-label="Open the demo">
            <a className="bk-land-cta bk-land-cta-primary" href="/counter">
              Open Counter
            </a>
            <a className="bk-land-cta bk-land-cta-ghost" href="/counter">
              Sign up
            </a>
            <a className="bk-land-cta bk-land-cta-owner" href="/owner">
              Owner desk
            </a>
          </div>
        </div>

        <div className="bk-land-hero-visual" aria-hidden="true">
          <div className="bk-land-hero-stage">
            <article className="bk-land-chit">
              <div className="bk-land-chit-top">
                <span>Handwritten list → bill</span>
                <span>SIE</span>
              </div>
              <div className="bk-land-chit-lines">
                <div className="bk-land-chit-line">
                  <strong>1 Maggi 12 wala</strong>
                  <em>matched</em>
                </div>
                <div className="bk-land-chit-line">
                  <strong>2 atta 5kg</strong>
                  <em>matched</em>
                </div>
                <div className="bk-land-chit-line">
                  <strong>1 brush soft</strong>
                  <em>ask</em>
                </div>
              </div>
              <div className="bk-land-chit-foot">
                <span>Hold ₹186</span>
                <span className="bk-land-stamp">No charge</span>
              </div>
            </article>
          </div>
        </div>
      </section>

      <section className="bk-land-partners" aria-labelledby="partners-heading">
        <div className="bk-land-partners-head">
          <p id="partners-heading">
            Hackathon partners · <strong>Infer-a-Thon</strong>
          </p>
          <p>From repo docs · Superlinked × GeekRoom · SIE required</p>
        </div>
        <div className="bk-land-partner-grid">
          {PARTNERS.map((partner) => (
            <article key={partner.name} className="bk-land-partner">
              <p className="bk-land-partner-role">{partner.role}</p>
              <h2 className="bk-land-partner-name">{partner.name}</h2>
              <p className="bk-land-partner-note">{partner.note}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="bk-land-proof" aria-labelledby="proof-heading">
        <div className="bk-land-proof-label">
          <h2 id="proof-heading">One shop. Two agents. Hard proof.</h2>
          <p>
            Counter turns inbound mess into a held order. Shelf drafts restock the owner still approves.
            Judges see message + JSON + stock delta.
          </p>
        </div>
        <ol className="bk-land-proof-list">
          <li>
            <b>01</b>
            <span>Text, voice, photo · Hindi / Hinglish / mixes</span>
          </li>
          <li>
            <b>02</b>
            <span>Messy names matched with confidence — or the agent asks</span>
          </li>
          <li>
            <b>03</b>
            <span>Stock rules hold, part-fill, or accept before any pay choice</span>
          </li>
          <li>
            <b>04</b>
            <span>Shelf drafts POs; autonomy stays inside the owner&apos;s cap</span>
          </li>
        </ol>
      </section>

      <section className="bk-land-close" aria-label="Try BaatKhata">
        <div className="bk-land-close-copy">
          <h2>Run the counter. Unlock the desk.</h2>
          <p>
            Sign up on Counter with email + password. Owner desk unlocks with the shop PIN. Neither path
            charges a card — Infer-a-Thon demo only.
          </p>
        </div>
        <div className="bk-land-close-actions">
          <a href="/counter">
            Counter / Sign up
            <span>→</span>
          </a>
          <a href="/owner">
            Owner desk
            <span>→</span>
          </a>
        </div>
      </section>

      <footer className="bk-land-foot">
        <p>BaatKhata · Infer-a-Thon Track 1 · Agentic Businesses in India</p>
        <p>
          <a href="/counter">Counter</a>
          {" · "}
          <a href="/owner">Owner</a>
          {" · "}
          Partners: Superlinked, GeekRoom, SIE, Kiro IDE
        </p>
      </footer>
    </div>
  );
}
