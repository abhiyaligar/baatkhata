import type { Metadata } from "next";
import { models, whisperFallback } from "@/lib/config/models";
import "./landing/landing.css";

const TITLE = "BaatKhata: counter and shelf help for your kirana shop";
const DESCRIPTION =
  "Customers send a list in Hindi, Hinglish, voice or a photo. BaatKhata makes the bill, holds the bag and tells you what to reorder. You approve every restock.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION },
};

const STEPS = [
  { title: "Customer sends a list", note: "Typed, spoken or a photo of a handwritten chit, in their own language." },
  { title: "BaatKhata reads and matches", note: "Items are matched to your products and stock. If something is unclear, it asks." },
  { title: "You get the bill", note: "The bag is held for the counter. Customers pay at your counter or by UPI link." },
] as const;

const CUSTOMER_FEATURES = [
  "11 chat languages, including Hinglish, Kanglish and Tanglish",
  "Voice notes and photos of handwritten lists",
  "Held bags, part-filled orders and udhaar balances",
  "Chat on the web, Telegram or WhatsApp",
] as const;

const OWNER_FEATURES = [
  "An AI assistant that answers from live data and asks you to confirm before it changes anything",
  "A separate Telegram bot for the owner",
  "Analytics, low stock alerts and restock drafts",
  "Purchase orders to vendors and a daily brief",
  "Import and export with Excel, Tally, Google Sheets and Khatabook files",
] as const;

const MODEL_CARDS = [
  {
    name: models.chat.split(":")[0],
    role: "Reads the order",
    note: "Pulls items and quantities out of a message and drives the owner assistant. Qwen/Qwen3.5-4B is the fallback.",
    example: "\u201C2 atta 5kg aur ek Maggi\u201D becomes two lines on the bill.",
  },
  {
    name: models.embed,
    role: "Finds the product",
    note: "Embeds your catalogue and the customer's words so spelling and language differences still match.",
    example: "\u201Cmaida\u201D finds the right flour.",
  },
  {
    name: models.rerank,
    role: "Picks the best match",
    note: "Re-ranks the candidates so the closest product comes first.",
    example: "Of five Maggi packs, the 12 pack wins.",
  },
  {
    name: models.guard,
    role: "Keeps replies safe",
    note: "Checks text before it is used or sent.",
    example: "Off-topic or unsafe text is held back.",
  },
  {
    name: models.ocr,
    role: "Reads photos",
    note: "Turns a photo of a handwritten or printed list into text.",
    example: "A chit photo becomes a list.",
  },
  {
    name: whisperFallback,
    role: "Hears voice notes",
    note: "Transcribes voice messages, including Indian languages.",
    example: "A Kannada voice note becomes an order.",
  },
] as const;

const PARTNERS = [
  {
    name: "Superlinked SIE",
    use: "Every model above runs on the Superlinked Inference Engine through @superlinked/sie-sdk. The apps show it as \u201CSIE · <model> ...\u201D while it works.",
  },
  {
    name: "Telegram",
    use: "Two bots: one for customers placing orders and one for the owner. Vendor orders can also go out on Telegram.",
  },
  {
    name: "WhatsApp Cloud API",
    use: "Customers can send lists and get replies on WhatsApp when the shop connects it.",
  },
  {
    name: "Render",
    use: "Hosts the web service and its Postgres database, which also stores product vectors.",
  },
  {
    name: "Resend",
    use: "Sends vendor order emails and owner mail when an API key is set.",
  },
  {
    name: "Shop data connectors",
    use: "Excel and CSV, Tally and Google Sheets exports, and Khatabook or OkCredit ledger import.",
  },
] as const;

export default function LandingPage() {
  return (
    <div className="bk-land">
      <header className="bk-land-nav">
        <a className="bk-land-brand" href="/">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon.svg" alt="BaatKhata logo" width={28} height={28} />
          <span>BaatKhata</span>
        </a>
        <nav aria-label="Product links">
          <a href="/counter">Counter</a>
          <a href="/owner">Owner</a>
        </nav>
      </header>

      <main>
        <section className="bk-land-hero" aria-labelledby="hero-heading">
          <p className="bk-land-eyebrow">For kirana and general stores</p>
          <h1 id="hero-heading">Your customers send a list. You get the bill and the reorder.</h1>
          <p className="bk-land-lede">
            BaatKhata reads lists in Hindi, Hinglish, voice notes and chit photos. It matches the items, checks
            your stock and holds the bag for the counter. It also tells you when to restock, and you approve
            every order.
          </p>
          <div className="bk-land-ctas">
            <a className="bk-land-btn bk-land-btn-primary" href="/counter">
              I&apos;m a customer
            </a>
            <a className="bk-land-btn bk-land-btn-quiet" href="/owner">
              I&apos;m the owner
            </a>
          </div>
        </section>

        <section className="bk-land-section" aria-labelledby="how-heading">
          <h2 id="how-heading">How it works</h2>
          <ol className="bk-land-steps">
            {STEPS.map((s, i) => (
              <li key={s.title} className="bk-land-card">
                <span className="bk-land-num" aria-hidden="true">
                  {i + 1}
                </span>
                <h3>{s.title}</h3>
                <p>{s.note}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="bk-land-section" aria-labelledby="features-heading">
          <h2 id="features-heading">What you get</h2>
          <div className="bk-land-two">
            <div className="bk-land-card">
              <h3>For customers</h3>
              <ul>
                {CUSTOMER_FEATURES.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
            <div className="bk-land-card">
              <h3>For the owner</h3>
              <ul>
                {OWNER_FEATURES.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section className="bk-land-section" aria-labelledby="models-heading">
          <h2 id="models-heading">The models behind it</h2>
          <p className="bk-land-sub">
            Each step uses a specialist model served by SIE. You will see their names in the apps as
            &ldquo;SIE · model ...&rdquo; labels while they work.
          </p>
          <ul className="bk-land-models">
            {MODEL_CARDS.map((m) => (
              <li key={m.name} className="bk-land-card bk-land-model">
                <p className="bk-land-role">{m.role}</p>
                <h3>
                  <code>{m.name}</code>
                </h3>
                <p>{m.note}</p>
                <p className="bk-land-example">{m.example}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="bk-land-section" aria-labelledby="hack-heading">
          <div className="bk-land-card bk-land-hack">
            <h2 id="hack-heading">Built for Infer-a-Thon</h2>
            <p>
              BaatKhata is our entry to Infer-a-Thon, organised by Superlinked and GeekRoom, in Track 1:
              Agentic Businesses in India. Every project in the event must use SIE, the Superlinked Inference
              Engine, and ours uses it for reading, matching, listening and checking.
            </p>
          </div>
        </section>

        <section className="bk-land-section" aria-labelledby="partners-heading">
          <h2 id="partners-heading">Partners and services</h2>
          <ul className="bk-land-partners">
            {PARTNERS.map((p) => (
              <li key={p.name} className="bk-land-card">
                <h3>{p.name}</h3>
                <p>{p.use}</p>
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="bk-land-foot">
        <p>BaatKhata · Counter and shelf help for Indian kirana shops</p>
        <p>
          <a href="/counter">Counter</a>
          <a href="/owner">Owner</a>
          <a href="https://github.com/abhiyaligar/baatkhata" rel="noopener noreferrer">
            GitHub
          </a>
          <span>MIT licence</span>
        </p>
      </footer>
    </div>
  );
}
