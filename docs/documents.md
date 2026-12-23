[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fdocuments.md)

# Documents and assets pack

Corral produces the documentation of a repository from the **templates** of an **assets pack**, like the CLI (`corral docs …`): both read and write the same files.

```
assets pack (<org>.assets)                  repository
 ├ docs/metadata.json   (index)             documentation/v0.1/
 ├ docs/md/NN_Template.md (templates) ──▶    FLP-001_Meeting_Minutes_v0.1.md
 ├ docs/md/schemas/     (diagrams)           FLP-002_System_and_Architecture_v0.1.md
 ├ docs/TEMPLATES.md    (list of templates)
 ├ design/tokens.xml, themes.xml (brand)
 └ visuals/logos/       (logos)
```

## Where Corral finds the pack

In this order: `CORRAL_ASSETS` (environment or `corral.env`, relative to the starter folder), the `corral.docsAssets` setting, then `<org>.assets` or `<org>-assets` in the folder of the clones, its parent or its grandparent (the organization regardless of case), then `assets` or `docs-assets` when they hold `docs/metadata.json`.

## Create the pack when it is missing

**Documents → Templates and brand → Create the pack** (or `corral docs pack create`) offers:

| Choice | Effect |
|---|---|
| On the forge, then clone | creates the private repository `<org>.assets` on the forge (GitHub, GitLab, Gitea, Forgejo), adds it to `repos.txt`, clones it and writes the pack in it |
| Local folder | creates `<org>.local.assets`, `git init`, adds it to `repos.txt` (marked `"local": true` in `docs/metadata.json`) |
| Existing folder | writes `CORRAL_ASSETS` in `corral.env` |

The pack written fits the tool: `docs/metadata.json`, the **34 templates** and the **17 diagrams** of the Flipova kit, `docs/TEMPLATES.md`, a **neutral** `design/` (tokens and light and dark themes, main color `#245B65`, system fonts: it is the brand of no one), **generic logos** in the name of the organization (`logo-cover.svg`, `logo-header.svg`, `logo-footer.svg`, `mark.svg`, `mark.png`, `favicon.png`), a `README.md` and a `.gitignore`. Replace the colors in `design/` and the logos in `visuals/logos/` (same names, or the `images` key of `docs/metadata.json`). Nothing is committed: the files appear in **Changes**.

## Create a document

**New document**: a template of the pack (or the blank base), a reference (proposed: the most used prefix of the repository then the next number, else `CORRAL_DOC_PREFIX`), an optional title (else "product, type of template") and the version. The file is written in `documentation/<version>/<REF>_<Template>_<version>.md`; an existing document is never overwritten.

The automatic fields `[=key]` are filled at once: title, reference, version, date, owner (`git config user.name`), status, organization, repository, product sheet (`corral.product.json`), last commits, branch, address of the repository and of the issues on the forge, last version.

## Fill the fields

**Fill** lists the `[?…]` fields of the document, grouped by section, with the line and the text around:

| Instruction | Input offered |
|---|---|
| `DD/MM/YYYY` | text, **Today** button |
| `Draft / In review / Approved` (2 to 6 choices) | choice buttons |
| long (more than 70 characters) or in a diagram | text area |
| other | text field |

**Save** writes the filled fields (they become normal text); the others stay for later. When the file changed in the meantime (editor, CLI), the save is refused rather than writing at the wrong place: reload.

The menu of a document: open in the editor with the preview, **insert a diagram** of the pack after a section, **refresh the automatic fields**, change the **status**, preview and export (Markdown, HTML, PDF, per audience), **remove** (moved to the backups, never deleted).

## Versions

The documents of the same version live together in `documentation/vX.Y/`. **New version** copies every document into the next version, refreshing `doc.version` and `doc.date`; an existing version is never overwritten.

## Without a chosen repository

The Documents screen still shows the **templates and the brand** of the assets pack (they apply to the whole organization) and gives access to the **Style** screen; choosing a repository opens its documents.

## Reference of the documents

The reference of a new document is filled according to the chosen template: `PREFIX-CODE-NNN`. The prefix comes from `CORRAL_DOC_PREFIX` (`corral.env`), else from the most used prefix of the repository; the code comes from the template (ARC for architecture, SPC for specifications, GST for getting started, REF for reference, FAQ, REL for release notes…); the number is the next free one for this prefix and this code. Changing the template changes the proposed reference, as long as you have not edited it.

## The editor

A document opens in the **editor**: what you see is what is exported. Each block of the document (section, diagram) is a card:

- **Formatted text**: paragraph style (text, headings 1 to 3, quote, code block), bold, italic, strikethrough, code, link, bulleted and numbered lists, table, horizontal rule, image;
- **Text with fields**: the fields to fill are chips; a click writes the value at its place. **[?]** adds a field to fill, **[=]** an automatic field (title, version, date, organization, repository…); the automatic fields and the comments of the templates are kept as they are;
- **Diagrams**: the Mermaid source on the left, the preview on the right, updated while typing; a caption per diagram;
- **Images**: copied next to the document (`documentation/vX.Y/assets/`), under a safe name;
- **Per block**: who reads it (everyone, team and above, internal and audit, audit only), new section, new diagram, diagram of the pack, removal (the cover page is locked: Corral fills it).

**Versions.** When the document is already committed in the last version, Corral asks where the changes go: **start the next version** (each document of the version is copied, with its images, dates and version refreshed, then your changes are applied to the copy; the previous version stays as it is), or keep them in the current version. A document in progress (changed, not committed yet) is saved without a question. Each save is traced in `documentation/vX.Y/CHANGES.md`: date, author, document, original version, and the difference of each changed block.

**Save** (or Ctrl+S) writes only the changed blocks, in Markdown: the rest of the file does not change by a byte. When the file changed on disk in the meantime, the save is refused rather than overwriting. The **Fields to fill** mode stays available to fill the fields one by one.

## Consolidated documentation

**Consolidated documentation** (Documents tab, or `corral docs consolidate --repo <name>`) assembles every document of the version into **one complete document**, in `.corral/out/docs/<repository>/`:

| Element | Content |
|---|---|
| Cover page | cover logo of the pack, organization, title, version, date, distribution and what it allows |
| Table of contents | each document and its sections, with links; remaining fields for internal and audit |
| Documents | one per page on paper; Mermaid diagrams drawn, images copied |
| Document tracking | internal and audit: status, fields to fill, modification date (and source file for audit) |
| On paper | header (organization, title, distribution) and footer (distribution, repository, version, page number) on each page except the cover |

The **brand** of the pack applies: main color, fonts (`design/tokens.xml`, and the font files of the `fonts/` folder of the pack), logos (`images` of `docs/metadata.json`). The **audience** decides the content: blocks meant for a higher audience are removed, secrets and email addresses masked, and for the public the internal addresses too.

| Audience | For whom |
|---|---|
| Public | free distribution |
| Team | the teams of the project |
| Internal | the organization, with the document tracking |
| Audit | everything, with the document tracking and the sources |

The files: `README.md` (readable on GitHub), `README.html`, `README.pdf` on request (Chrome or Edge), `README.css`, `assets/`, `index.json`, and `docs/INDEX.md` for the fleet.

**Export a document** (menu of a document, or the Publishing tab) produces the same layout for that document only, `<REF>-<audience>.html`, `.pdf` or `.md`, in the same folder, then opens it. There is no dialog or notification to close: the buttons stay available during and after the export.

## Publishing

The **Publishing** tab covers the export filtered by audience (`internal`, `team`, `audit`, `public`), the preview, the DeepL translation of the public text, the review of the translations segment by segment, and the generation of a site (Docusaurus, MkDocs, VitePress, mdBook, Sphinx).

## As commands

```
corral docs pack                               # where the pack is, what it holds
corral docs pack create
corral docs list --repo flipova.api
corral docs new --repo flipova.api --template 22 --ref FLP-010
corral docs fields --repo flipova.api --ref FLP-010
```
