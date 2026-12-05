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
  title: "BaatKhata: counter and shelf help for your kirana shop",
  description:
    "Customers send a list in Hindi, Hinglish, voice or a photo. BaatKhata makes the bill, holds the bag and tells you what to reorder. You approve every restock.",
};

const BENEFITS = [
  {
    role: "At the counter",
    name: "Lists become bills",
    note: "Customers type, speak or send a photo of their list. You get a bill with matched items and prices.",
  },
  {
    role: "On the shelf",
    name: "Know what to reorder",
    note: "BaatKhata watches stock and sales, then drafts a restock for each low item. You approve it first.",
  },
  {
    role: "With your vendors",
    name: "Send the order in one tap",
    note: "Approved reorders go to your vendor on Telegram or email. Mark them delivered when the stock arrives.",
  },
  {
    role: "Your control",
    name: "No online charges",
    note: "Customers hold the bag and pay at your counter, or get a UPI link. Nothing is charged by BaatKhata.",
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
          <a href="/counter">Counter</a>
          <a href="/owner">Owner</a>
        </nav>
      </header>

      <section className="bk-land-hero" aria-label="BaatKhata hero">
        <div className="bk-land-hero-copy">
          <h1 className="bk-land-brand">BaatKhata</h1>
          <p className="bk-land-headline">Your customers send a list. You get the bill and the reorder.</p>
          <p className="bk-land-lede">
            BaatKhata reads lists in Hindi, Hinglish, voice notes and chit photos. It finds the right items,
            checks your stock and holds the order for the counter. It also tells you when to restock.
          </p>
          <div className="bk-land-ctas" role="group" aria-label="Get started">
            <a className="bk-land-cta bk-land-cta-primary" href="/counter">
              Open Counter
            </a>
            <a className="bk-land-cta bk-land-cta-ghost" href="/counter">
              Create customer account
            </a>
            <a className="bk-land-cta bk-land-cta-owner" href="/owner">
              Open my shop desk
            </a>
          </div>
        </div>

        <div className="bk-land-hero-visual" aria-hidden="true">
          <div className="bk-land-hero-stage">
            <article className="bk-land-chit">
              <div className="bk-land-chit-top">
                <span>Handwritten list → bill</span>
                <span>Auto-match</span>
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
                <span className="bk-land-stamp">Pay at counter</span>
              </div>
            </article>
          </div>
        </div>
      </section>

      <section className="bk-land-partners" aria-labelledby="benefits-heading">
        <div className="bk-land-partners-head">
          <p id="benefits-heading">
            Made for <strong>kirana and general stores</strong>
          </p>
          <p>Works with the way your customers already message you</p>
        </div>
        <div className="bk-land-partner-grid">
          {BENEFITS.map((item) => (
            <article key={item.name} className="bk-land-partner">
              <p className="bk-land-partner-role">{item.role}</p>
              <h2 className="bk-land-partner-name">{item.name}</h2>
              <p className="bk-land-partner-note">{item.note}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="bk-land-proof" aria-labelledby="proof-heading">
        <div className="bk-land-proof-label">
          <h2 id="proof-heading">How a day with BaatKhata goes</h2>
          <p>
            The counter side takes the customer&apos;s list. The shelf side keeps your stock topped up.
            You stay in charge of every restock.
          </p>
        </div>
        <ol className="bk-land-proof-list">
          <li>
            <b>01</b>
            <span>A customer sends a list in Hindi, Hinglish, voice or a photo</span>
          </li>
          <li>
            <b>02</b>
            <span>Items are matched to your products. If something is unclear, it asks the customer</span>
          </li>
          <li>
            <b>03</b>
            <span>Out of stock items are held or part-filled before the customer chooses how to pay</span>
          </li>
          <li>
            <b>04</b>
            <span>Low stock turns into a restock draft. You approve it and send it to the vendor</span>
          </li>
        </ol>
      </section>

      <section className="bk-land-close" aria-label="Try BaatKhata">
        <div className="bk-land-close-copy">
          <h2>Open your counter. Open your desk.</h2>
          <p>
            Customers sign up on the counter with an email and password. You open your desk with the shop PIN.
            BaatKhata never charges a card.
          </p>
        </div>
        <div className="bk-land-close-actions">
          <a href="/counter">
            Customer counter
            <span>→</span>
          </a>
          <a href="/owner">
            Shop owner desk
            <span>→</span>
          </a>
        </div>
      </section>

      <footer className="bk-land-foot">
        <p>BaatKhata · Counter and shelf help for Indian kirana shops</p>
        <p>
          <a href="/counter">Counter</a>
          {" · "}
          <a href="/owner">Owner</a>
        </p>
      </footer>
    </div>
  );
}
