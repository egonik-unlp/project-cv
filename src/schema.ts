/**
 * The CV data structure specification.
 *
 * This file is the single source of truth for the shape of the exported data.
 * `npm run build` derives two JSON Schemas from it — `out/databank.schema.json`
 * for every record, `out/view.schema.json` for one CV — and validates each
 * output against its own before writing, so spec and instance cannot drift.
 *
 * Conventions
 * -----------
 * - Free text that exists in more than one language is a `Bilingual` object.
 * - Dates are partial ISO strings: "YYYY", "YYYY-MM" or "YYYY-MM-DD". Precision
 *   is preserved rather than invented; the sources genuinely differ in it.
 * - Anything that should never reach a public website carries `visibility:
 *   "private"` and is stripped from `out/cv.json`.
 */

import { z } from "zod";

/* -------------------------------------------------------------------------- */
/*  Primitives                                                                 */
/* -------------------------------------------------------------------------- */

/** Partial ISO 8601 date: year, year-month, or full date. */
export const PartialDate = z
  .string()
  .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, "expected YYYY, YYYY-MM or YYYY-MM-DD");

/**
 * Free text in both site languages.
 *
 * Both are required, and English comes first. This mirrors `Text` in the
 * website's `src/data/projects.rs`:
 *
 *     pub struct Text { pub en: &'static str, pub es: &'static str }
 *     impl Text { pub fn get(&self, spanish: bool) -> &'static str { … } }
 *
 * The site serves English at `/` and Spanish at `/es`, and its `Text` has no
 * `Option` and no fallback — a half-translated field is not something it can
 * render. Making both mandatory here means the export can never hand it one.
 */
export const Bilingual = z.object({
  en: z.string().min(1),
  es: z.string().min(1),
});

/** A span of time. `end: null` together with `ongoing: true` means "present". */
export const Period = z.object({
  start: PartialDate,
  end: PartialDate.nullable(),
  ongoing: z.boolean(),
});

export const Visibility = z.enum(["public", "private"]);

/** How much the underlying sources agree about a record. */
export const Confidence = z.enum(["confirmed", "single-source", "disputed"]);

/* -------------------------------------------------------------------------- */
/*  Sections                                                                   */
/* -------------------------------------------------------------------------- */

export const Profile = z.object({
  givenName: z.string(),
  familyName: z.string(),
  fullName: z.string(),
  headline: Bilingual,
  birthDate: PartialDate.optional(),
  birthPlace: z.string().optional(),
  location: z
    .object({
      city: z.string(),
      province: z.string().optional(),
      country: z.string(),
    })
    .optional(),
});

/* -------------------------------------------------------------------------- */
/*  Structure                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * A way of reading the databank.
 *
 * The records are the permanent part; a view is one arrangement of them — an
 * industry CV, an academic one, a short one — and adding or dropping a view
 * changes nothing about the underlying data. Every view owns its own groups and
 * sections, so re-ordering the academic CV cannot disturb the industry one.
 */
export const View = z.object({
  key: z.string(),
  label: Bilingual,
  description: Bilingual.optional(),
  order: z.number().int(),
  /** Which language this arrangement is meant to be read in. */
  language: z.enum(["en", "es", "both"]),
  /** The view `out/cv.json` is built from. Exactly one should be true. */
  isDefault: z.boolean(),
});

/** A band of one view — the coarsest division, above sections. */
export const SectionGroup = z.object({
  key: z.string(),
  view: z.string(),
  label: Bilingual,
  order: z.number().int(),
});

/**
 * A titled block of one view, and which records it draws from.
 *
 * `contains` names collections; `include` / `exclude` / `limit` narrow them to
 * the records this particular view wants. A section is the only thing that
 * decides whether a record is on a CV — the record itself has no opinion.
 */
export const Section = z.object({
  key: z.string(),
  view: z.string(),
  label: Bilingual,
  order: z.number().int(),
  /** `key` of a SectionGroup in the same view. Ungrouped sections render first. */
  group: z.string().optional(),
  /** Collection names, in the order they should render inside the section. */
  contains: z.array(z.string()).min(1),
  /** Record keys to take. Empty or absent means "all of them". */
  include: z.array(z.string()).optional(),
  /** Record keys to drop, applied after `include`. */
  exclude: z.array(z.string()).optional(),
  /** Keep at most this many, in the collection's own order. */
  limit: z.number().int().positive().optional(),
  /** A short lede under the heading. */
  note: Bilingual.optional(),
  /** Render folded away by default — for long, repetitive blocks. */
  collapsed: z.boolean(),
  visibility: Visibility,
});

/** A CSS/LaTeX colour, as a six-digit hex triplet. */
export const HexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "expected a hex colour such as #b03052");

/**
 * How one view is *typeset*.
 *
 * The view decides what a CV says and in what order; a style decides how it
 * looks on paper. Both are per-view records for the same reason: the academic CV
 * wants dates in the margin and a numbered publication list, the one-pager wants
 * neither, and neither preference should be able to disturb the other.
 *
 * Every field is an aesthetic or organisational choice, never a LaTeX
 * implementation detail — the engine, the packages and the macros are the
 * generator's business (`src/latex.ts`), not something to configure. A view with
 * no style record renders with `DEFAULT_STYLE`.
 */
export const Style = z.object({
  key: z.string(),
  /** `key` of the View this styling belongs to. */
  view: z.string(),

  /* -- page ------------------------------------------------------------- */
  paper: z.enum(["a4", "letter"]),
  /** Page margin in millimetres, all four sides. */
  margin: z.number().min(8).max(45),
  baseFontSize: z.enum(["10pt", "11pt", "12pt"]),
  typeface: z.enum([
    "latin-modern",
    "palatino",
    "times",
    "charter",
    "libertine",
    "source-sans",
    "helvetica",
  ]),
  /** Headings in the body face, or deliberately against it. */
  headingTypeface: z.enum(["match", "sans", "serif"]),
  /** How much air between entries and sections. */
  density: z.enum(["compact", "normal", "airy"]),
  /** Justified text, or ragged right. */
  justify: z.boolean(),
  pageNumbers: z.enum(["none", "plain", "with-name"]),
  /** A line of small print at the foot of the first page. */
  footerNote: z.string().optional(),

  /* -- colour ----------------------------------------------------------- */
  accentColor: HexColor,
  inkColor: HexColor,
  colorHeadings: z.boolean(),
  colorLinks: z.boolean(),

  /* -- masthead --------------------------------------------------------- */
  mastheadAlign: z.enum(["left", "center"]),
  nameCase: z.enum(["normal", "smallcaps", "uppercase"]),
  nameSize: z.enum(["modest", "large", "display"]),
  showHeadline: z.boolean(),
  contactLayout: z.enum(["inline", "stacked", "two-column"]),
  mastheadRule: z.enum(["none", "thin", "thick", "accent"]),

  /* -- section headings ------------------------------------------------- */
  sectionCase: z.enum(["normal", "smallcaps", "uppercase"]),
  sectionRule: z.enum(["none", "underline", "rule", "band"]),
  sectionAlign: z.enum(["left", "center"]),
  /** Print the view's group bands as headings of their own. */
  showGroupBands: z.boolean(),
  /** Start every group band on a fresh page. */
  pageBreakBeforeGroups: z.boolean(),

  /* -- entries ---------------------------------------------------------- */
  /** Where the dates go: down a margin column, right of the title, or in the subtitle. */
  entryLayout: z.enum(["date-column", "date-right", "date-inline"]),
  /** Width of the date column in millimetres, when there is one. */
  dateColumnWidth: z.number().min(14).max(50),
  dateFormat: z.enum(["month-year", "year", "numeric"]),
  entryTitleStyle: z.enum(["bold", "smallcaps", "italic", "plain"]),
  entryBullets: z.enum(["none", "dot", "dash", "rule"]),
  /** Technology lists: run into a line, set as tags, or left off. */
  technologies: z.enum(["inline", "tagged", "hidden"]),

  /* -- publications ----------------------------------------------------- */
  publicationNumbering: z.enum(["none", "numbered", "reverse-numbered"]),
  /** Set the CV owner's own name in bold in author lists. */
  emphasizeSelf: z.boolean(),
  publicationTitleStyle: z.enum(["italic", "quoted", "plain"]),

  /* -- skills ----------------------------------------------------------- */
  skillsLayout: z.enum(["inline", "columns", "table"]),

  /* -- organisation ----------------------------------------------------- */
  /**
   * What print does with a section the view marks `collapsed`. On screen it
   * folds behind a count; on paper it can print in full, shrink to that same
   * one-line count, or be left off this CV altogether.
   */
  collapsedSections: z.enum(["expand", "summarize", "omit"]),
  /**
   * Whether a section's `note` — the lede under its heading — is printed.
   *
   * Some ledes are content a reader wants ("Cátedra de Introducción a la
   * Química…", which says what the appointments below belong to) and some are
   * bookkeeping for whoever maintains the databank. This decides per CV rather
   * than forcing the note itself to serve both audiences.
   */
  sectionNotes: z.enum(["print", "omit"]),
});

/** One paragraph of the personal statement. Kept as separate records so each
 *  paragraph can be translated and reordered independently. */
export const SummaryBlock = z.object({
  key: z.string(),
  order: z.number().int(),
  text: Bilingual,
});

export const ContactPoint = z.object({
  kind: z.enum(["email", "phone", "address", "national-id", "website"]),
  label: z.string(),
  value: z.string(),
  visibility: Visibility,
});

export const Link = z.object({
  platform: z.string(),
  url: z.url(),
});

/** A job or engagement as it should appear on a website timeline. */
export const Position = z.object({
  key: z.string(),
  organization: z.string(),
  role: Bilingual,
  kind: z.enum(["industry", "academic", "volunteer"]),
  period: Period,
  description: Bilingual.optional(),
  technologies: z.array(z.string()),
  confidence: Confidence,
});

/** A single formal university appointment (the granular UNLP record). */
export const AcademicAppointment = z.object({
  key: z.string(),
  title: Bilingual,
  dedication: z.enum(["simple", "semi-exclusive", "exclusive"]),
  character: z.enum(["interino", "ordinario", "transitorio", "ad-honorem"]),
  resolution: z
    .object({ number: z.string(), date: PartialDate })
    .optional(),
  chair: z.string().optional(),
  institution: z.string(),
  period: Period,
  notes: Bilingual.optional(),
  confidence: Confidence,
});

export const Education = z.object({
  key: z.string(),
  degree: Bilingual,
  level: z.enum(["technical", "undergraduate", "doctorate", "postgraduate-course"]),
  institution: z.string(),
  faculty: z.string().optional(),
  period: Period,
  status: z.enum(["completed", "in-progress"]),
  gradeAverage: z.number().min(0).max(10).optional(),
  gradeAverageBasis: z.string().optional(),
  confidence: Confidence,
});

export const Thesis = z.object({
  key: z.string(),
  level: z.enum(["undergraduate", "doctorate"]),
  title: Bilingual,
  institution: z.string(),
  advisors: z.array(z.string()).optional(),
  status: z.enum(["completed", "in-progress"]),
  grade: z.number().min(0).max(10).optional(),
  confidence: Confidence,
});

export const Fellowship = z.object({
  key: z.string(),
  name: Bilingual,
  grantor: z.string(),
  host: z.string(),
  byCompetition: z.boolean(),
  period: Period,
  confidence: Confidence,
});

export const Course = z.object({
  key: z.string(),
  title: Bilingual,
  institution: z.string(),
  instructor: z.string().optional(),
  period: Period,
  hours: z.number().int().positive().optional(),
  grade: z.number().min(0).max(10).optional(),
  outcome: z.enum(["passed", "attended"]),
  confidence: Confidence,
});

export const Certification = z.object({
  key: z.string(),
  name: z.string(),
  issuer: z.string(),
  grade: z.string().optional(),
  cefrLevel: z.enum(["A1", "A2", "B1", "B2", "C1", "C2"]).optional(),
  confidence: Confidence,
});

export const Publication = z.object({
  key: z.string(),
  type: z.enum(["journal-article", "review", "book-chapter", "proceedings"]),
  title: z.string(),
  authors: z.array(z.string()),
  venue: z.string(),
  year: z.number().int().optional(),
  volume: z.string().optional(),
  pages: z.string().optional(),
  place: z.string().optional(),
  peerReviewed: z.boolean(),
  status: z.enum(["published", "accepted", "submitted"]),
  doi: z.string().optional(),
  confidence: Confidence,
});

export const ConferenceItem = z.object({
  key: z.string(),
  event: z.string(),
  role: z.enum(["poster-presenter", "co-author", "speaker", "attendee"]),
  contribution: z.string().optional(),
  coAuthors: z.array(z.string()),
  place: z.string(),
  period: Period,
  confidence: Confidence,
});

export const Award = z.object({
  key: z.string(),
  name: Bilingual,
  placement: z.string().optional(),
  organizer: z.string(),
  date: PartialDate,
  confidence: Confidence,
});

export const Supervision = z.object({
  key: z.string(),
  kind: z.enum(["undergraduate-thesis", "student-fellowship"]),
  role: z.enum(["director", "co-director"]),
  student: z.string(),
  topic: Bilingual.optional(),
  institution: z.string(),
  year: z.number().int(),
  grade: z.number().min(0).max(10).optional(),
  confidence: Confidence,
});

export const SkillGroup = z.object({
  key: z.string(),
  label: Bilingual,
  items: z.array(
    z.object({
      name: z.string(),
      level: z.enum(["primary", "working", "familiar"]),
    }),
  ),
});

/** Aggregate counts. Declared values come from the sworn UNLP grid; derived
 *  values are computed from the lists in this same export. */
export const Metrics = z.object({
  journalPublications: z.number().int(),
  congressPresentations: z.number().int(),
  grantsAsParticipant: z.number().int(),
  grantsAsLead: z.number().int(),
  teachingYears: z.number(),
  researchYears: z.number(),
});

/* -------------------------------------------------------------------------- */
/*  Root                                                                       */
/* -------------------------------------------------------------------------- */

export const CV = z.object({
  schemaVersion: z.literal("1.0.0"),
  generatedAt: z.string(),
  profile: Profile,
  views: z.array(View),
  groups: z.array(SectionGroup),
  sections: z.array(Section),
  styles: z.array(Style),
  summary: z.array(SummaryBlock),
  contact: z.array(ContactPoint),
  links: z.array(Link),
  positions: z.array(Position),
  appointments: z.array(AcademicAppointment),
  education: z.array(Education),
  theses: z.array(Thesis),
  fellowships: z.array(Fellowship),
  courses: z.array(Course),
  certifications: z.array(Certification),
  publications: z.array(Publication),
  conferences: z.array(ConferenceItem),
  awards: z.array(Award),
  supervision: z.array(Supervision),
  skills: z.array(SkillGroup),
  metrics: Metrics,
});

/* -------------------------------------------------------------------------- */
/*  The view export                                                            */
/* -------------------------------------------------------------------------- */

/**
 * The shape of `out/views/<key>.json` and `out/cv.json`.
 *
 * A projection is not a databank: it carries one view's structure and only the
 * records that view shows. Every collection is present even when empty, so the
 * shape is stable across views and generated types get `Vec<T>` rather than
 * `Option<Vec<T>>` fourteen times over.
 */
export const ViewExport = z.object({
  schemaVersion: z.literal("1.0.0"),
  generatedAt: z.string(),
  /** The view this file was projected through. */
  view: View,
  /** How that view is typeset. Absent when it has no style record of its own. */
  style: Style.optional(),
  profile: Profile,
  contact: z.array(ContactPoint),
  links: z.array(Link),
  groups: z.array(SectionGroup),
  sections: z.array(Section),
  summary: z.array(SummaryBlock),
  positions: z.array(Position),
  appointments: z.array(AcademicAppointment),
  education: z.array(Education),
  theses: z.array(Thesis),
  fellowships: z.array(Fellowship),
  courses: z.array(Course),
  certifications: z.array(Certification),
  publications: z.array(Publication),
  conferences: z.array(ConferenceItem),
  awards: z.array(Award),
  supervision: z.array(Supervision),
  skills: z.array(SkillGroup),
  /** Present only when the view has a section drawing on it. */
  metrics: Metrics.optional(),
});

export type ViewExport = z.infer<typeof ViewExport>;

/* -------------------------------------------------------------------------- */
/*  Names for generated types                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Registering a schema gives it an `id`, which `z.toJSONSchema` turns into a
 * named entry under `$defs` instead of an inlined anonymous object. Code
 * generators (typify, quicktype, schemafy) use those names verbatim, so this is
 * what decides whether the Rust side gets `struct Publication` or
 * `struct CvViewPublicationsItem`.
 */
const NAMED: Array<[z.ZodType, string, string]> = [
  [PartialDate, "PartialDate", "Year, year-month or full date: \"2016\", \"2016-07\", \"2016-07-01\"."],
  [Bilingual, "Bilingual", "Text in both site languages; both are always present."],
  [Period, "Period", "A span of time. `end: null` with `ongoing: true` means \"present\"."],
  [Visibility, "Visibility", "Whether something reaches the public export."],
  [Confidence, "Confidence", "How far the source documents agree about a record."],
  [Profile, "Profile", "Who the CV is about."],
  [View, "View", "One arrangement of the databank."],
  [SectionGroup, "SectionGroup", "A band of one view."],
  [Section, "Section", "A titled block of one view, and the records it draws."],
  [HexColor, "HexColor", "A colour as a six-digit hex triplet, e.g. \"#b03052\"."],
  [Style, "Style", "How one view is typeset."],
  [SummaryBlock, "SummaryBlock", "One paragraph of the personal statement."],
  [ContactPoint, "ContactPoint", "One way of reaching the person."],
  [Link, "Link", "An external profile."],
  [Position, "Position", "A job or engagement."],
  [AcademicAppointment, "AcademicAppointment", "A formal university appointment."],
  [Education, "Education", "A degree or course of study."],
  [Thesis, "Thesis", "An undergraduate or doctoral thesis."],
  [Fellowship, "Fellowship", "A funded research position."],
  [Course, "Course", "A course taken."],
  [Certification, "Certification", "An external certification."],
  [Publication, "Publication", "A published or submitted work."],
  [ConferenceItem, "ConferenceItem", "A congress, workshop or symposium."],
  [Award, "Award", "A distinction."],
  [Supervision, "Supervision", "A student directed or co-directed."],
  [SkillGroup, "SkillGroup", "A named group of technologies."],
  [Metrics, "Metrics", "Aggregate counts."],
];

for (const [schema, id, description] of NAMED) {
  z.globalRegistry.add(schema, { id, title: id, description });
}

export type CV = z.infer<typeof CV>;
export type Bilingual = z.infer<typeof Bilingual>;
export type Period = z.infer<typeof Period>;
export type Style = z.infer<typeof Style>;

/**
 * Collections that are arrays of keyed records, mapped to the schema that
 * validates one element. The reconciler uses this to know which source records
 * belong where and how to sort them. Order here is the order in the export.
 */
export const COLLECTIONS = {
  views: View,
  groups: SectionGroup,
  sections: Section,
  styles: Style,
  summary: SummaryBlock,
  positions: Position,
  appointments: AcademicAppointment,
  education: Education,
  theses: Thesis,
  fellowships: Fellowship,
  courses: Course,
  certifications: Certification,
  publications: Publication,
  conferences: ConferenceItem,
  awards: Award,
  supervision: Supervision,
  skills: SkillGroup,
  contact: ContactPoint,
  links: Link,
} as const;

export type CollectionName = keyof typeof COLLECTIONS;

/** Singleton (non-array) sections, addressed as `<name>/main` by sources. */
export const SINGLETONS = {
  profile: Profile,
  metrics: Metrics,
} as const;

export type SingletonName = keyof typeof SINGLETONS;
