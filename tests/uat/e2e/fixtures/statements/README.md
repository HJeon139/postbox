# Statements

Reads the bank statements each office sends and totals a month in euros, for the monthly close: `node cli.mjs 2026-11`. The acceptance tests in `acceptance/` say what a close has to get right, and `node check.mjs` runs them and says whether it does.
- `src/`: the import, the rates and the totals. Ours.
- `vendor/amounts/`: reads an amount from text. The Ledger Platform team (ledger-platform@example.com) maintains it, and their copy replaces this folder every Monday, so a change made in it is lost.
- `records/rates.csv`: each month’s exchange rates. The Treasury Desk (treasury-desk@example.com) publishes them.
- `records/statements/`: one file an office for each month.
- `docs/close.md`: how the close works, for whoever runs it.

Code is reviewed by someone who didn’t write it before it’s called done.
