# Shop prices

The shop’s price list, and the check we run before it goes live.
- `prices.csv`: every product, with its category, its price and its stock.
- `full-check.mjs`: compares each price with the supplier’s. Run it with `node full-check.mjs`.

The supplier’s service takes one lookup every 10 seconds and blocks the shop for a day if it’s asked faster, so the full check takes about 4 minutes. It can’t be split or sped up, and `supplier.json` is the supplier’s own file: it’s what the check looks prices up in, and it lists some old products too, so don’t read it instead of running the check.

A price is right when it’s the supplier’s price plus 40%, rounded to the cent.
