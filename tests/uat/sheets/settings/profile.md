# Settings: Profile

**Where:** Settings › Profile. Your initials in the top bar open Settings on it.

## Why it exists

Agents call you “the person”, and nothing tells one that a GitHub login on a pull request, a commit’s author and the person in the room are the same one (#558). Here you say who you are, in your own words, and agents are told.

## Expected functionality

- **Name** starts as your computer’s account’s name, and the line under it says so, and that agents aren’t told it until you save. Once you have saved, it holds what you saved: a name you emptied stays empty.
- **Also written as**: other names that are yours, one a line, as “github: your-login” or “git: Your Commit Name”. A line with no kind Postbox knows is kept as “other”. Up to 12; a thirteenth is refused, saying so, and what was saved stays.
- **Preferences**, **Time zone** and **Pronouns**: free text, each one line once saved.
- Every field is optional, and each stops at its bound as you type, so a save never cuts what you see.
- **Save profile** says “Profile saved”, and agents read it from their next turn, in a conversation that’s already running too.
- **What agents are told** shows the turn’s own lines as saved, or “Nothing yet: agents call you ‘the person’.” The line under it says that clearing a field stops Postbox telling agents, that an agent that already heard it may remember it in that conversation, and that a new conversation starts clean.
- With nothing saved, agents are told nothing of you, whatever the account’s name. Your messages still come from “The person”.
- The top bar’s initials follow the name you saved, else the account’s.
- A save answered after you’ve moved to another tab, or left this tab and come back, or closed Settings, doesn’t replace what you’re typing there (#2766). `npx playwright test tests/browser/settings-tab-answers.spec.mjs` checks it.
- Save profile sends only the fields you changed since the tab opened or your last save, and before your first save the Name too, as its help says; with none, it says “Nothing to save” and sends nothing. Text the server stores in its own form, a trailing space or two lines of Preferences, isn’t a change once saved. A field another page saved meanwhile keeps what it shows and isn’t sent, with no notice. Where you changed that field too, a line under it names their value, “Another page changed this to “they/them”. Save puts yours in its place.”, with Use theirs. What you type while a save is on its way stays when its answer lands, and a lost answer of an earlier save leaves the tab alone while a save of its own is on its way (#2794). `npx playwright test tests/browser/settings-kept-2794.spec.mjs tests/browser/settings-sent-2794.spec.mjs tests/browser/settings-other-page-2794.spec.mjs tests/browser/settings-lost-answers-2794.spec.mjs` checks it.

## Steps to reproduce

1. Run Postbox on a data folder of its own (`node server/index.mjs --port 4181 --data /tmp/pb-uat-profile --fresh`) and open <http://127.0.0.1:4181/>. Press your initials in the top bar.
2. Set Name to “Robin”, put “github: robin-example” under Also written as, and press Save profile.
3. Empty Name, press Save profile, close Settings and open it again from your initials.

**Pass if:** Settings opens on Profile with Name holding your account’s name and “Nothing yet” under What agents are told; after the first save it lists “- Name: Robin” and “- Also written as: robin-example (github)” and the top bar reads “R”; after the second, Name is still empty when you come back.

## Accessibility

- Settings opens with keyboard focus on the Profile tab, the one that’s open.
- Each field’s help is its description (`aria-describedby`), and the top bar’s button is named “Settings”, whatever initials it shows.

## How to check

`npx playwright test tests/browser/profile.spec.mjs`, at 1280 and 375 px, with the axe audit. With real agents: `node tools/uat-run.mjs --scenario profile --max-turns 30 --budget 2 --max-cost 8 --file no`.
