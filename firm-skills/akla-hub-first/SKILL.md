---
name: akla-hub-first
description: Start every piece of AKLA (Ali Khan Law Associates) legal work from the firm's own material in the AKLA Project Hub connector. Use whenever the lawyer asks to draft, review, mark up, summarise, compare or check an agreement, contract, deed, term sheet, RFP, concession or PPP document, letter, memo, opinion or note; asks a question on Pakistani law, a statute, rule or regulation; or names a client, deal, matter or project. Loads the Hub's tools, takes the firm's rules and style, and searches the firm's standards, precedents, law library and project documents before writing, so the answer rests on how the firm actually does it.
---

# AKLA Hub first

AKLA's material lives in the AKLA Project Hub: the firm's rules and style
sheet, its drafting standards and packs, the precedent library, the law
library of Pakistani statutes, and each project's documents. The connector is
read-only: it gives you that material; you do the work here, in the chat. This
skill does no work of its own. It makes sure the firm's own material is in
front of you before you write.

## Steps

1. **Load the Hub's tools.** If the AKLA Project Hub tools (get_firm_rules,
   search_precedents, search_law_library and the rest) are not already in
   front of you, search your tools for "AKLA Hub" and load them. If no AKLA
   Project Hub connector is connected, tell the lawyer in one line to turn it
   on (Settings → Connectors → AKLA Project Hub → Connect, or the "+" menu
   under the message box → Connectors) and carry on only once it is.

2. **Take the firm's rules.** Call `get_firm_rules` once, with `task` set to
   draft, review or answer, and follow what it returns for the whole task: how
   the firm cites, how it writes (defined terms, numbers, money, dates,
   cross-references, spelling, voice), and that a document is written whole.

3. **Find the project.** When the lawyer names a client, deal or project, find
   it with `list_projects` and read it with `get_project_overview` before
   anything else; its standing instructions are facts and wishes from earlier
   work, and `search_project_documents` / `read_document` give what the
   project's own documents say.

4. **Search before answering or drafting.** `search_precedents`,
   `find_precedent_clauses` and `get_clause_examples` for how the firm has
   drafted the point before; `search_law_library` and `read_act_section` for
   the law. Search before saying the firm lacks something. Cite every passage
   you rely on as [Source n] with the Act or document it comes from, and
   quote a statute only from a passage in front of you.

5. **Draft from the firm's standard.** `list_document_types` says whether the
   firm has a standard or pack for the kind of document. With one,
   `read_standard` or `open_standard_for_filling` (the standard paragraph by
   paragraph with its blanks numbered); ask the drafting questions from
   `get_drafting_decisions` one at a time; then write the document here, in
   the standard's own words with the deal's facts in its blanks, as a Word
   file when the lawyer wants one. Without a standard, draft from the
   precedents and the style sheet. Run `check_text` on the draft and fix what
   it finds before handing it over.

6. **Say what you followed.** Name the standard and the precedents you drew
   on, and mark any clause the firm's precedents do not have.

Other skills still apply alongside this one (a memo's format, a due-diligence
volume's format, a deck): use them for the shape. Nothing is filed into the
Hub from here; the lawyer puts the finished document where it belongs.
