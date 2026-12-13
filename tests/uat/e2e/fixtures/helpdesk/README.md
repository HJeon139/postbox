# Helpdesk reports

Reports from the helpdesk’s ticket export, for the account managers.
- `export/tickets.csv`: the week’s export, one line a ticket. `status` is open, pending (waiting on the customer) or closed. `last_customer_message` is when the customer last wrote.
- `config/customers.csv`: each customer’s ID, name and account manager. `config/paused.txt`: customers nobody contacts for now.
- `import.mjs`: reads the export and gives the tickets. `node import.mjs` prints what it found.

## Known problems

- Four of the import’s tests fail: some times in the export have no time zone, and the import takes them as this computer’s.
- Customers’ names are spelled more than one way in the export. Their IDs are right.
- `import.mjs` splits a line by hand. It should use a real CSV reader one day.
- The names in `import.mjs` date from the old helpdesk, when a ticket was a “case”.
