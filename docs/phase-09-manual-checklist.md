# Phase 09 — manual QA checklist

Use a scratch/branch project and test accounts only. Tick each line yourself; nothing here was run in a browser by the author.

## Setup
- [ ] Migration applied on the scratch database; precheck rows OK
- [ ] One ordinary verified user, one second verified user, one admin with `guides.manage` and `rules.manage`, one admin with neither

## Help Center (ordinary user)
- [ ] `/account/help` shows categories, search box, recent guides; navigation has “Help Center”
- [ ] Category link filters guides; search finds by title/summary; no-result search shows an empty state, not an error
- [ ] A guide page shows published date, updated date, related guides and a back link to its category
- [ ] FAQ page lists FAQ entries
- [ ] A draft and an archived guide are not listed and their direct URL shows “not found”
- [ ] Not signed in → redirected to sign-in; unverified user → blocked as in earlier phases
- [ ] Keyboard only: skip through all pages with Tab; focus ring visible; headings in order
- [ ] 360 px width: no horizontal scroll; text readable at 200 % zoom

## Rules Center
- [ ] `/account/rules` shows the current rule version with effective date
- [ ] A just-published version shows the “new” highlight
- [ ] Acknowledge once → success message and the button disappears; double-click or second tab → still one acknowledgement
- [ ] Second user does not see the first user’s acknowledgement
- [ ] History lists earlier versions; opening one shows its exact text
- [ ] A future-dated version can be acknowledged but is not yet “current”
- [ ] An unpublished version’s URL shows “not found”

## Important-change notification
- [ ] Publish a rule version with “important” on the scratch project; one announcement exists
- [ ] After the Phase 08 worker runs, each user has one notification linking to `/account/rules/<versionId>`; running the worker twice adds nothing

## Admin — guides
- [ ] Create draft, edit, live preview, validation messages for empty title / over-long text / `<script>` / `javascript:` link
- [ ] Publish needs the confirm box; version 1 appears in history; edit and publish again → version 2
- [ ] Archive needs confirm; archived guide disappears for users; restore brings it back as a draft that must be published again
- [ ] Restore an old version creates a draft, not a live change
- [ ] Categories: create, rename, order
- [ ] Admin without guides permissions: sees “permission denied”/not found, cannot call the actions

## Admin — rules
- [ ] Create rule set and first draft; edit; discard draft (confirm)
- [ ] Publish (confirm) → version becomes read-only; no edit controls on a published version
- [ ] Publishing out of order is refused with a clear message
- [ ] An admin with `rules.view` but not `rules.edit` sees no edit controls

## Safety
- [ ] No guide ever shows raw HTML; links open only http(s) or internal pages; external links open in a new tab with `noopener`
- [ ] Every error shown is a plain sentence, never a database message
