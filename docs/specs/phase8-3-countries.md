# Phase 8.3: countries and the NATIONS CUP (v34)

Why: people pick a team they care about. Today there are 16 invented clubs only.

## The countries
Argentina, Brazil, England, France, Germany, Italy, Spain, Portugal, Netherlands, Croatia, USA, Mexico, Japan, South Korea, Morocco, Nigeria.
- Each: name (16 characters at most), 3-letter code, stars 1-5 and strength in the clubs' range (the spread of stars like the clubs': no country a joke), home and change kit in its familiar colours from the 32-colour palette, a flag, a squad of 8 in the clubs' format.
- **Every player is invented.** Surnames that fit the country, A-Z, up to 9 letters, none of them a well-known footballer's surname from that country. Skin tones and hair mixed in every squad. No federation crests, kit makers, sponsors, or the words FIFA or World Cup anywhere.
- **Flags:** about 12x8 px, drawn in code, palette colours, simplified where 12x8 cannot hold the detail (no coats of arms or writing).
- Squads are fixed data, generated once by a seeded tool as `tools/gen_teams.mjs` did. The engine and the career do not change.

## Where they appear
- **Team pickers:** a third tab, NATIONS, after the two leagues, for 1 PLAYER, 2 PLAYERS (both modes) and online. The flag shows on the rows, in the detail box and on the match-up. A country can play a club. The 16 show as two pages of 8 or a scrolling list, whichever reads better.
- **TOURNAMENT** first asks SUMMER CUP or NATIONS CUP, each with its own CONTINUE. The Nations Cup is the same format with the 16 countries. Same modes: 1 player, versus, together.
- **EXTRAS -> TEAMS** stays the 16 clubs: countries cannot be edited in this version. On the match-up, a country's squad opens to look at only, and says COUNTRIES CANNOT BE EDITED.
- **PLAY NOW** (8.1, when merged): last used may be a country; its opponent is then a country.
- **Records:** matches count as now; TOURNAMENT WINNERS counts for either cup.

## Code
- Ids 16-31 and league 2 in `src/teams/data.js`. Career code (ids 0-7) untouched. The TEAMS save stays 16 clubs, byte for byte: anything that reads edits for an id of 16 or more gets the defaults.
- `src/tournament/logic.js` keeps working in 0-15 with a base id per cup, so the saved format does not change: an existing SUMMER CUP save loads as it is. The Nations Cup has its own key, `floodlight-fives.nations.v1`, with the same strict decoder, and a row in `src/saves.js`.
- The daily challenge and the twelve challenges keep drawing from ids 0-15: the same date gives the same daily as before (check it).
- Online: `PROTOCOL` up by one (4 -> 5: the keepers of v32, docs/specs/keeper-long-shots.md, took 3 -> 4). Both sides check that ids are in range.
- `src/sim/` is not touched.

## Checks
test:teams (data rules, kit clashes for every pairing of all 32 including club v country, keepers, names), test:tournament (whole Nations Cups; old saves; fuzz), test:challenge's daily checks plus a list of dailies compared before and after, test:saves, test:snap, test:teams-ui, test:tournament-ui, then test:online with a country each. Screenshots: the tab, all flags at 4x, match-ups, both cups.
