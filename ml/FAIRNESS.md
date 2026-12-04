# Fairness and legality

Written against what this pipeline actually does, on the corpus it actually has.
Where a concern is theoretical here, it says so; where it is live, it says that
too.

The governing fact: **the system's outputs can put a person at a checkpoint
under suspicion.** Everything below follows from taking that seriously rather
than from a template.

---

## 1. What is served, and what that limits

Only Task A ships, and only as an evaluated baseline
(`baseline_district_history`). It produces one number per **district** per
**week**. It names no person, no address, no time of day, and no vehicle.

Tasks B (reappearance in a later case) and C (escalation of a community report)
are the two that would score a *named individual*, and neither ships — see
`RESULTS.md` §3 and §4. Task C has no label at all: zero positives under all
four definitions the schema supports. That is the correct place for it to stop.

This scoping is the single largest fairness control in the package. A
district-level advisory can misdirect a patrol; an individual-level risk score
can follow a person through every checkpoint they pass for years.

---

## 2. Features that risk proxying for something they should not

### District identity — excluded

The obvious feature for Task A is a one-hot per district. It is excluded.

Recorded incidents measure **where officers, cameras and village leaders are**
at least as much as they measure where offences occur. Kigali's three districts
have far denser reporting infrastructure than Nyaruguru or Rutsiro. A one-hot
district lets a model memorise "Kigali is dangerous", which is substantially a
statement about surveillance coverage, and one that would then justify sending
more officers to Kigali, generating more recorded incidents, and confirming
itself. That feedback loop is the central documented failure of predictive
policing systems elsewhere, and it does not require anyone to intend it.

What is used instead is `hist_rate` — the district's **own observed history**,
shrunk toward the national rate where evidence is thin. It carries the same
information in a form that updates when coverage changes rather than being
frozen into a coefficient. This mitigates the loop; it does not break it. The
served output still ranks the three Kigali districts at or near the top
(Nyarugenge 26%, Kicukiro 25%, Gasabo 20% in the current run), and a reader
should treat that as partly a fact about reporting.

**Unresolved, and the honest statement of it:** counts are not normalised by
population. Nyarugenge has both more people and more police than Nyaruguru, so
a per-capita rate could reverse the ranking. The fix is district population
from NISR (`data/DATA_SOURCES.md` [E1]) — small, static, and the highest-value
external acquisition on the list. Until then, **every district ranking in this
system is a ranking of raw counts, and Kigali's position at the top is partly an
artefact of density.**

### Ethnicity — never collected, and that must stay true

The register holds no ethnicity field, and none is derived. In the Rwandan
context this is not a routine data-protection point: any system that
reconstructed ethnic classification, even implicitly through a geographic or
name-based proxy, would be intolerable regardless of accuracy.

Two consequences enforced here:

- **Names never leave the database.** `data/extract.py` does not request them,
  the deny-list rejects any column matching `name`, and the cell-level regex
  scan catches them in a field nobody renamed. Rwandan naming carries regional
  and family information, so a name-derived feature is a proxy waiting to
  happen.
- **Geography is used at district level only**, never at cell or village level,
  where population composition is far more homogeneous and a "hotspot" could
  effectively identify a community.

### Poverty — the live proxy risk

Nothing here is labelled "income", but several features correlate with it:

- **Incident type.** `THEFT`, `PROPERTY_DAMAGE` and `DRUG_DEALING` are
  concentrated in poorer areas partly because of what gets reported and policed
  there, not only because of what happens.
- **Reporting channel.** `community_threat_records` come from village leaders.
  Areas with more active local administration generate more reports, and that
  is a governance variable, not a crime variable.
- **Prior custody** (Task B, not shipped) is strongly confounded with the
  ability to afford legal representation and bail.

None of these are removable without removing the task. They are stated so a
reviewer can weigh them, and they are a reason the served output is framed as
"where to look" rather than "where crime is".

### Protected attributes in Task B — excluded from features, kept for audit

`gender` and `nationality` are excluded from the Task B feature set and retained
only to audit the model's behaviour across groups. A model that raises a
person's reoffending score because of their sex is not one this system should
serve, whatever it does to average precision. (`nationality` is constant — RWA —
across all 99 subjects in this corpus, so it carries no signal regardless.)

### The officer-assigned threat level

`threat_level` (1–5) is a **human judgement**, used as a Task B feature and as
that task's strongest baseline. Any bias in how officers assign it is inherited
wholesale, and a model fitted to it would launder a subjective rating into an
apparently objective score.

Worth noting from `RESULTS.md` §3: on this corpus the officer's rating
**outperforms every model** (AP 0.667 vs 0.600). That is a reason not to deploy
a model, and equally a reason to audit the rating itself — it is currently doing
the work, unexamined.

---

## 3. Where a prediction is drawn on the map

Predictions are placed at the **district administrative centre**, from a static
reference table, never at the empirical centroid of observed incidents.

This is a deliberate privacy decision, not a convenience. Most districts have
one or two community reports in the entire corpus, and a community report is
filed *about a person, at their location*. A "hotspot" circle drawn at the
centroid of two reports with a 2 km radius is, in practice, a circle around
somebody's home — published to every officer with panel access, with a risk
level attached. The served radius is fixed at 15 km for the same reason.

The snapshot degrades coordinates to 2 decimal places (~1.1 km) before they ever
reach `ml/data`, which is already coarser than the district the models use.

---

## 4. Two things the pipeline could learn that it must not

**Kwibuka.** Rwanda's genocide commemoration period (7–13 April and the
following 100 days) plausibly shows different incident patterns. A seasonal
feature would pick that up, and the system would then surface "elevated risk"
during commemoration — to officers, at checkpoints. Even if statistically
correct, that output is a serious harm and would be read as a claim about the
population it names. Calendar features are currently all rejected for lack of a
full annual cycle (`features/temporal.py`), which means **this has not yet had
to be decided on its merits**. When the corpus reaches a year, it must be. The
default should be exclusion.

**Reporting outages as risk.** Documented in `RESULTS.md` §1: the best model's
apparent advantage came almost entirely from correctly predicting "nothing,
anywhere" across five weeks in which the register received no data. A model
rewarded for that learns to track administrative failures and present them as
crime forecasts. The ship rule now tests the gain only over weeks whose label
varies.

---

## 5. What a false positive costs

**Task A (shipped).** A district is ranked high and receives more patrol
attention than the evidence warrants. The direct cost is misallocated officers.
The indirect cost is the feedback loop in §2: more presence produces more
recorded incidents, which raises the district's `hist_rate`, which raises its
ranking. At a 12% base rate, **most high-ranked districts will see nothing
recorded** — the served explanation says so explicitly rather than leaving the
percentage to imply otherwise.

**Task B (not shipped).** A person is flagged as likely to reoffend on the basis
of one prior case. Consequences: heightened scrutiny at checkpoints, weight in a
bail or charging decision, an entry that follows them. Measured discrimination
is AUC 0.575 — near chance. Deploying that would mean subjecting people to
lasting consequences on a coin flip dressed as an assessment.

**Task C (not shipped, no label).** A named person is scored as likely to
escalate on the strength of a neighbour's report — before any case exists,
before any finding. A community report is an *allegation*. Attaching a
predictive risk score to an allegation, and showing it at a checkpoint, converts
an accusation into an official assessment. There is no evidence base here
whatsoever: zero positive outcomes across 40 reports.

---

## 6. Legality and the advisory framing

- **Advisory, never a determination.** Every served explanation states that the
  output is advisory, district-level, and "not a determination about any
  person". The panel repeats it under every prediction and adds that it "does
  not by itself justify a stop, a search or a detention". Enforced by
  `tests/test_serving_contract.py::test_explanation_is_advisory`.
- **Contestable.** Every prediction carries model version, confidence,
  contributing factors and data window. A person or officer who wants to know
  why a district was ranked can see the reasons, and each reason names a
  quantity checkable against the register.
- **No fabricated confidence.** The panel previously displayed "Model Accuracy:
  70%" on every run, from a hardcoded default over an empty feedback table
  (`RESULTS.md` §5). Accuracy is now shown as measured, with its sample size, or
  as "not yet measured".
- **Unevaluated output is labelled.** Legacy heuristic rows render as
  "Unattributed prediction" with a note that its measured discrimination is near
  chance. Silence would read as endorsement.
- **Purpose limitation.** The snapshot is restricted to fields the three tasks
  need, gitignored, and carries a `DEIDENTIFICATION.txt` stating what remains
  sensitive — surrogate keys support linkage *within* the snapshot, and anyone
  holding both the salt and the register can re-identify.
- **Data minimisation.** Investigation reports are the richest text in the
  register and the obvious thing to mine. They are excluded wholesale rather
  than filtered, because they contain victim and witness names.

---

## 7. Review triggers

Re-read this document, and re-run the audit, when any of these happen:

1. **A learned model is proposed for deployment.** Everything above is written
   against a transparent baseline whose score is one interpretable quantity.
2. **The corpus reaches one year**, at which point calendar features become
   estimable and the Kwibuka question in §4 must be decided explicitly.
3. **Task B or C becomes evaluable.** Both score individuals; neither should
   ship on metrics alone.
4. **Population normalisation is added.** It will change district rankings, and
   the direction of that change is itself a finding worth publishing.
5. **The spatial unit is refined below district.** Sector- or cell-level
   predictions re-open every re-identification concern in §3.
