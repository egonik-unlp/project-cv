/**
 * The LaTeX export.
 *
 * A projection — one view read out of the databank — plus a `Style` record for
 * that view becomes a self-contained `.tex` document. Nothing here decides what
 * a CV says or in what order: `sections` and `groups` already answered that, and
 * this file walks them in exactly the order the on-screen preview does. What it
 * decides is how the result is set on paper.
 *
 * The division of labour is deliberate:
 *
 *   - the **preamble** carries every aesthetic choice, as macros and lengths;
 *   - the **body** is layout-agnostic — `\cventry{date}{title}{subtitle}` looks
 *     the same whether the dates end up in a margin column or beside the title.
 *
 * So a style change rewrites the preamble and leaves the body alone, which is
 * what makes the generated source readable rather than a wall of conditionals.
 *
 * The document is written for whichever engine is at hand. Every package used is
 * part of a standard TeX distribution, and the font packages chosen all work
 * under pdfTeX, XeTeX and LuaTeX alike — so `pdflatex`, `xelatex`, `lualatex`,
 * `latexmk` and `tectonic` all compile it unchanged.
 */

import type { Projection } from "./project.ts";
import type { Bilingual, Style } from "./schema.ts";

type Lang = "en" | "es";
type Record_ = Record<string, any>;

/* -------------------------------------------------------------------------- */
/*  Defaults                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The styling a view gets before anyone touches the Design tab.
 *
 * Conservative on purpose: a restrained serif CV that prints the same on A4
 * anywhere. The Design tab seeds a new style record from exactly this, so the
 * defaults and the fallback can never disagree.
 */
export const DEFAULT_STYLE: Omit<Style, "key" | "view"> = {
  paper: "a4",
  margin: 20,
  baseFontSize: "11pt",
  typeface: "palatino",
  headingTypeface: "match",
  density: "normal",
  justify: false,
  pageNumbers: "plain",

  accentColor: "#b03052",
  inkColor: "#1b1b19",
  colorHeadings: true,
  colorLinks: true,

  mastheadAlign: "left",
  nameCase: "normal",
  nameSize: "large",
  showHeadline: true,
  contactLayout: "inline",
  mastheadRule: "thick",

  sectionCase: "uppercase",
  sectionRule: "rule",
  sectionAlign: "left",
  showGroupBands: true,
  pageBreakBeforeGroups: false,

  entryLayout: "date-right",
  dateColumnWidth: 24,
  dateFormat: "month-year",
  entryTitleStyle: "bold",
  entryBullets: "none",
  technologies: "inline",

  publicationNumbering: "reverse-numbered",
  emphasizeSelf: true,
  publicationTitleStyle: "italic",

  skillsLayout: "inline",

  collapsedSections: "expand",
  sectionNotes: "print",
};

/**
 * The typefaces on offer, and how to ask for each one.
 *
 * `pkg` is the LaTeX package; `css` is the nearest screen equivalent, which the
 * Design tab's paper preview uses so the two views of the same style resemble
 * each other. All of these ship with TeX Live and work in every engine.
 */
export const TYPEFACES: Record<
  Style["typeface"],
  { label: string; pkg: string[]; sans: boolean; css: string }
> = {
  "latin-modern": {
    label: "Latin Modern",
    pkg: ["lmodern"],
    sans: false,
    css: `"Latin Modern Roman", "Computer Modern", Georgia, serif`,
  },
  palatino: {
    label: "Palatino",
    pkg: ["tgpagella", "tgheros"],
    sans: false,
    css: `"TeX Gyre Pagella", Palatino, "Palatino Linotype", "Book Antiqua", Georgia, serif`,
  },
  times: {
    label: "Times",
    pkg: ["tgtermes", "tgheros"],
    sans: false,
    css: `"TeX Gyre Termes", "Times New Roman", Times, serif`,
  },
  charter: {
    label: "Charter",
    pkg: ["XCharter", "tgheros"],
    sans: false,
    css: `"XCharter", Charter, "Bitstream Charter", Georgia, serif`,
  },
  libertine: {
    label: "Libertine",
    pkg: ["libertine"],
    sans: false,
    css: `"Linux Libertine O", "Libertinus Serif", "Linux Libertine", Georgia, serif`,
  },
  "source-sans": {
    label: "Source Sans",
    pkg: ["[default]sourcesanspro"],
    sans: true,
    css: `"Source Sans 3", "Source Sans Pro", ui-sans-serif, system-ui, sans-serif`,
  },
  helvetica: {
    label: "Helvetica",
    pkg: ["tgheros"],
    sans: true,
    css: `"TeX Gyre Heros", Helvetica, Arial, ui-sans-serif, sans-serif`,
  },
};

/** Vertical rhythm, in TeX lengths, for each density. */
const DENSITY: Record<
  Style["density"],
  { entry: string; section: string; sectionAfter: string; band: string; stretch: string }
> = {
  compact: { entry: "3.5pt", section: "9pt", sectionAfter: "3pt", band: "13pt", stretch: "0.97" },
  normal: { entry: "6pt", section: "14pt", sectionAfter: "5pt", band: "20pt", stretch: "1.02" },
  airy: { entry: "9.5pt", section: "20pt", sectionAfter: "8pt", band: "28pt", stretch: "1.09" },
};

const NAME_SIZE: Record<Style["nameSize"], string> = {
  modest: "\\Large",
  large: "\\huge",
  display: "\\Huge",
};

/* -------------------------------------------------------------------------- */
/*  Escaping                                                                   */
/* -------------------------------------------------------------------------- */

const SPECIALS: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "{": "\\{",
  "}": "\\}",
  $: "\\$",
  "&": "\\&",
  "%": "\\%",
  "#": "\\#",
  _: "\\_",
  "^": "\\^{}",
  "~": "\\textasciitilde{}",
  "<": "\\textless{}",
  ">": "\\textgreater{}",
  "|": "\\textbar{}",
};

/**
 * Characters that need spelling out rather than passing through.
 *
 * Two reasons, both learned the hard way. Chemistry titles carry Greek letters
 * and arrows, which are a compile error under pdfTeX and a missing glyph
 * elsewhere. And typographic punctuation — the middle dot this file separates
 * things with, en and em dashes, curly quotes — silently renders as *the wrong
 * letter* under a Unicode engine driving a `T1`-encoded font: a `·` between two
 * fields comes out as `ů`. The named commands are correct in every engine and
 * every one of the faces on offer.
 */
const NAMED_GLYPHS: Record<string, string> = {
  "·": "\\textperiodcentered{}",
  "–": "\\textendash{}",
  "—": "\\textemdash{}",
  "…": "\\ldots{}",
  "“": "``",
  "”": "''",
  "‘": "`",
  "’": "'",
  "«": "\\guillemotleft{}",
  "»": "\\guillemotright{}",
  "°": "\\textdegree{}",
  "±": "$\\pm$",
  "×": "$\\times$",
  "≈": "$\\approx$",
  "≤": "$\\leq$",
  "≥": "$\\geq$",
  "→": "$\\rightarrow$",
  "⇌": "$\\rightleftharpoons$",
  α: "$\\alpha$",
  β: "$\\beta$",
  γ: "$\\gamma$",
  δ: "$\\delta$",
  ε: "$\\varepsilon$",
  λ: "$\\lambda$",
  μ: "$\\mu$",
  π: "$\\pi$",
  σ: "$\\sigma$",
  ω: "$\\omega$",
  Δ: "$\\Delta$",
  Ω: "$\\Omega$",
  "″": "''",
  "′": "'",
  "\u00a0": "~",
};

/** Make one string safe to drop into the document body. */
export function tex(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .split("")
    .map((ch) => SPECIALS[ch] ?? NAMED_GLYPHS[ch] ?? ch)
    .join("");
}

/** `#b03052` -> `B03052`, which is what `\definecolor{...}{HTML}` wants. */
function hex(color: string): string {
  return color.replace(/^#/, "").toUpperCase();
}

/* -------------------------------------------------------------------------- */
/*  Words and dates                                                            */
/* -------------------------------------------------------------------------- */

const MONTHS: Record<Lang, string[]> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  es: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
};

const WORDS: Record<Lang, Record<string, string>> = {
  en: {
    present: "present",
    submitted: "submitted",
    accepted: "accepted",
    inProgress: "in progress",
    advisors: "Advisors",
    advisor: "Advisor",
    grade: "Grade",
    entries: "entries",
    onRequest: "full list available on request",
    journal: "journal publications",
    congress: "congress presentations",
    teaching: "years teaching",
    research: "years in research",
    hours: "h",
  },
  es: {
    present: "actualidad",
    submitted: "enviado",
    accepted: "aceptado",
    inProgress: "en curso",
    advisors: "Directores",
    advisor: "Director",
    grade: "Calificación",
    entries: "entradas",
    onRequest: "listado completo a pedido",
    journal: "publicaciones en revistas",
    congress: "presentaciones en congresos",
    teaching: "años de docencia",
    research: "años de investigación",
    hours: "h",
  },
};

/** Pick a language out of a `Bilingual`, tolerating a plain string. */
function pick(value: Bilingual | string | undefined, lang: Lang): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  return value[lang] ?? value.en ?? value.es ?? "";
}

function formatDate(date: string | null | undefined, style: Style, lang: Lang): string {
  if (!date) return "";
  const [year, month] = date.split("-");
  if (!month || style.dateFormat === "year") return year ?? "";
  if (style.dateFormat === "numeric") return `${month}/${year}`;
  return `${MONTHS[lang][Number(month) - 1]} ${year}`;
}

function formatPeriod(period: Record_ | undefined, style: Style, lang: Lang): string {
  if (!period?.start) return "";
  const start = formatDate(period.start, style, lang);
  const end = period.ongoing || !period.end ? WORDS[lang].present : formatDate(period.end, style, lang);
  // A period reaches the document as LaTeX, so the dash is named rather than
  // typed — a literal en dash disappears under a Unicode engine — and the range
  // stays breakable, because a narrow date column has to be able to wrap it.
  return start === end ? start : `${start}\\cvdash{}${end}`;
}

/** Join the parts of a subtitle, dropping the empty ones. Escaped afterwards. */
function dotted(parts: Array<string | number | null | undefined | false>): string {
  return parts.filter(Boolean).join(" · ");
}

/**
 * The same separator, for joining fragments that are already LaTeX.
 *
 * `\cvdot` rather than a thin space either side of the dot: TeX cannot break a
 * line at a kern, so `a\,·\,b\,·\,c` is one unbreakable word and a long skill
 * list walks straight off the page. The macro puts breakable glue after the dot
 * and forbids a break before it, so a list wraps and never starts a line with
 * the separator.
 */
const SEP = "\\cvdot{}";

function joined(parts: Array<string | null | undefined | false>): string {
  return parts.filter(Boolean).join(SEP);
}

/** enum-ish values read better with their dashes turned into spaces. */
function words(value: string | undefined): string {
  return (value ?? "").replace(/-/g, " ");
}

/* -------------------------------------------------------------------------- */
/*  Preamble                                                                   */
/* -------------------------------------------------------------------------- */

function fontPackages(style: Style): string[] {
  const face = TYPEFACES[style.typeface];
  const lines = face.pkg.map((name) => {
    // "[default]sourcesanspro" -> \usepackage[default]{sourcesanspro}
    const match = /^(\[[^\]]*\])?(.+)$/.exec(name)!;
    return `\\usepackage${match[1] ?? ""}{${match[2]}}`;
  });
  if (face.sans && style.typeface !== "source-sans") {
    // sourcesanspro's `default` option does this for itself.
    lines.push("\\renewcommand*\\familydefault{\\sfdefault}");
  }
  return lines;
}

/** `\headfont` — what section headings and the name are set in. */
function headFont(style: Style): string {
  const bodyIsSans = TYPEFACES[style.typeface].sans;
  switch (style.headingTypeface) {
    case "sans":
      return "\\sffamily";
    case "serif":
      return "\\rmfamily";
    default:
      return bodyIsSans ? "\\sffamily" : "\\rmfamily";
  }
}

function caseMacro(name: string, mode: "normal" | "smallcaps" | "uppercase"): string {
  switch (mode) {
    case "smallcaps":
      return `\\newcommand{\\${name}}[1]{\\textsc{\\MakeLowercase{#1}}}`;
    case "uppercase":
      return `\\newcommand{\\${name}}[1]{\\MakeUppercase{#1}}`;
    default:
      return `\\newcommand{\\${name}}[1]{#1}`;
  }
}

function preamble(style: Style, lang: Lang, profile: Record_): string[] {
  const density = DENSITY[style.density];
  const paper = style.paper === "letter" ? "letterpaper" : "a4paper";
  const babel = lang === "es" ? "spanish,es-noshorthands,es-nolists" : "english";
  const headingColor = style.colorHeadings ? "accent" : "ink";
  const wantsFancy = style.pageNumbers === "with-name" || Boolean(style.footerNote);
  const titleAlign = style.entryTitleStyle;

  const out: string[] = [
    "% CV typeset from out/databank.json — generated, do not edit by hand.",
    "% Style: the `styles` record for this view; edit it in the Design tab of",
    "% `npm run ui`, or in sources/06-styles.json, and regenerate.",
    "",
    `\\documentclass[${style.baseFontSize},${paper}]{article}`,
    "",
    "% -- encoding, language, fonts ---------------------------------------------",
    "\\usepackage[T1]{fontenc}",
    "\\usepackage[utf8]{inputenc}",
    `\\usepackage[${babel}]{babel}`,
    ...fontPackages(style),
    "\\usepackage{microtype}",
    "",
    "% -- page ------------------------------------------------------------------",
    `\\usepackage[margin=${style.margin}mm]{geometry}`,
    "\\usepackage{xcolor}",
    "\\usepackage{enumitem}",
    "\\usepackage{tabularx}",
    "\\usepackage{multicol}",
    "\\usepackage{needspace}",
    "\\usepackage{etoolbox}",
    "\\usepackage{ragged2e}",
    ...(wantsFancy ? ["\\usepackage{fancyhdr}"] : []),
    `\\usepackage[unicode,${style.colorLinks ? "colorlinks=true,allcolors=accent" : "hidelinks"}]{hyperref}`,
    "",
    "% -- palette ---------------------------------------------------------------",
    `\\definecolor{accent}{HTML}{${hex(style.accentColor)}}`,
    `\\definecolor{ink}{HTML}{${hex(style.inkColor)}}`,
    "\\colorlet{muted}{ink!62}",
    "\\colorlet{faint}{ink!42}",
    "\\colorlet{hairline}{ink!22}",
    "\\colorlet{band}{accent!9}",
    "\\AtBeginDocument{\\color{ink}}",
    "",
    "% -- rhythm ----------------------------------------------------------------",
    `\\renewcommand{\\baselinestretch}{${density.stretch}}`,
    "\\setlength{\\parindent}{0pt}",
    "\\setlength{\\parskip}{0pt}",
    `\\newlength{\\cventryskip}\\setlength{\\cventryskip}{${density.entry}}`,
    `\\newlength{\\cvsectionskip}\\setlength{\\cvsectionskip}{${density.section}}`,
    `\\newlength{\\cvsectionafter}\\setlength{\\cvsectionafter}{${density.sectionAfter}}`,
    `\\newlength{\\cvbandskip}\\setlength{\\cvbandskip}{${density.band}}`,
    `\\newlength{\\cvdatewidth}\\setlength{\\cvdatewidth}{${style.dateColumnWidth}mm}`,
    style.justify ? "% justified body text" : "\\RaggedRight",
    // Author lists are long strings of unbreakable names; a little slack on the
    // final pass is better than a line that overhangs the margin.
    "\\setlength{\\emergencystretch}{1.5em}",
    "",
    "% -- type ------------------------------------------------------------------",
    `\\newcommand{\\headfont}{${headFont(style)}}`,
    `\\newcommand{\\cvnamefont}{\\headfont\\bfseries${NAME_SIZE[style.nameSize]}}`,
    "\\newcommand{\\cvheadlinefont}{\\large\\itshape\\color{accent}}",
    "\\newcommand{\\cvcontactfont}{\\small\\color{muted}}",
    `\\newcommand{\\cvsectionfont}{\\headfont\\bfseries\\large\\color{${headingColor}}}`,
    `\\newcommand{\\cvbandfont}{\\headfont\\bfseries\\Large\\color{${headingColor}}}`,
    "\\newcommand{\\cvsubfont}{\\small\\color{muted}}",
    "\\newcommand{\\cvdatefont}{\\small\\color{muted}}",
    "\\newcommand{\\cvfootfont}{\\scriptsize\\color{muted}}",
    caseMacro("cvnamecase", style.nameCase),
    caseMacro("cvsectioncase", style.sectionCase),
    titleAlign === "bold"
      ? "\\newcommand{\\cvtitle}[1]{\\textbf{#1}}"
      : titleAlign === "smallcaps"
        ? "\\newcommand{\\cvtitle}[1]{\\textsc{#1}}"
        : titleAlign === "italic"
          ? "\\newcommand{\\cvtitle}[1]{\\textit{#1}}"
          : "\\newcommand{\\cvtitle}[1]{#1}",
    "",
    "% -- headings --------------------------------------------------------------",
    `\\newcommand{\\cvheadalign}{${style.sectionAlign === "center" ? "\\centering" : "\\RaggedRight"}}`,
    "\\newcommand{\\cvsectionrule}{" + sectionRule(style) + "}",
    "\\newcommand{\\cvsection}[1]{%",
    "  \\par\\needspace{4\\baselineskip}\\vspace{\\cvsectionskip}%",
    style.sectionRule === "band"
      ? "  {\\cvheadalign\\noindent\\colorbox{band}{\\makebox[\\dimexpr\\linewidth-2\\fboxsep\\relax][l]{\\strut\\cvsectionfont\\cvsectioncase{#1}}}\\par}%"
      : "  {\\cvheadalign\\cvsectionfont\\cvsectioncase{#1}\\par}\\cvsectionrule%",
    "  \\vspace{\\cvsectionafter}\\par\\nobreak",
    "}",
    "\\newcommand{\\cvband}[1]{%",
    "  \\par\\needspace{5\\baselineskip}\\vspace{\\cvbandskip}%",
    "  {\\cvheadalign\\cvbandfont\\cvsectioncase{#1}\\par}%",
    "  \\vspace{2pt}{\\color{hairline}\\hrule height 1pt}%",
    "  \\vspace{\\cvsectionafter}\\par\\nobreak",
    "}",
    "\\newcommand{\\cvnote}[1]{{\\cvsubfont\\itshape #1\\par}\\vspace{3pt}}",
    "",
    "% -- entries ---------------------------------------------------------------",
    `\\newcommand{\\cvbullet}{${bulletMacro(style)}}`,
    "\\newcommand{\\cvsep}{\\par\\vspace{\\cventryskip}{\\color{hairline}\\hrule height 0.4pt}}",
    ...entryMacros(style),
    "",
    "% -- publications ----------------------------------------------------------",
    "\\newenvironment{cvpubs}[1]{%",
    "  \\begin{list}{}{%",
    "    \\setlength{\\leftmargin}{#1}\\setlength{\\labelwidth}{#1}%",
    "    \\setlength{\\labelsep}{0pt}\\setlength{\\itemindent}{0pt}%",
    "    \\setlength{\\listparindent}{0pt}\\setlength{\\topsep}{0pt}%",
    "    \\setlength{\\partopsep}{0pt}\\setlength{\\parsep}{0pt}%",
    "    \\setlength{\\itemsep}{\\cventryskip}}%",
    "}{\\end{list}}",
    `\\newcommand{\\cvpubtitle}[1]{${
      style.publicationTitleStyle === "italic"
        ? "\\textit{#1}"
        : style.publicationTitleStyle === "quoted"
          ? "``#1''"
          : "#1"
    }}`,
    "\\newcommand{\\cvpubmark}[1]{\\makebox[\\labelwidth][l]{\\cvdatefont #1}}",
    "\\newcommand{\\cvvenue}[1]{{\\cvsubfont #1\\par}}",
    "\\newcommand{\\cvauthors}[1]{{\\small #1\\par}}",
    "",
    "% -- odds and ends ---------------------------------------------------------",
    "% Separators that a line may break after, but never before.",
    "\\newcommand{\\cvdot}{\\nobreak\\hspace{0.2em}\\textperiodcentered\\hspace{0.2em plus 0.12em}}",
    "\\newcommand{\\cvdash}{\\nobreak\\hspace{0.18em}\\textendash\\hspace{0.18em plus 0.1em}}",
    "\\newcommand{\\cvstat}[2]{{\\headfont\\bfseries\\large\\color{accent}#1}\\,{\\cvsubfont #2}}",
    "\\newcommand{\\cvtag}[1]{\\colorbox{band}{\\strut\\footnotesize #1}\\hspace{2pt}}",
    "\\newcommand{\\cvskill}[2]{{\\small\\textbf{#1}}\\,\\,{\\small\\color{muted}#2}\\par\\vspace{2pt}}",
    "\\newcommand{\\cvbody}[1]{{#1\\par}}",
    "",
    ...pageStyle(style, profile, wantsFancy),
    "\\hypersetup{",
    `  pdftitle={${tex(profile.fullName ?? "CV")}},`,
    `  pdfauthor={${tex(profile.fullName ?? "")}},`,
    "  pdfcreator={cv-data — npm run build}",
    "}",
    "",
  ];
  return out;
}

function sectionRule(style: Style): string {
  switch (style.sectionRule) {
    case "underline":
      // Sits tight under the words, the width of the text block.
      return "\\vspace{1.5pt}{\\color{accent}\\hrule height 1.2pt}";
    case "rule":
      return "\\vspace{2.5pt}{\\color{hairline}\\hrule height 0.4pt}";
    default:
      return "";
  }
}

function bulletMacro(style: Style): string {
  // A margin column already marks where an entry begins; a bullet as well is
  // one signal too many.
  if (style.entryLayout === "date-column") return "";
  switch (style.entryBullets) {
    case "dot":
      return "{\\color{accent}\\raisebox{0.15ex}{\\scriptsize$\\bullet$}}\\hspace{0.5em}";
    case "dash":
      return "{\\color{accent}\\textendash}\\hspace{0.45em}";
    default:
      return "";
  }
}

/**
 * `cventries` / `\cventry` — the one place the date placement is decided.
 *
 * `date-column` runs the dates down a fixed margin column, which is what an
 * academic record wants; the others keep a single text block. Both are proper
 * LaTeX lists or plain paragraphs, so an entry can break across a page.
 */
function entryMacros(style: Style): string[] {
  if (style.entryLayout === "date-column") {
    return [
      "\\newenvironment{cventries}{%",
      "  \\begin{list}{}{%",
      "    \\setlength{\\leftmargin}{\\cvdatewidth}\\setlength{\\labelwidth}{\\cvdatewidth}%",
      "    \\setlength{\\labelsep}{0pt}\\setlength{\\itemindent}{0pt}%",
      "    \\setlength{\\listparindent}{0pt}\\setlength{\\topsep}{0pt}%",
      "    \\setlength{\\partopsep}{0pt}\\setlength{\\parsep}{0pt}%",
      "    \\setlength{\\itemsep}{\\cventryskip}}%",
      "}{\\end{list}}",
      "\\newcommand{\\cventry}[3]{%",
      // A parbox, not a makebox: a date too long for the column wraps inside it
      // instead of running into the text beside it.
      "  \\item[{\\parbox[t]{\\labelwidth}{\\raggedright\\cvdatefont #1}}]%",
      "  \\cvtitle{#2}%",
      "  \\ifblank{#3}{}{\\par{\\cvsubfont #3}}\\par",
      "}",
    ];
  }
  return [
    "\\newenvironment{cventries}{\\par}{\\par}",
    "\\newcommand{\\cventry}[3]{%",
    "  \\par\\vspace{\\cventryskip}%",
    "  \\cvbullet\\cvtitle{#2}\\ifblank{#1}{}{\\hfill{\\cvdatefont #1}}\\par",
    "  \\ifblank{#3}{}{{\\cvsubfont #3}\\par}%",
    "}",
  ];
}

function pageStyle(style: Style, profile: Record_, wantsFancy: boolean): string[] {
  if (!wantsFancy) {
    return [`\\pagestyle{${style.pageNumbers === "plain" ? "plain" : "empty"}}`, ""];
  }
  const name = tex(profile.fullName ?? "");
  const lines = [
    "\\pagestyle{fancy}",
    "\\fancyhf{}",
    "\\renewcommand{\\headrulewidth}{0pt}",
    "\\renewcommand{\\footrulewidth}{0pt}",
  ];
  if (style.pageNumbers === "with-name") {
    lines.push(`\\fancyfoot[L]{\\cvfootfont ${name}}`, "\\fancyfoot[R]{\\cvfootfont \\thepage}");
  } else if (style.pageNumbers === "plain") {
    lines.push("\\fancyfoot[C]{\\cvfootfont \\thepage}");
  }
  if (style.footerNote) {
    // The note belongs to the document, not to every page of it.
    lines.push(
      "\\fancypagestyle{cvfirst}{%",
      "  \\fancyhf{}\\renewcommand{\\headrulewidth}{0pt}\\renewcommand{\\footrulewidth}{0pt}%",
      `  \\fancyfoot[C]{\\cvfootfont ${tex(style.footerNote)}}%`,
      "}",
    );
  }
  lines.push("");
  return lines;
}

/* -------------------------------------------------------------------------- */
/*  Body                                                                       */
/* -------------------------------------------------------------------------- */

function masthead(cv: Projection & Record_, style: Style, lang: Lang): string[] {
  const profile = (cv.profile ?? {}) as Record_;
  const out: string[] = [];
  const centered = style.mastheadAlign === "center";

  out.push(centered ? "\\begin{center}" : "\\begingroup");
  out.push(`{\\cvnamefont\\cvnamecase{${tex(profile.fullName ?? "")}}\\par}`);
  if (style.showHeadline && profile.headline) {
    out.push("\\vspace{3pt}");
    out.push(`{\\cvheadlinefont ${tex(pick(profile.headline, lang))}\\par}`);
  }

  /* Contact points and links, as one list of already-escaped fragments. */
  const items: string[] = [];
  const location = profile.location as Record_ | undefined;
  if (location) items.push(tex(dotted([location.city, location.country])));
  for (const point of (cv.contact ?? []) as Record_[]) {
    if (point.kind === "email") items.push(`\\href{mailto:${point.value}}{${tex(point.value)}}`);
    else if (point.kind === "website") items.push(`\\href{${point.value}}{${tex(point.value)}}`);
    else items.push(tex(point.value));
  }
  for (const link of (cv.links ?? []) as Record_[]) {
    items.push(`\\href{${link.url}}{${tex(link.platform)}}`);
  }

  if (items.length) {
    out.push("\\vspace{7pt}");
    if (style.contactLayout === "stacked") {
      out.push("{\\cvcontactfont");
      for (const item of items) out.push(`  ${item}\\par`);
      out.push("}");
    } else if (style.contactLayout === "two-column") {
      const half = Math.ceil(items.length / 2);
      out.push("{\\cvcontactfont");
      out.push("\\begin{tabularx}{\\linewidth}{@{}XX@{}}");
      for (let i = 0; i < half; i++) {
        out.push(`  ${items[i] ?? ""} & ${items[i + half] ?? ""} \\\\`);
      }
      out.push("\\end{tabularx}");
      out.push("}");
    } else {
      out.push(`{\\cvcontactfont ${joined(items)}\\par}`);
    }
  }
  out.push(centered ? "\\end{center}" : "\\endgroup");

  const rule = {
    none: null,
    thin: "\\vspace{9pt}{\\color{hairline}\\hrule height 0.4pt}",
    thick: "\\vspace{9pt}{\\color{ink}\\hrule height 1.4pt}",
    accent: "\\vspace{9pt}{\\color{accent}\\hrule height 2pt}",
  }[style.mastheadRule];
  if (rule) out.push(rule);

  return out;
}

/**
 * One renderer per collection.
 *
 * Each returns the lines for its records and nothing else: no heading, no
 * position, no idea which section drew it. That stays where it belongs, in the
 * view.
 */
function renderers(style: Style, lang: Lang, cv: Projection & Record_) {
  const w = WORDS[lang];
  const surname = String((cv.profile as Record_)?.familyName ?? "").toLowerCase();

  /** Wrap a run of `\cventry` calls in the container the style chose. */
  const entries = (items: Record_[], each: (item: Record_) => string[]): string[] => {
    if (!items.length) return [];
    const out = ["\\begin{cventries}"];
    items.forEach((item, i) => {
      if (i && style.entryBullets === "rule" && style.entryLayout !== "date-column") {
        out.push("\\cvsep");
      }
      out.push(...each(item));
    });
    out.push("\\end{cventries}");
    return out;
  };

  /** `\cventry{date}{title}{subtitle}`, with the date folded in when inline. */
  const entry = (when: string, title: string, sub: string, body?: string, tags?: string[]) => {
    const inline = style.entryLayout === "date-inline";
    // `when` and `sub` are already LaTeX, so they are joined, not re-escaped.
    const line = [`\\cventry{${inline ? "" : when}}{${title}}{${inline ? joined([when, sub]) : sub}}`];
    if (body) line.push(`\\cvbody{${body}}`);
    if (tags?.length && style.technologies !== "hidden") {
      line.push(
        style.technologies === "tagged"
          ? `{\\raggedright ${tags.map((t) => `\\cvtag{${tex(t)}}`).join("")}\\par}`
          : `{\\cvsubfont ${tex(tags.join(" · "))}\\par}`,
      );
    }
    return line;
  };

  return {
    summary: (items: Record_[]) =>
      [...items]
        .sort((a, b) => a.order - b.order)
        .flatMap((block) => [`${tex(pick(block.text, lang))}`, "\\par\\vspace{4pt}"]),

    metrics: (m: Record_) => {
      const stats: Array<[unknown, string]> = [
        [m.journalPublications, w.journal],
        [m.congressPresentations, w.congress],
        [m.teachingYears, w.teaching],
        [m.researchYears, w.research],
      ];
      const cells = stats
        .filter(([n]) => typeof n === "number")
        .map(([n, label]) => `\\cvstat{${n}}{${tex(label)}}`);
      if (!cells.length) return [];
      return ["\\vspace{2pt}", `\\noindent ${cells.join("\\hfill{}")}\\par`, "\\vspace{2pt}"];
    },

    positions: (items: Record_[]) =>
      entries(items, (x) =>
        entry(
          formatPeriod(x.period, style, lang),
          tex(x.organization),
          tex(pick(x.role, lang)),
          tex(pick(x.description, lang)),
          x.technologies,
        ),
      ),

    appointments: (items: Record_[]) =>
      entries(items, (x) =>
        entry(
          formatPeriod(x.period, style, lang),
          tex(pick(x.title, lang)),
          tex(dotted([x.institution, words(x.character), words(x.dedication)])),
          tex(pick(x.notes, lang)),
        ),
      ),

    education: (items: Record_[]) =>
      entries(items, (x) =>
        entry(
          formatPeriod(x.period, style, lang),
          tex(pick(x.degree, lang)),
          tex(dotted([x.faculty, x.institution])),
          tex(
            dotted([
              x.status === "in-progress" && w.inProgress,
              typeof x.gradeAverage === "number" && `${w.grade}: ${x.gradeAverage}`,
            ]),
          ),
        ),
      ),

    theses: (items: Record_[]) =>
      entries(items, (x) =>
        entry(
          x.status === "in-progress" ? w.inProgress : "",
          tex(pick(x.title, lang)),
          tex(x.institution),
          x.advisors?.length
            ? tex(`${x.advisors.length > 1 ? w.advisors : w.advisor}: ${x.advisors.join(", ")}`)
            : "",
        ),
      ),

    fellowships: (items: Record_[]) =>
      entries(items, (x) =>
        entry(
          formatPeriod(x.period, style, lang),
          tex(pick(x.name, lang)),
          tex(dotted([x.grantor, x.host])),
        ),
      ),

    courses: (items: Record_[]) =>
      entries(items, (x) =>
        entry(
          formatPeriod(x.period, style, lang),
          tex(pick(x.title, lang)),
          tex(dotted([x.institution, x.instructor])),
          tex(
            dotted([
              x.hours && `${x.hours} ${w.hours}`,
              typeof x.grade === "number" && `${w.grade}: ${x.grade}`,
            ]),
          ),
        ),
      ),

    certifications: (items: Record_[]) =>
      entries(items, (x) =>
        entry("", tex(x.name), tex(dotted([x.issuer, x.cefrLevel, x.grade]))),
      ),

    conferences: (items: Record_[]) =>
      entries(items, (x) =>
        entry(
          formatPeriod(x.period, style, lang),
          tex(x.event),
          tex(dotted([words(x.role), x.place])),
          tex(x.contribution),
        ),
      ),

    awards: (items: Record_[]) =>
      entries(items, (x) =>
        entry(
          formatDate(x.date, style, lang),
          tex(pick(x.name, lang)),
          tex(dotted([x.placement, x.organizer])),
        ),
      ),

    supervision: (items: Record_[]) =>
      entries(items, (x) =>
        entry(
          String(x.year ?? ""),
          tex(x.student),
          tex(dotted([words(x.role), words(x.kind), x.institution])),
          tex(pick(x.topic, lang)),
        ),
      ),

    publications: (items: Record_[]) => {
      if (!items.length) return [];
      const numbered = style.publicationNumbering !== "none";
      // A reverse-numbered list gives the newest work the highest number, which
      // is how an academic CV is usually read.
      const number = (i: number) =>
        style.publicationNumbering === "reverse-numbered" ? items.length - i : i + 1;

      const out = [`\\begin{cvpubs}{${numbered ? "2.1em" : "0pt"}}`];
      items.forEach((pub, i) => {
        const label = numbered ? `\\cvpubmark{${number(i)}.}` : "";
        const authors = (pub.authors ?? []).map((author: string) => {
          const mine = style.emphasizeSelf && surname && author.toLowerCase().includes(surname);
          return mine ? `\\textbf{${tex(author)}}` : tex(author);
        });
        const status = pub.status !== "published" ? ` (${w[pub.status] ?? pub.status})` : "";

        out.push(`\\item[{${label}}]\\cvpubtitle{${tex(pub.title)}}${tex(status)}\\par`);
        if (authors.length) out.push(`\\cvauthors{${authors.join("; ")}}`);
        const venue = dotted([
          pub.venue,
          pub.year,
          pub.volume && `vol. ${pub.volume}`,
          pub.pages,
          pub.place,
        ]);
        const doi = pub.doi
          ? ` \\href{https://doi.org/${pub.doi}}{${tex(pub.doi)}}`
          : "";
        if (venue || doi) out.push(`\\cvvenue{${tex(venue)}${doi}}`);
      });
      out.push("\\end{cvpubs}");
      return out;
    },

    skills: (items: Record_[]) => {
      if (!items.length) return [];

      // A skill carries how well it is held, and print says so the way the
      // screen does: the primary ones in full ink, the passing ones faint.
      const listOf = (group: Record_) =>
        joined(
          (group.items ?? []).map((skill: Record_) => {
            const name = tex(skill.name);
            if (skill.level === "primary") return `{\\color{ink}\\textbf{${name}}}`;
            if (skill.level === "familiar") return `{\\color{faint}${name}}`;
            return name;
          }),
        );

      const line = (group: Record_) =>
        `\\cvskill{${tex(pick(group.label, lang))}}{${listOf(group)}}`;

      if (style.skillsLayout === "table") {
        return [
          "\\begin{tabularx}{\\linewidth}{@{}>{\\raggedright\\arraybackslash}p{0.26\\linewidth}X@{}}",
          ...items.map(
            (group) =>
              `  \\small\\textbf{${tex(pick(group.label, lang))}} & ` +
              `\\small\\color{muted}${listOf(group)} \\\\[2pt]`,
          ),
          "\\end{tabularx}",
        ];
      }
      if (style.skillsLayout === "columns") {
        return ["\\begin{multicols}{2}", ...items.map(line), "\\end{multicols}"];
      }
      return items.map(line);
    },
  } as Record<string, (data: any) => string[]>;
}

/** One section: heading, optional lede, and its collections in order. */
function renderSection(
  section: Record_,
  cv: Projection & Record_,
  style: Style,
  lang: Lang,
  render: Record<string, (data: any) => string[]>,
): string[] {
  const body: string[] = [];
  let count = 0;

  for (const name of section.contains ?? []) {
    const data = cv[name];
    if (data === undefined) continue;
    const lines = render[name]?.(data) ?? [];
    if (!lines.length) continue;
    count += Array.isArray(data) ? data.length : 1;
    body.push(...lines);
  }
  if (!body.length) return [];

  const heading = pick(section.label, lang);

  // What print does with a section the view folds away is a style decision.
  if (section.collapsed && style.collapsedSections !== "expand") {
    if (style.collapsedSections === "omit") return [];
    return [
      `\\cvsection{${tex(heading)}}`,
      `\\cvnote{${tex(`${count} ${WORDS[lang].entries} — ${WORDS[lang].onRequest}`)}}`,
    ];
  }

  const out = [`\\cvsection{${tex(heading)}}`];
  if (section.note) out.push(`\\cvnote{${tex(pick(section.note, lang))}}`);
  out.push(...body);
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Entry point                                                                */
/* -------------------------------------------------------------------------- */

/** The style record for a view, falling back to the defaults. */
export function styleFor(styles: Record_[] | undefined, viewKey: string): Style {
  const found = (styles ?? []).find((s) => s.view === viewKey);
  return { key: `${viewKey}-style`, view: viewKey, ...DEFAULT_STYLE, ...(found ?? {}) } as Style;
}

/** Which language to set a view in, when the caller does not say. */
export function languageOf(view: Record_ | undefined): Lang {
  return view?.language === "es" ? "es" : "en";
}

/**
 * Turn one projection into a complete LaTeX document.
 *
 * The walk is the same one the preview does — ungrouped sections first, then
 * each group band with its own — so the printed CV and the screen cannot fall
 * out of step.
 */
export function toLatex(
  cv: Projection & Record_,
  style: Style,
  lang: Lang = languageOf(cv.view as Record_),
): string {
  const profile = (cv.profile ?? {}) as Record_;
  const render = renderers(style, lang, cv);
  const sections = [...((cv.sections ?? []) as Record_[])].sort((a, b) => a.order - b.order);
  const groups = [...((cv.groups ?? []) as Record_[])].sort((a, b) => a.order - b.order);

  const out = [...preamble(style, lang, profile), "\\begin{document}"];
  if (style.footerNote) out.push("\\thispagestyle{cvfirst}");
  out.push("", ...masthead(cv, style, lang), "");

  for (const section of sections.filter((s) => !s.group)) {
    out.push(...renderSection(section, cv, style, lang, render));
  }

  for (const group of groups) {
    const inner = sections
      .filter((s) => s.group === group.key)
      .flatMap((s) => renderSection(s, cv, style, lang, render));
    if (!inner.length) continue;
    if (style.pageBreakBeforeGroups) out.push("\\clearpage");
    if (style.showGroupBands) out.push(`\\cvband{${tex(pick(group.label, lang))}}`);
    out.push(...inner);
  }

  out.push("", "\\end{document}", "");
  return out.join("\n");
}
