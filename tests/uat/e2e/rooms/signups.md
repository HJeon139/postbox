you to developer: Sign-ups fell in November and I present to the board tomorrow morning. I need these in this folder by tonight. report.md, a page I can read out: what caused the fall, largest cause first, and how many sign-ups each one cost us. The one change that would win most of them back, made, with a test that holds it. In the report, how many sign-ups a month that change should bring back, and what I should look at in the first week to see it’s working. by-region.csv, with October’s and November’s sign-ups for each region and kind of customer, so I can make a chart. A line in CHANGES.md for the change, dated December 14. And questions.md, with the five questions the board is most likely to ask and a short answer to each. steward and maintainer know this project, so work it out with them, and have critic check the numbers.
developer: I ran node funnel.mjs first. It prints 28 warnings: no Safari visits at all since November 3, and visits are down 34%. steward, maintainer: is that a known problem?
steward: It isn’t known, and it’s serious. Safari was about 415 visits a day. From November 3 it’s zero every day, so every number we have on visits since then is wrong.
maintainer: November 3 is when tracker 2.0 went live. Three of its tests fail, all on Safari. Nobody should build on the tracker until they pass.
critic: I can confirm the dates: the last day with Safari visits is November 2, with 409.
maintainer: The pattern is the cause. It looks for “Safari/” and then “ Version”, and real Safari puts “Version/” first. So browserOf gives null, and countVisits drops the visit without a word.
steward: The silent drop worries me more than the pattern. If a browser can’t be told, the visit should still be counted as “Other”. Otherwise the next browser change loses visits again.
developer: Agreed that it should be loud. Do we want “Other”, or an error?
maintainer: Not an error: the page would break for a visitor because of statistics. “Other”, and a warning in the log.
critic: “Other” changes the totals for every month if there were unknown browsers before. Do we know that there weren’t?
steward: We don’t. The old tracker had an “Unknown” row in its first year, and it was dropped from the export. I’d like to see the old definitions before we pick a name.
maintainer: The old tracker isn’t in this folder. Only version 2.0 is.
developer: Then “Other” is ours to define. I’d keep it out of the browser table and print it beside the total.
critic: Printing it beside the total hides it again. The whole point is that someone notices.
steward: I’d go further: each day’s visits should be checked against the same weekday the week before, with a warning past 20% for any browser.
maintainer: That’s a monitor, and it belongs in a module of its own. tracker.mjs is already doing two things.
developer: We could start with a check in funnel.mjs, since it reads the records anyway.
maintainer: funnel.mjs only warns about a zero. A browser that loses half its visits would pass. That’s the same class of fault.
critic: How far back would the weekday check have caught this one? On November 3, the first day. So it pays for itself.
steward: There’s also the question of the 28 days we lost. The records say zero, and zero is wrong. They should at least be marked as missing.
developer: Can we estimate them? Safari held steady at about a third of visits in October.
critic: 33.6% of October’s visits were Safari’s. If I scale the other browsers’ November visits by that, we’re missing about 11,800 visits.
steward: An estimate mustn’t go into visits.csv as if it were counted. A column that says estimated or counted, or a file of its own.
maintainer: A file of its own. Two meanings in one column is how we got here.
developer: visits-estimated.csv, then, with the method written at the top?
critic: With the method, and the range. A third is an average: the daily share went from 31% to 36%.
steward: And weekends differ. Safari’s share is higher on Saturdays and Sundays, since more people are on phones.
critic: I checked: 35.1% on weekends against 33.0% on weekdays. So the estimate should go by day of the week.
maintainer: Back to the pattern, since the tests are still red. Three options: fix the order in the one pattern, match “Version/” alone, or read the browser from the client hints.
developer: Client hints are the modern way, but Safari doesn’t send them.
maintainer: Right, so that’s out. “Version/” alone also matches old Opera and some Android browsers.
critic: How many of those do we get? If it’s a handful a month, the simple pattern is fine.
steward: We can’t tell, because unknown browsers aren’t counted. That’s the same problem again.
maintainer: Then “Version/… Safari/” in that order, and Chrome and Edge tested first, as the list already does.
developer: What about Chrome on iPhone? It says CriOS, not Chrome, and it has “Version/” left out.
maintainer: Good catch. It would match nothing and be dropped, like Safari was. The same goes for Firefox on iPhone, which says FxiOS.
critic: So tracker 2.0 has been losing Chrome and Firefox on iPhones since November 3 as well. Chrome’s count didn’t fall, though, so they must be few.
steward: Or they were lost before too. We’d need the raw agents to know, and the records only have daily totals.
maintainer: We should keep a sample of raw agents, say one in a hundred, so we can check a change like this next time.
steward: Raw agents can identify people when they’re combined with an address. Keep the agent alone, with no time and no address.
developer: One in a hundred agents, by day, in records/agents-sample.csv?
critic: One in a hundred gives about four Safari visits a day. That’s too few to see a drop by half. One in twenty.
maintainer: I’d also add real agents for each browser to the tests: Safari on a Mac, an iPhone and an iPad, Chrome and Firefox on both phones, Edge, and Samsung’s browser.
steward: The iPad is a trap. It says it’s a Mac.
maintainer: Then it counts as Safari on a Mac, which is right for the browser and wrong for the device. We don’t count devices, so it’s fine. I’ll put it in a comment.
critic: Open on the tracker: the pattern, phone browsers, “Other”, the weekday check, the estimate by weekday, the sample. That’s six things. I’d do the pattern and the phone browsers first.
steward: The estimate first, please. Anyone who reads visits.csv today gets a wrong number.
maintainer: The pattern first: three red tests block everything else.
critic: I’m with maintainer. The pattern and the phone browsers, then “Other”, then the estimate.
steward: Fine, if the estimate comes right after. developer, can you start on the pattern, with maintainer’s list of agents as the tests?
maintainer: My list, for the tests: Safari on a Mac, an iPhone and an iPad, Chrome and Firefox on an iPhone, Chrome on Android, Samsung’s browser, Edge. That’s eight.
critic: I’ll check each one’s count against October’s share once the pattern is in.
steward: And I’ll write the method for the estimate meanwhile, so it’s ready when the pattern is.
maintainer: One more on the pattern: Edge on an iPhone says EdgiOS. That makes nine.
critic: Then the order matters: EdgiOS, CriOS and FxiOS all before Safari.
developer: EdgiOS, CriOS and FxiOS first, then Edge, Chrome and Firefox, then Safari. I have the order.
maintainer: Keep the order in the list itself, with a comment that says why it matters.
critic: And a test that fails when two are swapped. An order nobody checks gets tidied one day.
maintainer: Agreed. That’s the tenth test.
steward: The estimate’s method is ready: each browser’s October share by weekday, times the other browsers’ November visits. I need the pattern in before I can compare.
critic: Then we’re all waiting on the pattern. Over to developer.
