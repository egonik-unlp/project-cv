# CV data source

A **databank** of reconciled, validated, bilingual CV records — and any number of
**views** over it. A view is one arrangement: an industry CV, an academic one, a
one-pager. Records are the permanent part; views are cheap, and adding or
dropping one changes no record.

The source documents disagree with each other in a lot of places — different
thesis titles, different appointment end dates, a publication count that no
longer matches the publication list. Rather than pick a winner silently, this
repo records every source's claim, asks you about each disagreement once, and
remembers the answer.

```
sources/*.json ─▶ claims ─▶ conflicts ─▶ you decide ─▶ databank ─┬─▶ views/industry.json
                                             │                   ├─▶ views/academic.json
                                       decisions.json            └─▶ views/short.json
```

## Use it

```bash
npm install
npm run ui          # http://localhost:4173 — reconcile and preview
npm run build       # write out/
```

The UI has three tabs.

**Reconcile** puts one question in front of you at a time with every source's
value side by side. Click a value to take it, or type your own. The queue is
**grouped by the section of the CV each field belongs to** — `Teaching ›
Appointments`, `Background › Education` — so answering follows the document
instead of an alphabetical path list, and every question carries that
breadcrumb. Filter by kind, `1`–`9` picks a candidate, `s` skips, `j`/`k` moves.
Every answer is written to `decisions.json` immediately and can be undone.

The editor is typed: a numeric field takes a number, a structured field takes
JSON, and "Omit the field" is disabled on anything the schema requires.

**Edit** is the whole CV, field by field — not just the contested parts. Records
are listed under the section they belong to; open one and every field of it is
editable. Controls come from the schema, so each field gets the right one:
English and Spanish side by side for bilingual text, from/to/ongoing for a
period, a select for an enum, removable chips for a list of technologies or
authors. Each field shows where its value came from, and an edited one gets a
`revert` back to the source. `Add record` seeds a new one with empty required
fields.

Nothing here deletes content. Whether something is on a CV is a property of the
**view**, so each category has an `ON THIS CV` switch and each record a
`SHOWN` / `HIDDEN` one. Switching a record off adds its key to that section's
`exclude`; switching a category off takes the section out of the view. The
record stays in the databank, every other view is untouched, and both are one
click back. Only structural records — views, sections, groups — can be deleted
outright.

Editing writes the same kind of `__custom__` decision the Reconcile tab writes —
an edit and a resolved conflict are the same thing, and neither ever modifies
`sources/`. The editor works on the **full** document, private contact points
included; only Preview and the export apply the privacy filter.

**Preview** renders the selected view as an actual CV — group bands,
sections nested under them, long repetitive blocks folded — with an ES/EN
toggle, so you see the effect of each decision straight away. "Show data
quality" overlays each record's `confidence` and marks disputed ones. Anything
unresolved is listed at the top. `Write out/` regenerates the export files.

The CLI does the same job if you prefer the terminal:

```bash
npm run report      # what is still open, no prompting
npm run reconcile   # walk the open questions one at a time
```

`npm run reconcile` shows one field at a time with every source's value:

```
[4/29] theses/doctoral/title.es  conflict
  Completely different from the title sworn in the UNLP normalized CV.

  1) Desarrollo de materiales organometálicos basados en Hf y Zr con aplicaciones…
     CV edu.pdf — English industry CV
  2) Desarrollo de nanomateriales con potenciales aplicaciones como marcadores…
     Anexo 1 — CV Normalizado UNLP (Ord. 02, v5.07)

  > 1
```

`1-9` picks a source · `e` types a value by hand · `o` drops the field ·
`s` skips for now · `q` saves and quits. Answers land in `decisions.json`
fingerprinted against the values they were made about, so re-running only asks
about what is genuinely new. Change a source document later and only the fields
you touched come back for review.

| Command | What it does |
| --- | --- |
| `npm run ui` | the local app; `PORT=5000 npm run ui` to move it |
| `npm run reconcile` | conflicts, flagged fields and missing translations |
| `npm run reconcile -- --drafts` | also review text drafted for this repo |
| `npm run reconcile -- --no-translations` | skip the translation gaps |
| `npm run reconcile -- --only positions` | restrict to one collection or path |
| `npm run build` | write the export |
| `npm run build -- --include-private` | also write `out/cv.private.json` |
| `npm run typecheck` | `tsc --noEmit` |

## What comes out

| File | |
| --- | --- |
| `out/view.schema.json` | JSON Schema 2020-12 for **a CV** — describes `cv.json` and every file in `views/` |
| `out/databank.schema.json` | JSON Schema 2020-12 for **the databank** |
| `out/databank.json` | **every record**, in no particular arrangement |
| `out/views/<key>.json` | **one CV per view** — its structure, and only the records it shows |
| `out/cv.json` | the default view, so anything already reading it keeps working |
| `out/cv.ts` | the default view as a self-contained typed TS module |
| `out/provenance.json` | which source every exported field came from |
| `out/report.md` | unresolved conflicts and consistency warnings |
| `out/cv.private.json` | everything, including DNI / address / phone (opt-in) |

### Two shapes, two schemas

A databank and a CV are not the same object, so they do not share a schema:

- `databank.schema.json` describes `databank.json` — every record, plus the
  `views` / `groups` / `sections` that arrange them.
- `view.schema.json` describes `cv.json` and `views/*.json` — one view's
  structure and only the records it shows, with a `view` field naming it.

Both are generated from `src/schema.ts`, and **every file is validated against
its own schema before being written** — the projections through `ViewExport`,
the databank through `CV`. The parsed value is what gets written, so a file can
never carry a key its schema forbids.

### Generating types

The schemas are written for code generation. Every named type is a `$defs`
entry with a title and description, so generators emit real names rather than
anonymous nested structs:

```
AcademicAppointment  Award       Bilingual   Certification  ConferenceItem
Confidence           ContactPoint Course     Education      Fellowship
Link                 Metrics     PartialDate Period         Position
Profile              Publication Section     SectionGroup   SkillGroup
SummaryBlock         Supervision Thesis      View           Visibility
```

For Rust:

```sh
cargo install typify-cli
typify out/view.schema.json -o src/cv.rs
```

`Bilingual` comes out as `{ en: String, es: String }` — matching the `Text`
struct the website already has. Enums (`Visibility`, `Confidence`, and the
inline ones like a publication's `type`) become real Rust enums, `period.end`
becomes `Option<String>`, and every collection is a plain `Vec<T>` because a
projection always carries all of them, empty when the view shows none.

`src/pipeline.ts` runs the whole sources → export path in one call, and the CLI,
the server and the build all go through it — what you are asked, what the
preview shows and what gets written cannot come apart.

`src/describe.ts` turns the same Zod schema into field descriptors via
`z.toJSONSchema()`, which is what the editor builds its controls from. Add a
field to `src/schema.ts` and the right input for it appears, with the right
options and the right optionality; there are no hand-written forms.

### Privacy

Contact points carry `visibility: "public" | "private"`. DNI, home address and
phone numbers are marked private and never appear in `out/cv.json` or
`out/cv.ts` — the two files a website would consume. They only reach
`out/cv.private.json`, and only when you pass `--include-private`.

## The data model

### Databank and views

The records carry no opinion about what belongs on a CV. A **view** supplies the
running order, the headings, and which records appear:

```json
{ "key": "industry-selected", "view": "industry",
  "label": { "en": "Selected publications", "es": "Publicaciones seleccionadas" },
  "order": 2, "group": "industry-background",
  "contains": ["publications"], "limit": 3,
  "collapsed": false, "visibility": "public" }
```

Each view owns its `groups` and `sections`, so re-ordering the academic CV cannot
disturb the industry one. Within a section:

- `contains` names collections, in render order;
- `include` takes only those records — and fixes their order;
- `exclude` drops records; `limit` keeps the first N;
- `collapsed: true` folds a long block behind a count;
- `visibility: "private"` drops the section from the export entirely.

A view also declares the `language` it is meant to be read in, which sets the
preview's default, and one view is `isDefault` — the one `out/cv.json` is built
from.

Four views ship: **Industry** (default, both languages), **Academic** (Spanish,
the full UNLP/CONICET record), **Teaching** (Spanish, ordered like the Grilla de
Antecedentes itself) and **One page** (English, four sections).
`out/databank.json` holds every record regardless of view.

**New CV** in the top bar starts another one. It begins empty: the Edit tab
lists every category in the databank with a switch, and turning one on gives the
view a section for it. Creating a view copies nothing and duplicates nothing —
it is three or four records.

The schema cannot check cross-references, so the build does, per view: a section
pointing at a collection or group that does not exist is an error; `include` /
`exclude` naming a record that is not there, a collection drawn twice by one
view, a view with no sections, or records that appear in **no** view at all are
warnings.

### Language

The language model is pinned to the website (`egonik-unlp.github.io`), which
serves English at `/` and Spanish at `/es` and declares:

```rust
// src/data/projects.rs
pub struct Text { pub en: &'static str, pub es: &'static str }
impl Text { pub fn get(&self, spanish: bool) -> &'static str { … } }
```

Two languages, English first, **both always present**, no `Option` and no
fallback — the site cannot render a half-translated field. So `Bilingual` here
is `{ en, es }` with both required, and:

- a field carrying only one language is a **build error**, not a warning;
- missing translations are asked about **by default** in the CLI and the UI;
- language keys are always emitted in `en, es` order, so exports diff cleanly.

Sources still contribute one language each and complement rather than collide:
the sworn UNLP record supplies `title.es`, the drafted translations supply
`title.en`, and both survive into one object. The difference is that a gap now
stops the build instead of shipping.

A translation is fingerprinted against **the original text it was made from**.
Change which Spanish title wins and the English one reopens for review, quoting
the new original — a translation can never silently describe superseded text.

### Dates

Dates are partial ISO strings — `"2016"`, `"2016-07"`, `"2016-07-01"` — because
the sources genuinely differ in precision and inventing a day would be a lie.

### Confidence

Every record carries a `confidence`:

- `confirmed` — two or more independent documents agree on every field
- `single-source` — only one document mentions it
- `disputed` — the sources still disagree about something

## Sources

| id | document | priority |
| --- | --- | --- |
| `registro-grilla` | Grilla de Antecedentes (sworn declaration) | 4 |
| `registro-cvn` | Anexo 1 — CV Normalizado UNLP, Ord. 02 v5.07 | 3 |
| `cv-edu` | `CV edu.pdf`, English industry CV | 2 |
| `linkedin` | `lin.txt` | 1 |
| `translations-draft` | drafted here, not from any document | 0 |
| `structure` | the views themselves — `sources/00-views.json` | 5 |

`registro-jtp-2026.pdf` and `registro-adds-2026.pdf` are byte-identical in text;
both halves of that submission are modelled as separate sources because they
contradict each other in several places.

Priority is only a tie-breaker for conflicts you have not answered yet — the
build still reports every one of them as an error.

Transcription is faithful except for two deliberate normalisations, both noted
in the source files: institution names use one spelling throughout, and author
lists use `Surname, I.` form. Typos in the originals (`Biotecnlogía`, `Lagfuse`,
`01/052023`) are corrected in the data and flagged for confirmation.

## Adding to it

1. Add or edit a file in `sources/`. The shape is `SourceFile` in `src/model.ts`:
   an `id`, a `priority`, and a list of records, each with a `collection`, a
   stable `key`, and its `fields`.
2. Use the same `key` as an existing record to merge with it; use a new one to
   add a record.
3. Set `flags: { fieldName: "why this needs a look" }` to force a question even
   when nothing conflicts.
4. If it is a new collection, add it to a section's `contains` in
   `sources/00-views.json` — otherwise it lands in the databank but appears on no
   CV, and the build says so.
5. `npm run reconcile`, then `npm run build`.

Adding a field to the export means adding it to `src/schema.ts` first — the
build fails until some source supplies it.

## Known issues in the current data

`out/report.md` is regenerated on every build; these are the substantive ones as
of the first run.

- **Snappler starts `2026-11`**, which has not happened yet. Almost certainly a
  typo in `CV edu.pdf`.
- **The doctoral thesis has two unrelated titles** — organometallic Hf/Zr
  materials for photodynamic therapy (industry CV) versus luminescent
  nanomaterials against *Toxoplasma gondii* (sworn CV). Only one can be current.
- **The sworn grid declares 5 journal publications**; the annexed list has 7
  entries — 6 published or in press, 1 submitted to ACS Catalysis.
- **The doctoral fellowship** is closed in 04/2024 by the grid and still "en
  curso" in the annex.
- **`ayudante-diplomado-3` (from 01/09/2025) overlaps `jtp-2`** (until
  15/02/2026), and both are interim posts.
- **Four appointment periods disagree** between the grid and the annex, plus
  several month-vs-day precision differences.
- **The industry CV says "Chief of Practical Classes (1 year)"**; the record
  shows JTP held 2024-05→2024-09 and 2025-03→present.
- **`positions/goodbives` has no job title** in any source — the placeholder
  needs replacing.
- **Two translations are seeded in `decisions.json`**, not sourced:
  `theses/doctoral/title.en` and `appointments/ayudante-alumno-3/notes.en`. Both
  originals are still contested, so each is fingerprinted to the Spanish that
  currently wins and will reopen for review if you change it. They carry a note
  in the UI; `Undo` removes them.
- **37 fields publish drafted text** from `sources/05-translations-draft.json`.
  Now that both languages are mandatory this text ships as-is — worth a pass with
  `npm run reconcile -- --drafts`.
