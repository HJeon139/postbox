# Sign-ups

The sign-up page’s checkout and its visit tracker, with the numbers each records.
- `src/checkout.mjs`: what the checkout asks for before someone can sign up.
- `src/tracker.mjs`: counts visits by browser.
- `records/checkout.csv`: each day’s checkouts, started and completed, by region and kind of customer. A completed one is a sign-up. It comes from billing, so it’s right.
- `records/visits.csv`: each day’s visits by browser, as the tracker counted them.
- `CHANGES.md`: what went live, and when.
- `node funnel.mjs`: October and November, side by side.
