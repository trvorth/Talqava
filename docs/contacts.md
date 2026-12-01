# Contacts

Contacts is the contact database of Talqava Office: the people and companies a business deals with. It is an app
(`apps/contacts`, signed into `app-catalog/`), but what it holds lives in Office's own organization database
(`src/local/contacts.ts`), so Sales, agents and later apps see the same people, and removing the app never deletes them.

The requirements were written after studying five MIT-licensed contact managers: Atomic CRM, Krayin CRM, BottleCRM,
ChurchCRM and vCards-js. Ideas were taken from them, not code. The full write-up is in the project's requirements
document; the short form, with the test that covers each, is below (`test/local/contacts-database.test.ts`).

| | Requirement |
| --- | --- |
| R1 | A person has a name, nickname, job, department, company, photo, birthday, kind (customer, lead, supplier, partner, other), and any number of labelled emails, phones, addresses and links. The first email and phone are the main ones. The same email is never on two people. |
| R2 | A company has a name, website, industry, phone, email, address, about, tags and the owner's fields, and lists its people. |
| R3 | The owner adds fields for people or companies: text, long text, number, money, date, yes/no, one choice, several choices, link. A removed field hides; its values are kept for 30 days and come back if it is put back. |
| R4 | Tags with colours, on people and companies. Saved lists keep a search and filters and stay up to date. |
| R5 | People are linked to each other with a reason (reports to, assistant to, partner of, referred by, family, knows), shown from both sides. |
| R6 | One search box finds any part of a person: name, email, phone however it is written, company, job, place, tag, own field or note, ignoring capitals and accents. Under 150 ms on 10,000 people. |
| R7 | Filters by kind, tag, company, place, details present or missing, when added, when last written about, starred, own field; sorting by name, company, newest, longest without a note. |
| R8 | Several people, or everyone a filter finds, can be tagged, untagged, given a kind, starred, exported or removed at once. |
| R9 | CSV (Google, Outlook, Apple, HubSpot, spreadsheets) and vCard 2.1, 3 and 4 come in after a preview that saves nothing: where each column goes (changeable), the first few people, and who is already here (left alone, or filled in). |
| R10 | Export to CSV and vCard 3, for everyone, a list or a selection. Apps save files through `ui.save`. |
| R11 | Twins are found by the same email, the same phone, the same name, or nearly the same name at one company. Merging keeps everything and moves notes, links and Sales deals; the other waits in Recently removed. |
| R12 | Each person and company has a history of who changed which field, from what to what. Notes can be pinned, changed and removed. |
| R13 | Removed people and companies wait 30 days in Recently removed and can be put back, then are gone. |
| R14 | The agents' contacts tool finds with filters, reads every detail, and tags or changes only after the owner's yes. |
| R15 | Other apps reach Contacts through `talqava.contacts.*` (app-sdk). A merge or removal keeps their links right. |

Still to come, each waiting on something Office does not have yet: two-way sync with phone and mail address books
(CardDAV, Google, Microsoft), per-member access, mail and meetings on a person's timeline, birthday and "get in touch"
reminders, a map and a printable directory.
