# Phase 09 — admin guide

For administrators who maintain the Help Center and the Rules Center. Everything below is done in the app; nothing needs SQL.

## Who can do what

Access is by permission, never by the browser. Roles that already held `guides.manage` / `rules.manage` receive the nine Phase 09 permissions when the migration is applied; no one else does, and no Super Admin is created.

| Permission | Allows |
|---|---|
| `guides.view` / `rules.view` | open the admin lists (read only) |
| `guides.create` / `guides.edit` | create and save guide drafts; `guides.edit` also copies an old version into a new draft |
| `guides.publish` | publish a draft, discard a draft |
| `guides.archive` | archive a guide, and restore an archived guide (it returns as a draft) |
| `guides.categories` | create and edit categories |
| `rules.create` / `rules.edit` | create rule sets and edit the draft version |
| `rules.publish` | publish a rule draft (`rules.edit` discards a draft) |
| `rules.acknowledgements` | see how many users acknowledged each version (counts) |

To give someone access, assign them to a role through the existing role administration. This phase does not grant itself or anyone else any permission.

## Guides (`/admin/guides`)

1. **New guide** → choose category, kind (`guide` or `faq`), audience (everyone / worker / advertiser), title, short summary and Markdown text. The preview beside the editor is the same renderer users see.
2. **Save** keeps a draft; users cannot see it. **Publish** (confirm box) creates the next immutable version and sets the published and updated dates.
3. Editing a published guide edits a draft copy. Users keep seeing the last published version until you publish again.
4. **Version history** lists every published version. “Restore this version” creates a new draft from it.
5. **Archive** hides the guide from users (confirm box). **Restore** brings it back as a **draft**; publish it again to show it to users.
6. If two admins save at the same time, the second gets “changed by someone else — reload”; nothing is overwritten silently.

### Writing rules
* Markdown subset: headings, paragraphs, bold/italic, lists, quotes, code, links. Raw HTML is rejected.
* Links: `https://…`, `http://…` or an internal path starting `/worker`, `/advertiser` or `/account`. Anything else is shown as plain text.
* Write only what the platform really does. Do not state fees, guarantees, payout times or network availability that the product does not show.

## Rules (`/admin/al-task-rules`)

1. Create the rule set once, then a **draft version** with title, text, a one-line change summary, an effective date/time (UTC) and an “important change” switch.
2. Publishing (confirm box) makes the version permanent. A published version can never be edited or deleted; corrections are a new version.
3. Versions are published in order. The version in force is the newest published one whose effective time has passed.
4. Marking a version **important** creates one announcement through the Phase 08 engine, so users receive one notification linking to that exact version. Deliveries happen when the Phase 08 worker runs; publishing twice cannot send twice.
5. Users acknowledge each version themselves. An administrator cannot acknowledge for a user.

## Seed content (optional)

If you ran `supabase/seed/phase09_initial_content.sql`:

* The guides and FAQ entries are **published** and need your review. Two things are deliberately flagged:
  * Prices in the campaign guide are the catalog prices at the time of writing. If the catalog changes, edit and republish that guide.
  * The relationship between each service and each network is not defined in the project documentation, so the guides do not promise any specific service on any specific network; the Create Campaign page is the source of truth.
* The rule set `al-task-rules` contains only a **draft** marked “DRAFT for owner review”. It is a starting point, not legal advice. Replace it with your real rules before publishing; nothing was published or announced for you.


## Phase 14.2 — governance and audit history

Phase 14.2 adds a required internal change reason to every rule draft save, publication and discard. Administrators with the separate `rules.audit` permission can open the rule-specific immutable audit timeline from a rule set. The migration maps `rules.audit` only to existing roles with `rules.manage`; it creates no new role. See `docs/phase-14.2-rules-governance.md` for the audit model and verification steps.
