# Scrubber and stepper

The explorable controls let a person choose how far a process has progressed and read what changed at that step.
1. Open an app using the queue fixture in `tests/browser/kit-explorables.spec.mjs`. At 375 and 1280 px, check it in light and dark. The initial “Running” step shows two waiting jobs, and its caption is readable before any action.
2. Tab to the scrubber. Press Home, Right, and End. At each step the queue count and caption agree. Play advances to Done and stops. A second Play starts at Ready.
3. Turn on reduced motion while playing. Playback stops and the Play button disappears. The slider still works by keyboard.
4. Tab through the stepper, select a named stage and use Previous and Next. The selected marker and caption agree. The boundary button leaves focus in place and has no effect.
5. Verify the app’s recorded pre-display check says it passed.
