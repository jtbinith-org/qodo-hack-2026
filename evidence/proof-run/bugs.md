# The 12 real bugs found in review during the proof run

Each one was a High or Medium (or a Low the reviewer reproduced) found by Qodo's local review before the push, Qodo's PR review or the blind review (a second AI reviewer that never sees Qodo's findings). The reviews are on each ticket's PR: [#239](https://github.com/jtbinith/qodo-hack-2026/pull/239) (#124), [#243](https://github.com/jtbinith/qodo-hack-2026/pull/243) (#81) and [#249](https://github.com/jtbinith/qodo-hack-2026/pull/249) (#82). The runner logs each round in [events.log](events.log) (search for `local review of` and `blind review of`).


| Ticket | Found by | Severity | Bug | Outcome |
|---|---|---|---|---|
| #124 | Qodo, local | Medium | Brief absences lose messages after a retry | Fixed test first, merged in #239 |
| #81 | Qodo, local | High | Tidy up can leave a photo off-screen | Fixed test first |
| #81 | Qodo, local | Medium | Small screens reject their own prints | Fixed test first |
| #81 | Qodo, local | Medium | A brief window shrink moves my prints for good | Fixed, then replaced by my simpler design (D-25) |
| #81 | Blind review | Medium | A shrinking screen merges two decks pushed to the same spot | Fixed test first |
| #81 | Blind review | Low | Tidy up merges separate decks it fits to the same spot | Fixed test first |
| #81 | Blind review | — | A photo added after a shrink splits off from its deck | Fixed by the simpler design, merged in #243 |
| #82 | Blind review | Medium | A Move chosen by touch froze every later tap | Fixed test first, on #82's branch |
| #82 | Blind review | Medium | A Mac Ctrl+click opens the actions and also opens or saves the deck | Fixed test first, on #82's branch |
| #82 | Blind review | Low | A right-click mid-drag opens the actions | Fixed test first, on #82's branch |
| #82 | Qodo, PR | Medium | A carry started from the keyboard can only end with Esc | Fixed test first, on #82's branch |
| #82 | Blind review | Medium | A Mac Ctrl+click during a carry drops it | Fixed test first, on #82's branch |

Not counted: Qodo's half-right finding on #81 and the 2 findings still open on #82 when I stopped it.
