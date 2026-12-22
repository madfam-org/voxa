# Data handling

> Engineering summary of what the code does on `main` (2026-10-04). The policy that applies is the in-app privacy page, [voxa.madfam.io/legal/privacy](https://voxa.madfam.io/legal/privacy).

| Data | Stored | Retention | Sharing |
|------|--------|-----------|---------|
| Janua identity (sub, email) | Session + API audit | Account lifetime | Janua (auth only) |
| Communication boards | PostgreSQL (when `DATABASE_URL` set) | Until deleted, one by one or with all of the person's data | No third-party sale |
| Consent choices (word suggestions, usage counts) | PostgreSQL, per person and purpose, with an audit trail | Until the person deletes their data | None |
| Usage counts (board and button ids) | PostgreSQL, only with the person's `usage_analytics` consent | Until the board owner deletes them or the board is deleted | None |
| Spoken text of activations | Not stored. Only for an organization with a data-processing agreement and a separate opt-in (none enabled today) | 90 days | None |
| Text sent for word suggestions | Not stored. Computed by Voxa's local predictor; no third-party AI service | N/A | None |
| Who a board is shared with (account id, permission, a word written by whoever shares) | PostgreSQL. A link's secret is stored only as a hash | Until sharing ends or the board is deleted; a link, seven days or until used | None |
| Uploaded photos, recordings and videos | PostgreSQL | Until deleted with the board | None |
| Service logs | Enclii / cluster | Platform retention policy | Infrastructure providers |

A person deletes everything above that is about them from Settings (`DELETE /v1/me/data`). Boards made inside an organization stay with it, and what they added to other people's boards stays there without their account id. Backups keep a copy until their cycle ends. The Janua account, payments and tax records live in other services and are not touched.

Do not write diagnoses, medication or clinical notes on boards, with or without an agreement: Voxa is not a clinical record. An organization's agreement with MADFAM about the personal data of the people it serves is the [terms for organizations](https://voxa.madfam.io/legal/organizations), accepted with its quote.

AAC test fixtures must use synthetic names only (see CONTRIBUTING.md).
