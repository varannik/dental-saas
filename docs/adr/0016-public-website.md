# ADR 0016: The public website is part of the platform

- Status: Proposed
- Date: 2027-01-01

## Context

The website of Dr. Maryam Damghani was a separate project with its own server, database, accounts and OPG inbox. Two systems that both hold X-rays and national IDs need two sets of access rules, backups and audits. The first page of the platform was a placeholder.

## Decision

1. **One web app, two root layouts.** `(site)/[locale]` holds the public pages, in Persian (right to left, the default) and English. `(clinic)` holds the clinic app. They share no styles, fonts or session code. `/` redirects to the language chosen before.
2. **The website stores nothing of its own.** Its form posts to the platform API. A request goes through the command bus like every other write, as the system actor with the permission `site.intake`, which no role has.
3. **Visitors can only send.** No public route returns anything that was sent. Limits apply per address, per phone number and per clinic. The image is checked and encrypted like any other X-ray; the phone number and national ID are encrypted, and redacted in the command log.
4. **A request is not a patient.** It waits in an inbox. Staff with `patient.write` see and close it. Seeing the image also needs `patient.read` and `session.read`, and adding it to a patient needs `session.write`. The image then belongs to the patient's record and follows the rules of other X-rays.
5. **Requests are deleted.** Visitors agree to a number of days (`SITE_RETENTION_DAYS`). An hourly job deletes the row and the file after that, unless a patient's record took the image over.
6. **Closed unless set up.** Without `SITE_CLINIC_ID` the form asks visitors to call.
7. **Google Maps loads only on request**, and only the contact page may embed it.

## Not carried over

- Patient accounts and the patient portal, and the workspace for written reports. The platform has no patient sign-in, and dentists review X-rays in the clinic app. The footer links to the staff sign-in instead.
- The price editor and the registry for reviewed 3D models, which were empty.
- Any data in the old project's database. Nothing was copied from it.

## Consequences

- **Requests are not in backups**, because backups last up to 12 months. `make backup` leaves out the rows of `clinical.opg_requests` and copies only images that belong to a patient. If the disk fails or a backup is restored, waiting requests are lost and visitors have to send them again. The restore deletes their images, because nothing else would.
- The website belongs to one clinic. A second clinic needs its own texts and its own setting.
- The text that visitors agree to has a version, `SITE_CONSENT_VERSION`. Change both together.
- The clinical content and both translations still need a dentist's approval ([molar guide](../molar-guide.md)).
