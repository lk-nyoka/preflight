# Preflight

**Your privacy policy, enforced before build, in Jira.**

When a work item proposes a change to how your organisation collects, uses, stores, shares or retains personal
information, Preflight holds it at two points:

1. **Review before build:** moving it to *In Progress* is refused until the team has answered your privacy review
   questions and a named approver (your Information Officer) has signed off. Every rule in the starter pack needs
   that sign-off.
2. **Evidence before Done:** moving it to *Done* is refused until the ship-time evidence (for example the updated
   privacy notice) is recorded.

It ships with an editable starter rule pack inspired by selected themes in South Africa's Protection of Personal
Information Act (POPIA). It is not a complete POPIA assessment. Preflight enforces **your organisation's own review
process**; it does not determine legal compliance and is not legal advice.

> Scanners find personal data after it is already in Jira. Checklist apps block Done until someone ticks boxes.
> Preflight decides *which* review a change needs from what the ticket says, puts it **before** the work is built,
> lets only your named approver sign off, and keeps an append-only record of every decision.

Built on Atlassian Forge for Codegeist 2026.

## Known limits

Worth knowing before you judge it on the wrong thing:

- **It is not a vulnerability scanner.** It governs the decision to collect, keep and share personal data, not the
  implementation that then leaks it. A bug that exposes data a review had properly approved is outside its scope.
- **It does not read your code or your database**, only the work item's words and the answers people give. A change
  shipped without a work item is out of reach.
- **The audit log is append-only through the app, not immutable.** No code path edits or deletes a past event,
  with one audited exception: when Atlassian reports an account closed, its ID is replaced with `closed-account`
  everywhere, audit history included, as Atlassian's privacy rules require. Uninstalling the app or deploying
  different code can also remove app storage. The events are not hash-chained, so a missing event is not detectable.
- **The declaration step is off by default** (`requireDeclaration: false`), so the cover for the matcher's
  missed third is opt-in. It is deliberately left off by `Load demo` too, because switching it on would hold
  work that the demo video and the judges' instructions show moving.
- **A lapsed lock is narrowed, not closed.** A writer checks it still holds its ten-second lease immediately
  before committing, which catches a function that overran. Two races remain: check and write are not one
  operation, and the takeover path reads a stale lock and then deletes it, so a new holder's lock could be
  removed in between. A fencing token carried in the record is the proper fix and is not built.
- **A missing audit event is detectable, not prevented.** Every committed change increments a sequence number
  on the record and stamps the same number on its event, so `auditGaps()` reports any number that was saved
  without its event. The two writes are still not atomic. Past 5,000 events on one work item the answer becomes
  "cannot tell" rather than a false alarm. Detecting a missing event is not the same as proving the history is
  whole: the events are not hash-chained, and deleting the app's storage removes all of it.
- **Separation of duties is off by default**, so a named approver can be the reporter or the assignee, and an
  approver may also hold Jira admin rights. What is enforced once approvers are named is that an admin who is not
  an approver cannot approve, cannot add themselves, and cannot change an active rule without an approver deciding.
- **Keyword matching misses wording.** Blind-test recall was 63-70% (see the blind-test table under [Trust model](#trust-model)),
  which is why there is also a Yes / No / Unsure declaration step rather than relying on the matcher alone.
- **The starter packs are not a legal assessment**, just a seven-rule starting point for an Information Officer or
  DPO to adapt.
- **Company-managed spaces are what has been verified.** Team-managed is declared but untested.
- **Attaching the gates is manual**, because Forge has no API for it. The coverage check reports where they are
  missing; it cannot add them.

---

## What it does

| Surface | What happens |
|---|---|
| **Issue panel** | "Start work" and "Close" status, a next-step box that says exactly what to do and who approves, each matching rule with its clause and the phrase that triggered it, questions grouped *Before work starts* / *Before Done*, Rovo drafts to confirm or discard, and the audit history. |
| **Two workflow validators** | `Preflight: privacy review before build` (attach to the transition into In Progress) and `Preflight: privacy evidence before Done` (into Done). Verified on company-managed spaces; declared for team-managed too, but not yet verified there. The refusal message names what is missing and who approves. |
| **Preflight reviews (global page)** | The approver's inbox: work that got past a gate with its review open, work waiting for approval, work waiting on the team, exceptions with their expiry, and proposed rule changes with a full diff. Filtered to work items the viewer can see. Approval itself happens on the work item, where the answers are. |
| **Rovo agent** | Explains why a rule matched, drafts answers with the developer (saved as **drafts** that a person must confirm), requests approval, records "yes/unsure" declarations, flags missed rules, and for admins turns a privacy policy page into **draft** rules with examples. |
| **MCP tools** | `rovo:mcp` exposes `preflight-check-issue` and `preflight-list-rules` (read-only) and `preflight-request-approval` (rate-limited) so coding agents can check a ticket before writing code.¹ |
| **Admin page** | Setup (demo loader, how to attach the gates, workflow coverage check, gate activity), a structured rule editor with must-match / must-not-match examples, a *Test a rule* sandbox, settings and the admin audit log. |
| **JQL** | `preflightStatus = blocked`, `preflightBuild = blocked`, `preflightAwaitingApproval = yes`, `preflightOpen > 0` (a search projection only; see below). |

¹ `rovo:mcp` is a Forge Preview feature. External MCP clients reach the tools only after an org admin enables external
MCP access for the installation.

## Trust model

**No generative AI in the enforcement path.** Both validators re-run a deterministic rules engine
(`src/engine/evaluate.js`) on the live work item and the stored evidence. Every result is explainable (matched phrase
plus redacted snippet). The same engine powers the panel, Rovo actions and MCP tools, so they can never disagree.

**Matching.** Phrases match whole words, ignore case and plurals ("ID numbers" matches "id number"). Context triggers
make ambiguous words count only alongside a companion word ("GPS" only with "track", "driver", "employee" and so on;
"salary" only with "employee", "store", "export" and so on). Excludes remove Jira idioms such as "race condition",
"child issue", "health check endpoint", "device fingerprint" and "minor version". Every rule carries must-match and
must-not-match examples, checked in tests and every time an admin saves the rule. A regression corpus
(`test/corpus.test.js`) of about 245 realistic tickets guards the pack.

How well it matches, measured honestly. Three times, a reviewer who had not seen the rules wrote a fresh set of
ticket titles before running them:

| Round | Privacy tickets caught | Everyday tickets wrongly flagged |
|---|---|---|
| 1 | 17 of 25 (68%) | 0 of 25 |
| 2 | 19 of 30 (63%) | 1 of 30 |
| 3 | 28 of 40 (70%) | 1 of 40 |

After each round the misses were fixed (round 2 and 3 titles are now in the corpus and all pass), but the blind
numbers above are the fair estimate for wording no one has seen yet. Pooled, that is 64 of 95 privacy titles caught
(67%) and 2 of 95 everyday titles wrongly flagged. Recall did not improve across the rounds (68%, 63%, 70%), so treat
roughly two in three as a ceiling for keyword matching rather than a figure that climbs with the pack. That is why
keyword matching is only the first net. The panel offers *Add a rule*, and a declaration step can ask "Does this
change affect personal information? Yes / No / Unsure" on work no rule matched. **That step is off by default**
(`requireDeclaration: false`): until an admin turns it on, unmatched work is not held, so the missed third is not
covered. Anyone can answer "No"; only lowering someone else's answer needs an approver.

**Matches are sticky.** Once a rule matches, rewording the ticket does not remove it. Preflight also checks the
summary and description carried by the create and edit events and the wording seen when someone tries to start work,
so text that was live for only a few seconds still counts, including new phrases for a rule that already matched (they
widen what the approval must cover). Labels that were added and removed between checks are not remembered. Only an approver can dismiss a match, with a reason of at least 10
characters, and a dismissal covers only the phrases it was given for. Limitation: a *cloned* work item starts with no
history, so it is judged on its own wording.

**Roles**

| Role | Can |
|---|---|
| Anyone who can see the work item | Answer questions, confirm Rovo drafts, request approval, add a rule, declare Yes / Unsure / No. Lowering a declaration that someone else raised (Yes → Unsure → No, in one step or several) needs an approver |
| Rovo agent | Explain, propose drafts, request approval, declare *yes* or *unsure*, flag a rule, draft rules (admins). **Never**: approve, dismiss, grant exceptions, activate rules, declare *no*, or make a draft count |
| Named approver | Approve, dismiss with a reason, grant an exception (max 90 days), change the approver list and settings, decide proposed rule changes (not their own), cancel a reset |
| Jira admin | Install and configure. In **small-team mode** (no named approvers) also approves and edits rules directly. Once approvers are named: edits, activation and deactivation of active rules become *proposals*; can strengthen settings but not weaken them; cannot approve or add themselves as approver; can request a break-glass reset (below) |

**Every starter rule needs a named approver's sign-off before work starts.** The answers are the team's; the approval
is the Information Officer's (or, in small-team mode, a Jira admin's). A custom rule without an approval step shows a
warning in the editor. Optional **separation of duties** stops the reporter,
the assignee and anyone who answered the questions from approving.

**Answers must be real answers.** Obvious placeholders ("TBD", "I don't know yet", "we'll do this later"), keyboard
filler and repeated words are rejected, and a retention answer must say when the data goes (a period or the event that ends it). This
raises the floor; it cannot judge whether an answer is *true*, which is the approver's job.

**When an approval goes stale:** an answer it covered (any *before work starts* answer) changes; the work item's own
summary or description is edited, even when the same phrase still matches and no answer moved; an edit to the rule
takes effect, including one that was proposed before the approval was given; or the work item starts mentioning
something the approver did not see. Adding *before Done* evidence does not affect approval. An approver signs off on
a described change, so the approval records a fingerprint of the words they were shown. That fingerprint is a
128-bit edit detector, not a cryptographic hash: it puts a crafted collision out of casual reach, and SHA-256 is
what it should become once `node:crypto` is confirmed on the Forge runtime.

**Exceptions** are time-limited (at most 90 days) and cover only the rules that were open, and the wording they
matched, when the exception was granted. New rules or new wording are not waived.

**Governing the rules.** With approvers named, a change to an active rule by a Jira admin who is not an approver waits
in the approver's inbox as a proposal (an approver's own changes apply directly and are audited). The approver sees every field that changed, with anything that makes the rule match less or ask for less
(removed phrases, new excludes, removed labels, loosened context, added options, lowered word counts, removed or
moved requirements) listed first as *weakens*, the rule's examples re-run against the new version, and the full rule
after the change. Bulk actions cannot switch enforcement off: the starter pack can only be restored as drafts while
none of its rules is active.

**Break-glass reset** (for when the Information Officer has left): a Jira admin who is not an approver can request a
reset to small-team mode. A **second** Jira admin must confirm it, it takes effect 72 hours after the request, any
approver can cancel it (they see it in the inbox and on every Preflight panel), and for 30 days afterwards the admin
who asked cannot approve work, weaken a control or name the new approvers.

**Bypass detection.** Validators only run on the transitions they are attached to. Work can still get past a gate by
being moved from another project, changing work type, or moving through a workflow without the gate. Preflight checks
every created or updated work item, and the open inbox daily: anything *In Progress* or *Done* whose matching review is
incomplete is recorded in the audit log, announced in a comment that mentions the approvers, shown on the panel, and
listed in the inbox under *Past a gate with the review open*.

**Write-once audit.** Every answer, draft, approval, dismissal, exception, declaration, rule change, setting change,
bypass and gate failure is its own key written with `FAIL_IF_EXISTS`. Preflight never edits or deletes an audit event,
with one exception the law requires: when Atlassian reports that an account is closed, its ID is replaced by
`closed-account` everywhere, the audit history, Rovo drafts and approver-list history included (see *Personal data reporting*). Answer values are not copied into audit events. Free-text reasons (dismissals, exceptions, approval
notes, reset reasons) are kept with e-mail addresses and digit runs removed, and the UI asks people not to include
personal details; names or addresses typed into a reason would be kept. "Write-once" is a property of Preflight's code:
uninstalling the app, or deploying different code, can still remove app storage.

**Personal data reporting.** Preflight stores Atlassian account IDs (who answered, approved, declared or changed a
rule; the named approvers). Once a week it reports them to Atlassian's personal data reporting API, as Atlassian's user
privacy guidelines require, and anonymises every account Atlassian reports as closed. It stores no names, e-mails or
avatars; those are shown live from Jira.

**Concurrency.** Record updates run under a per-work-item lock (a `FAIL_IF_EXISTS` key with a 10-second TTL and its own
deadline, so a crashed holder's lock is taken over even if storage does not expire it).

**Data minimisation.** E-mail addresses and digit runs of seven or more (ID, phone, account numbers) are removed from
snippets shown in the panel, comments, the inbox, Rovo and MCP. Names and street addresses are not detected. Evidence
is deleted when its work item is deleted (the audit history is kept). Preflight sends nothing outside Atlassian. Rovo
itself can read the work item it is opened on; redaction limits what Preflight's actions add, not what Rovo can see.

**Failure behaviour (fail closed by default).** If Preflight cannot evaluate a work item, the transition is held with a
clear message and the failure is audited. Switching to fail-open is a weakening change: with approvers named only an
approver can make it.

**Evidence is protected from routine tampering.** Evidence, approvals and exceptions live in Preflight's app storage
and are written only through permission-checked server-side functions. The indexed `preflight` issue property is a
projection for JQL and dashboards; the gates never read it, and anyone who can edit an issue could overwrite it, so
do not use it as evidence. *Before Done* link requirements accept any https link a person enters: Preflight records
who claimed the evidence and when; it does not check the page.

**Coverage.** *Check workflow coverage* lists the transitions into In Progress and Done statuses in the workflows
Jira's workflow search returns, and whether the matching gate is attached. Team-managed project workflows may not be
returned by that API, so check those by hand. Bypass detection (above) is the safety net for whatever coverage misses.

**Verified on live Jira sites (November 2026).** On a company-managed space: both workflow validators (the refusal
message, then the move once the review is complete), the Done gate, sticky matches after rewording, the workflow
coverage check, `nodejs24.x`, and the admin page, panel and inbox. On a Forge demo site with Rovo: the agent's check
and draft actions, including the acting user's identity (`context.principal`), with the draft confirmed by a person in
the panel and recorded as "via Rovo" in the audit history.

**Not yet exercised live:** team-managed spaces (use a company-managed space), the MCP tools (`rovo:mcp` is Preview
and needs an org admin to enable external MCP access), the weekly personal-data report, and lock expiry under real
contention. These are covered by tests with Jira faked; see `docs/DEPLOY.md`.

---

## Run it yourself

*For people building from the repo. Judges should use the installation link and [`docs/JUDGES.md`](docs/JUDGES.md).*

Requirements: Node.js 22.23.4+ or 24.22.1+ (Forge CLI requirement), an
[Atlassian developer site](https://go.atlassian.com/cloud-dev) (free) with Jira, and Rovo enabled for the agent.

```bash
npm install -g @forge/cli
forge login                 # uses an Atlassian API token
cd preflight
npm install
forge register              # run ONCE: creates your app and writes app.id into manifest.yml
forge deploy
forge install --product jira --site <your-site>.atlassian.net
```

Then: **Jira settings → Apps → Preflight → Setup → Load demo**, attach both gates, and drag *Add SA ID number field to
customer signup* to In Progress.

`npm test` runs 89 tests: the engine, the matcher regression corpus (including all three blind-test sets), end-to-end
flows with Jira and storage faked (two-stage gating, stale approvals, sticky matches, drafts that don't count,
governance of approvers and active rules, append-only audit, locks, exception expiry, rate limiting, fail-closed,
deletion, coverage), and regression tests for the holes found by the independent audits (`test/exploits.test.js`). They do not replace testing real transitions on a developer site.

Sharing with judges: `forge deploy -e production`, then create an installation link in the
[Developer Console](https://developer.atlassian.com/console/myapps/) (*Distribution → Start sharing*).

**Running costs:** Forge compute and storage stay within the free monthly allowances at hackathon scale; heavy use can
exceed them. Preflight makes no Forge LLM calls. Rovo usage is billed to the customer's Rovo plan.

---

## Project layout

```
manifest.yml               modules, functions, scopes
src/engine/evaluate.js     pure rules engine: stemming, context triggers, stages, approvals, declarations
src/rulepacks/popia.js     POPIA-inspired starter pack (with examples) and demo work items
src/rulepacks/gdpr.js      GDPR-inspired starter pack built on the same vocabulary
src/privacy.js             weekly personal data reporting and closed-account anonymisation
src/rules.js               rule validation shared by the editor and Rovo drafts
src/governance.js          approver list, rule-change proposals with full diffs, settings, break-glass reset
src/service.js             answers, drafts, approvals, exceptions, declarations, sticky matches, bypass detection, indexes
src/store.js               Forge KVS: records, append-only audit, locks, inbox queue, gate heartbeat
src/jira.js                Jira REST helpers and workflow coverage
src/backend.js             validators, triggers, Rovo actions / MCP tools
src/resolvers/*.js         issue panel, admin page and reviews inbox resolvers
src/frontend/*.jsx         UI Kit panel, admin page and inbox
test/                      node:test suites (engine, corpus, flows, exploits, GDPR pack)
docs/                      judge guide, deploy guide, Devpost draft, demo script, audit prompt
```

## Starter packs: POPIA and GDPR

Preflight ships two editable starter packs with seven rules each. An admin picks one at **Setup → Load demo**, or
activates both for a group that operates in South Africa and the EU.

**POPIA (South Africa).** s1 (personal information includes identifying numbers, contact details, location),
s10 minimality, s11 lawful basis, s13 specific purpose, s14 retention, s18 notification, s19 security safeguards,
s26–27 special personal information, s34–35 children, s69 electronic direct marketing, s72 transfers outside South
Africa.

**GDPR (EU / EEA).** Art 5 principles, Art 6 lawful bases, Art 8 children, Art 9–10 special categories and criminal
data, Art 13 information, Art 21 objection to marketing with ePrivacy Art 13, Art 28 processors, Art 32 security,
Art 35 DPIA, Art 44–49 transfers, Art 87 national identifiers. It shares POPIA's detection vocabulary, plus EU
identifiers, with one real difference: hosting inside the EEA (Ireland, Frankfurt) is not a transfer, while hosting in
the US, India or South Africa is.

These are starter review rules, not legal advice. Have your Information Officer, DPO or privacy counsel review and adapt
them before activating.

## License

MIT
