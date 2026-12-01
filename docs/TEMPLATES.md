# Word templates

PIToolkit makes four Word documents from the records in a case: an **invoice**, a **proof of service**, an **investigation report** and a **surveillance log**. Each is made by filling in a template, which is an ordinary Word file. The app ships with its own templates (in `templates/`), and the investigator can replace any of them with their own.

## How a template works

A template is a normal `.docx` file. Wherever a value from the app should go, the template has a **tag**: a name in curly braces, such as `{invoice_number}` or `{client_name}`. When the app fills the template, each tag is replaced by its value, in the tag's own font and style. A tag the app does not know, or one with no value, is left empty.

Opened in Word with nothing filled in, each tag reads as a blank to type over, so a template can also be filled in by hand.

Two kinds of tag mark a part of the document rather than a value:

| Tag | What it does |
| --- | --- |
| `{#name}` … `{/name}` | For a **list** (such as the lines of an invoice): repeats what is between once for each item. Put `{#lines}` and `{/lines}` in different cells of one table row, and the whole row is repeated for each line. For a **value**: shows what is between only when the value is set (not empty, and not "no"). |
| `{^name}` … `{/name}` | Shows what is between only when the value is **not** set, or the list is empty. For example `{^has_attempts}No attempts were recorded.{/has_attempts}`. |

When `{#name}` and `{/name}` are each alone in their own paragraph, those two paragraphs disappear from the finished document. Inside a list, a tag means that item's value: inside `{#lines}` … `{/lines}`, `{amount}` is each line's amount.

Rules a template must follow:

- A tag is letters, digits and underscores only, starting with a letter: `{bill_to_name}`. Anything else in braces, such as `{x.toString()}` or `{a + b}`, is refused with a message naming the tag. A template can never run code.
- Every `{#name}` needs a matching `{/name}` after it.
- `{@name}` (raw Word code) is not allowed.
- Text the app puts in is always plain text. A value that contains `<`, `&` or braces appears exactly as typed; a line break in a value starts a new line.

## Using your own templates

1. In **Settings › Document templates**, choose a folder for your templates.
2. Choose **Copy the built-in templates into this folder**. This never replaces a file already there.
3. Open the copies in Word and change them as you like: fonts, layout, wording, your logo. Keep the tags where their values should go. You can delete any tag you do not want, and add any tag listed below.
4. Keep the file names: `invoice.docx`, `proof-of-service.docx`, `investigation-report.docx`, `surveillance-log.docx`. A file with one of these names in your templates folder is used instead of the built-in one; any document without its own file uses the built-in template. The Documents tab of each case says which template is in use.

If the templates folder cannot be reached (a network drive that is offline), the app uses the built-in templates and says so.

To rebuild the built-in templates after changing `templates/build-templates.mjs`, run `npm run templates`.

## Values on every document

Your business details, from Settings.

| Tag | What it holds | Example |
| --- | --- | --- |
| `{business_name}` | The business name. If none is set, the investigator's name. | Northgate Investigations |
| `{business_details}` | The lines under the business name: the investigator and license number, the address, then phone and email. Lines with nothing in them are left out. | Jane Q. Smith, License no. PI 28841<br>410 J Street, Suite 200<br>Sacramento, CA 95814<br>(916) 555-0110 · jane@northgate.example |
| `{investigator_name}` | The investigator's name. | Jane Q. Smith |
| `{license_number}` | The investigator's license number. | PI 28841 |
| `{business_address}` | The business address, on as many lines as it was typed. | 410 J Street, Suite 200<br>Sacramento, CA 95814 |
| `{business_phone}` | The business phone number. | (916) 555-0110 |
| `{business_email}` | The business email address. | jane@northgate.example |

Dates are written out in full (`November 24, 2026`), except in the narrow date columns of the invoice lines, the attempts and the log, which use the short form (`Nov 24, 2026`). Times are on a 12-hour clock (`2:15 PM`) and money is in dollars (`$1,250.00`, or `-$50.00` for a discount).

## Invoice (`invoice.docx`)

Made for one invoice, from the invoice screen or the case's Documents tab.

| Tag | What it holds | Example |
| --- | --- | --- |
| `{invoice_number}` | The invoice number. | INV-1001 |
| `{issue_date}` | The invoice date. | November 26, 2026 |
| `{due_date}` | The due date; empty if none. | December 26, 2026 |
| `{status}` | Draft, Sent, Paid or Void. | Sent |
| `{is_void}` | Set when the invoice has been voided. Use as `{#is_void}` … `{/is_void}`. | |
| `{is_paid}` | Set when the invoice has been paid. Use as `{#is_paid}` … `{/is_paid}`. | |
| `{paid_date}` | The date it was paid; empty unless paid. | December 3, 2026 |
| `{bill_to_name}` | Who the invoice is for. | Marlow & Pierce LLP |
| `{bill_to_address}` | The bill-to contact's address; empty if no contact is chosen or it has no address. | 1200 K Street, Suite 400<br>Sacramento, CA 95814 |
| `{case_title}` | The case. | Harlow v. Brennan Logistics |
| `{client_reference}` | The client's own reference for the case; empty if none. | MP-2026-118 |
| `{lines}` | The list of lines, in the order the invoice screen shows them: time, expenses, service fees, then lines typed onto the invoice (such as a discount). Each line has the five values below. | |
| `{date}` | (each line) The date of the work or expense; empty for service fees and typed lines. | Nov 20, 2026 |
| `{description}` | (each line) What it is for. | Surveillance at the subject's home |
| `{quantity}` | (each line) The time worked, for time; otherwise empty. | 7 h 30 min |
| `{rate}` | (each line) The hourly rate for time, `Flat fee` for a service fee, otherwise empty. | $85.00/hr |
| `{amount}` | (each line) The amount. | $637.50 |
| `{total}` | The total. For a draft, worked out from its lines now. For an invoice that has been sent, the total stored when it was sent, which never changes. | $1,089.80 |
| `{total_note}` | Empty, unless the lines listed no longer add up to the total stored when the invoice was sent (for example, a voided invoice whose items went back to unbilled). Then it says so. | The lines listed add up to $1,139.80. The total is $1,089.80, as recorded when this invoice was sent. |
| `{notes}` | The invoice's notes. | Please pay by check. |

## Proof of service (`proof-of-service.docx`)

Made for one service job, from the job screen or the case's Documents tab. For a job that was not served (still open, not served or cancelled), the same template makes a **record of service attempts**, and `{document_title}` says so.

Each time it is made you choose whether to **include the notes on each attempt**, since they can hold private remarks. When you leave them out, every attempt is still listed with its date, time, address and outcome; only its notes are left empty.

The built-in template states the recorded facts and has a signature block. It contains no declaration or legal wording: in its place is the line **[Add the declaration your court requires]**, for you to replace in your own template with the wording your court requires.

| Tag | What it holds | Example |
| --- | --- | --- |
| `{document_title}` | `Proof of service` for a served job, otherwise `Record of service attempts`. | Proof of service |
| `{case_title}` | The case. | Harlow v. Brennan Logistics |
| `{court}` | The court. | Superior Court of California |
| `{county}` | The county. | Sacramento |
| `{state}` | The state. | California |
| `{court_case_number}` | The court case number. | 26CV004512 |
| `{jurisdiction}` | For a case from the first test version: the jurisdiction as typed then, when none of court, county and state is set. Otherwise empty. | Placer County |
| `{client_name}` | The client. | Marlow & Pierce LLP |
| `{documents}` | The documents to be served, as typed. | Deposition subpoena<br>Notice of deposition |
| `{recipient_name}` | Who is to be served. | Martin Okafor |
| `{service_address}` | The address given for service. | 88 Elm Court, Elk Grove, CA 95624 |
| `{court_date}` | The date the matter is to be heard in court, from the job; empty when none is set. The built-in template does not print it. | December 18, 2026 |
| `{served}` | Set when the papers were served. Use as `{#served}` … `{/served}` for the service details, and `{^served}` … `{/served}` for the outcome of a job not served. | |
| `{status}` | Served, Not yet served, Not served or Cancelled. | Served |
| `{served_date}` | The date served; empty if not served. | November 22, 2026 |
| `{served_time}` | The time served; empty if not served. | 7:40 AM |
| `{service_method}` | How it was served. | Personal service |
| `{served_address}` | The address where the papers were served. | 88 Elm Court, Elk Grove, CA 95624 |
| `{person_served}` | Who was handed the papers. | Martin Okafor |
| `{relationship}` | That person's relationship to the recipient. | Spouse |
| `{person_description}` | The description of the person served. | Male, about 50, gray hair |
| `{outcome_notes}` | For a job not served: the notes on the efforts made, or why it was cancelled. Empty for a served job. | Moved out in October. |
| `{attempts}` | The list of attempts, oldest first. Each has the six values below. | |
| `{number}` | (each attempt) 1 for the first attempt, and so on. | 1 |
| `{date}` | (each attempt) The date. | Nov 21, 2026 |
| `{time}` | (each attempt) The time. | 6:05 PM |
| `{address}` | (each attempt) The address. | 88 Elm Court, Elk Grove, CA 95624 |
| `{outcome}` | (each attempt) What happened. | No answer |
| `{notes}` | (each attempt) Notes. Empty for every attempt when the notes are left out. | Lights on, no answer. |
| `{has_attempts}` | Set when there is at least one attempt. | |
| `{include_notes}` | Set when “Include the notes on each attempt” was ticked (it is, unless you untick it). Use as `{#include_notes}` … `{/include_notes}` around a table with a Notes column, and `{^include_notes}` … `{/include_notes}` around one without, as the built-in template does. | |
| `{attempt_count}` | How many attempts. | 2 |
| `{server_name}` | The server: the investigator's name from Settings. | Jane Q. Smith |
| `{server_license_number}` | The server's license number from Settings. | PI 28841 |

## Investigation report (`investigation-report.docx`)

Made for one case, from the case's Documents tab, where you choose which sections to include. Findings and Conclusion are headed sections left blank for you to write in Word.

| Tag | What it holds | Example |
| --- | --- | --- |
| `{case_title}` | The case. | Harlow v. Brennan Logistics |
| `{client_name}` | The client. | Marlow & Pierce LLP |
| `{client_reference}` | The client's reference. | MP-2026-118 |
| `{case_type}` | The kind of matter: Civil, Insurance defense, Criminal defense, Domestic, Juvenile, Probate, Missing person or Other. Empty when not set. | Insurance defense |
| `{services}` | The services provided on the case, in one line. Empty when none is ticked. | Surveillance, Background check |
| `{case_status}` | Open, On hold or Closed. | Open |
| `{court}`, `{county}`, `{state}`, `{court_case_number}`, `{jurisdiction}` | As on the proof of service. | |
| `{report_date}` | The date the report was made. | November 27, 2026 |
| `{prepared_by}` | The investigator and license number. | Jane Q. Smith, License no. PI 28841 |
| `{include_summary}` | Set when the Summary section was chosen. | |
| `{case_summary}` | The case summary. | Surveillance of the claimant. |
| `{include_surveillance}` | Set when the Surveillance section was chosen. | |
| `{sessions}` | The surveillance sessions, oldest first. Each has the values below. | |
| `{number}` | (each session) 1 for the first session, and so on. | 1 |
| `{date}` | (each session) The session date, with the day of the week. | Friday, November 20, 2026 |
| `{subject}` | (each session) The subject. | Robert Harlow |
| `{location}` | (each session) Where it took place. | 2217 Fair Oaks Blvd |
| `{investigator}` | (each session) Who watched. | Jane Q. Smith |
| `{conditions}` | (each session) Weather and light. | Clear, 54°F |
| `{started}` | (each session) The start time; with its date if that is not the session date. | 6:30 AM |
| `{ended}` | (each session) The end time; with its date if that is not the session date. | 1:30 AM on Wednesday, November 25, 2026 |
| `{entries}` | (each session) The log entries, in time order. Each has `{time}`, `{observation}` and `{location}`. | |
| `{time}` | (each entry) The time; with its date underneath if that is not the session date. | 8:41 AM |
| `{observation}` | (each entry) What was observed. | Subject went inside. |
| `{has_entries}` | (each session) Set when the session has log entries. | |
| `{summary}` | (each session) The session summary. | The subject left home once. |
| `{include_evidence}` | Set when the Evidence section was chosen. | |
| `{evidence}` | The evidence, oldest collected first; items with no date last. Each has the values below. | |
| `{title}` | (each item) The title. | Video of the subject lifting cement bags |
| `{kind}` | (each item) Social media search, Photo, Video, Document, Site survey or Other. | Video |
| `{collected}` | (each item) When it was collected. | November 20, 2026 at 9:05 AM |
| `{source}` | (each item) Where it came from. | Recorded by Jane Q. Smith |
| `{description}` | (each item) The description. | Two clips. |
| `{site_lighting}`, `{site_traffic}`, `{site_measurements}` | (each item) For a site survey: lighting, traffic and measurements. | Dock edge 48 in high |
| `{session}` | (each item) The surveillance session it came from, if any. | Session 1, November 20, 2026 |
| `{files}` | (each item) The names of its files in the case folder, one per line. | IMG_0412.MOV |
| `{include_service}` | Set when the Service of papers section was chosen. | |
| `{service_jobs}` | The case's service jobs, in the order they were added. Each has the values below. | |
| `{recipient}` | (each job) Who was to be served. | Martin Okafor |
| `{documents}` | (each job) The documents. | Deposition subpoena |
| `{status}` | (each job) Served, Not yet served, Not served or Cancelled. | Served |
| `{result}` | (each job) When and how it was served, or how many attempts were made. | Served November 22, 2026 at 7:40 AM, by personal service. |
| `{has_service_jobs}` | Set when the case has service jobs. | |
| `{include_findings}` | Set when the Findings section was chosen. | |
| `{include_conclusion}` | Set when the Conclusion section was chosen. | |

## Surveillance log (`surveillance-log.docx`)

Made from the case's Documents tab, for one session or for every session of the case (you choose), or from a session's own screen for that session. Sessions are numbered oldest first, as in the investigation report, so "Session 2" is the same session in both.

| Tag | What it holds | Example |
| --- | --- | --- |
| `{case_title}` | The case. | Harlow v. Brennan Logistics |
| `{client_name}` | The client. | Marlow & Pierce LLP |
| `{client_reference}` | The client's reference. | MP-2026-118 |
| `{court}`, `{county}`, `{state}`, `{court_case_number}`, `{jurisdiction}` | As on the proof of service. | |
| `{covers}` | Which sessions the log covers. | All 2 sessions, oldest first |
| `{total_length}` | For a log of every session: the time of all the sessions with a start and an end, added up, saying how many have no length. Empty for a log of one session. | 12 h |
| `{report_date}` | The date the log was made. | November 27, 2026 |
| `{prepared_by}` | The investigator and license number. | Jane Q. Smith, License no. PI 28841 |
| `{sessions}` | The sessions the log covers, oldest first. Each has the values below. Empty when the case has none. | |
| `{number}` | (each session) Its number among all the case's sessions, oldest first. | 1 |
| `{date}` | (each session) The session date, with the day of the week. | Friday, November 20, 2026 |
| `{started}` | (each session) The start time; with its date if that is not the session date. | 6:30 AM |
| `{ended}` | (each session) The end time; with its date if that is not the session date. | 1:30 AM on Wednesday, November 25, 2026 |
| `{length}` | (each session) How long it lasted; empty when it has no start or no end time. | 7 h 30 min |
| `{subject}` | (each session) The subject. | Robert Harlow |
| `{location}` | (each session) Where it took place. | 2217 Fair Oaks Blvd |
| `{investigator}` | (each session) Who watched. | Jane Q. Smith |
| `{conditions}` | (each session) Weather and light. | Clear, 54°F |
| `{entries}` | (each session) The log entries, in time order. Each has `{time}`, `{observation}` and `{location}`. | |
| `{time}` | (each entry) The time; with its date underneath if that is not the session date. | 8:41 AM |
| `{observation}` | (each entry) What was observed. | Subject went inside. |
| `{has_entries}` | (each session) Set when the session has log entries. | |
| `{summary}` | (each session) The session summary. | The subject left home once. |
