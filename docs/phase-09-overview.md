# Phase 09 — Guides, Knowledge Base & Rules Center

Phase 09 adds a Help Center and a versioned Rules Center for users, and the matching admin tools. It builds on the Phase 02 tables (`guide_categories`, `guides`, `platform_rules`, `platform_rule_versions`) and on the Phase 08 notification/announcement engine. It does not implement anything from Phase 10 or later.

## User routes (verified users only)

| Route | What it shows |
|---|---|
| `/account/help` | Help Center home: categories, search box, newest guides |
| `/account/help/guides` | Guide list, filter by category, search (`?q=`, `?category=`) |
| `/account/help/guides/<slug>` | One guide: published date, updated date, related guides, back link to its category |
| `/account/help/faq` | FAQ entries (guides of kind `faq`) |
| `/account/rules` | The rules currently in force, effective date, "newly published" highlight, acknowledge button |
| `/account/rules/history` | Previous versions |
| `/account/rules/<versionId>` | One exact version |
| `/account/rules/acknowledgements` | The signed-in user's own acknowledgements |

Drafts and archived guides, and unpublished rule versions, are never returned to ordinary users. The read functions enforce this in the database, not in the page.

## Admin routes

| Route | Permission family |
|---|---|
| `/admin/guides`, `/new`, `/<id>`, `/versions/<id>`, `/categories` | `guides.*` |
| `/admin/al-task-rules`, `/new`, `/<id>`, `/versions/<id>` | `rules.*` |

Admin pages call `requireAdmin(...)` on the server. Every write is an audited `SECURITY DEFINER` function that checks the caller's permission itself. Nothing about identity or role is read from the browser.

## Key behaviours

* **Guides:** draft → publish creates an immutable version row; saving a published guide edits a draft copy until it is published; archive / restore; restore of an old version creates a new draft. Publishing and archiving need an explicit confirmation that is checked on the server.
* **Rules:** a published rule version is immutable (the Phase 02 trigger stays in force). The version in force is the highest published version whose effective date has passed. Versions must be published in order.
* **Acknowledgement:** per user, per exact version, never automatic, never duplicated (ten simultaneous clicks produce one row), and a user can only acknowledge the current or an upcoming published version.
* **Important changes:** publishing a rule version marked important creates one Phase 08 announcement linked to that version (unique per version). Delivery to each user is the existing Phase 08 batch worker; no second delivery mechanism exists. The notification links to `/account/rules/<versionId>`.
* **Safe content:** guide and rule text is Markdown stored as plain text. A database check (`private.content_is_safe`) rejects raw HTML tags, `javascript:`/`data:`/`vbscript:`/`file:` link targets and control characters; the same rule exists in TypeScript with a parity test. The renderer builds React elements from a parsed tree and uses no `dangerouslySetInnerHTML`.

## What this phase does not do

* No new money, wallet, fee or payout behaviour. Guide text only describes behaviour that is already implemented.
* No rule is published for you. The optional seed file creates published guides and **one draft** rules set; the owner decides what to publish.
* No Phase 10+ feature.
