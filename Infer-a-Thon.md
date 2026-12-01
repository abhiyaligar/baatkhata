# Infer-a-Thon

**Organizers:** Superlinked × GeekRoom  
**Source:** [Infer-a-Thon: Problem Statements](https://docs.google.com/document/d/1WWQrRUKV_aTIXQmEFK6JAyJlaMu_EO0FhKWhgwlS-L8/edit)

Build an agent that does a real job from start to finish. The bar is technically ambitious: an agent that reads the messy stuff people actually send, makes a decision, does the work, and shows that it got it right. A chatbot with a clever prompt will not get far.

Every project must use **SIE** (Superlinked Inference Engine). There is no minimum number of models or capabilities. SIE offers specialist models for speech, OCR, extraction, classification, reranking, and guardrails.

- Use **SIE Serverless**, or run SIE yourself from the open-source repository.
- You can also bring the frontier LLM you like best.
- Mentors and the team will assist while you build, if needed.
- Superlinked can reuse the best projects as examples at its events in the US and India.

**SIE cookbook:** see the Superlinked cookbook to get started.

## Credits

- **SIE:** Sign up at [console.superlinked.com](https://console.superlinked.com) for **$20** in SIE Serverless credits to start. If your team passes the first round and wants an additional **$500**, file a grant request on the console’s Usage page. You do not need to file that request before you start building.
- **Kiro IDE:** **$20** in Kiro IDE credits for participants. A short RSVP form is shared after December 3 and stays open until December 5. After progress is checked, credits are emailed. Everyone who submits the form gets them, so use the email address where you want the credits.

## Timeline

| When | What |
| --- | --- |
| Until December 7 | Build and submit. **December 7 is the submission deadline.** |
| After December 7 | Teams are shortlisted. |
| December 12 | Mentoring round for shortlisted teams. |
| December 20 | Final judging. Five teams from each track are selected for it. |

## How to pick what to build

Each track has one open problem statement, two examples, and a list of other ideas. The examples show how far the organizers want you to go. You do not have to pick one.

- **Bring your own workflow.** The best projects usually come from people who deal with the problem every day at work.
- **Or build one of the examples.** That is allowed, but expect to be compared directly with other teams that picked the same one.

Within a track, every project is scored the same way, whether it is an example or your own idea.

### README opener (required)

Start the README with these four lines. This is how judges compare very different projects.

- **Workflow:** whose job is this, and how is it done today?
- **Input:** what comes in, and in what form?
- **Action:** what does your agent produce or change?
- **Proof:** how do you show it got it right?

## Code and licensing

Superlinked can reuse the best projects as examples. That includes the code, the demo, and the project showcase.

1. Keep the repository **public**.
2. Add an **Apache 2.0** or **MIT** licence. In the GitHub repo: Add file → Create new file → name it `LICENSE` → Choose a license template → select either licence → fill in the details → commit. See [GitHub’s licensing guide](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository).
3. Add this line to the README: `Superlinked has permission to republish this project as an example.`

If you have concerns, reach out to the organizers.

## The two tracks

| Track | Problem statement | Examples |
| --- | --- | --- |
| 1. Agentic Businesses in India | Take what comes in over WhatsApp, phone, and paper, in mixed languages, and turn it into a finished transaction | B2B: WhatsApp order desk · B2C: Health insurance claim agent |
| 2. Agentic Engineering | Do real engineering work end to end using SIE, and prove it worked | Build: Code migration agent · Run: SRE incident agent |

---

## Track 1: Agentic Businesses in India

Most workflow software expects a clean form, in one language, with an API on the other end. In India, what actually comes in is a voice note, a photo of a handwritten list, or a long WhatsApp thread, and the rules live in someone’s head. Building an agent for that is harder, and that is why it is interesting.

### Problem statement

Pick a workflow that runs over WhatsApp, phone calls, and paper, in more than one language, where money, rules, and relationships matter. It can be B2B or B2C. Build an agent that takes what comes in and turns it into a finished transaction, or one that is ready for a person to approve, without anyone retyping anything.

Mock APIs and synthetic data are fine. The agent is judged first. Hooking it up to something real counts in your favour.

### Your agent must

- Use SIE. There is no minimum number of models or capabilities.
- Read what people actually send: at least **three input formats** (for example text, voice, photo, PDF, a bank or UPI export) and **two languages**.
- Pull out structured records: typed fields such as amounts, dates, and item codes, not a paragraph of text.
- Match messy names and references to the right entry in a catalogue, ledger, policy, or customer list, and show how confident it is. If it cannot find a match, it says so instead of picking one.
- Make the call using the rules and history that apply to the workflow (credit, stock, policy terms, past payments), and explain why.
- Reply in the other person’s language. A guard model checks every message before it goes out. Anything that commits money waits for a person to approve it.
- Produce structured JSON along with the messages it sends.

### Your demo must show

- Five cases across three input formats and two languages
- One messy reference matched correctly
- One unclear case where the agent asks instead of guessing
- One case it holds back because of a rule
- The final output and messages

Name the closest product anywhere in the world, and what your agent handles that it does not.

### Examples

The organizers would rather you pick your own workflow. These two show the expected depth.

**B2B: WhatsApp order desk.** A distributor gets 100+ orders a day as Hinglish texts, Marathi voice notes, photos of handwritten chits, and PDF purchase orders. The agent matches “Maggi 12 wala box” to an item code, checks stock and credit, accepts, partly fills, or holds the order, and confirms in the buyer’s language.

**B2C: Health insurance claim agent.** A family has photographed hospital bills, a discharge summary, and a 40-page policy with room-rent caps and sub-limits. The agent matches each line item to the clause that covers or excludes it, flags missing documents before filing, and explains insurer queries to the family in their language.

### Other ideas

- **Manufacturing:** ERP for an MSME from WhatsApp orders · PO-to-delivery tracker across dispatch notes and e-way bills · comparing supplier quotes that arrive as PDF, Excel, and WhatsApp messages · shop-floor issues logged by voice and matched to past fixes
- **Finance:** three-way match of PO, GRN, and GST invoice · receivables reconciliation and follow-ups · invoice photos to a GST-ready ledger · UPI history to underwritable cash flow
- **Consumer:** quick-commerce search that understands “atta 5kg” · a seller’s photo and voice note to a catalogue listing · voice support in Hindi, Tamil, or Kannada · rent, school-fee, or refund disputes

**SIE capabilities you might use:** audio transcription, document to markdown, image understanding, structured extraction, embeddings and reranking, decide, classify, translation, and guard. Check model availability and language support before you build.

---

## Track 2: Agentic Engineering

The frontier LLM can do the planning and reasoning. SIE offers small, fast, low-cost models for the work around it: finding the right code or runbook, sorting issues and alerts, pulling the error out of a log, and checking what the agent is about to run before it runs it.

### Problem statement

Pick a real engineering job, such as writing or migrating code, reviewing pull requests, testing, fixing CI, or being on call. Build an agent that uses SIE, does the job end to end, and shows that it worked. Retrieval is one option. You do not have to use it.

### Your agent must

- Work on something real: a repository of **50,000+ lines**, a running system (for example a local kind or minikube cluster), or real history (pull requests, CI runs, issues). A toy repository with three files will not tell anyone much.
- Use SIE. There is no minimum number of models or capabilities. Options include retrieval, reranking, classification, extraction, guard, clustering built on SIE embeddings, image understanding, and transcription.
- Do things through tools: MCP or tool calls to search, edit, run tests, patch, or open a pull request.
- Check its own work: the tests pass, the build is green, or the pod is healthy. “The model said it’s fixed” does not count as proof.
- Not break anything: list what the agent is allowed to do, have a person approve before it changes a system or a shared branch, block destructive actions, and keep a log of what it did.

### Your demo must show

- Three real cases end to end
- How the agent checked each one
- A number you measured (for example with and without your SIE models, pass rate, triage accuracy, or tokens or time to diagnosis)
- One unsafe action blocked, or one case where the agent says it is not sure

### Examples

The organizers would rather you pick your own job. These two show the expected depth.

**Build: Code migration agent.** Port a real module, for example Java to Rust, COBOL to Java, or Python 2 to 3. The agent works out what each function does and its signature, finds its callers and any types and functions already migrated, and sorts the functions by difficulty, using SIE where it helps. It writes tests that capture the current behaviour first, then ports one function at a time and does not move on until the tests pass. Then compare compile rate, pass rate, and tokens with and without that context.

**Run: SRE incident agent.** On a local cluster with a small app, the agent groups the alerts and works out what kind of failure it is (CrashLoopBackOff, OOMKilled, bad probe, or stuck rollout). It pulls out the error line, the limits, and the last change, points to the matching runbook or past incident, and proposes a patch that a person approves. Break three things live, get a healthy service at the end of each, and show the agent refusing one destructive action.

### Other ideas

- **Build:** ticket-to-PR pipeline with review · framework upgrades across many repositories, sorted by breaking-change risk · an MCP context engine for a large codebase · guardrails that check a coding agent’s tool calls before they run · a screenshot bug report turned into a failing test and a fix
- **Run:** alert and ticket triage before anyone is paged · incident copilot over runbooks and postmortems · unstructured logs to a queryable schema · an on-call voice call turned into an incident timeline · flaky-test triage across CI history

**SIE capabilities you might use:** sparse and dense embeddings, reranking, classify, structured extraction, decide, guard, image understanding, audio transcription, and SIE’s MCP server. Check model availability and which tools work with your setup before you build.
