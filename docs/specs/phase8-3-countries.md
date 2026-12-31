# Phase 8.3: countries and the NATIONS CUP (v35)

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
- Online: `PROTOCOL` up by one. (It was 5 -> 6 when this was built: the keepers of v32, docs/specs/keeper-long-shots.md, took 3 -> 4, and v32.1's club mapping 4 -> 5. The build then waited while 7 went out with the input delay and the direct link, and was released as 8, one step shared with v34.2's slower stamina bar.) Both sides check that ids are in range.
- `src/sim/` is not touched.

## Checks
test:teams (data rules, kit clashes for every pairing of all 32 including club v country, keepers, names), test:tournament (whole Nations Cups; old saves; fuzz), test:challenge's daily checks plus a list of dailies compared before and after, test:saves, test:snap, test:teams-ui, test:tournament-ui, then test:online with a country each. Screenshots: the tab, all flags at 4x, match-ups, both cups.

## Decisions taken
- **Order, stars and strength.** The countries are listed strongest first (16 Spain ... 31 Nigeria), two picker pages of 8. Stars and strengths follow a recent world ranking order, spread over the clubs' range (59-79, 1-5 stars), so the weakest country is level with a mid-table club and none is a joke.
- **Codes.** Morocco is MOR, not MAR: MAR is the career club Marshby Rovers, and codes stay unique across all 32. TEAMS' code check also refuses a country's code (A COUNTRY HAS THAT CODE).
- **Kits.** Green shirts are not allowed on the pitch, so Mexico and Nigeria play in white with green trim (Mexico in green shorts too) and a LIME chip. Italy plays in light blue (SKY), the Netherlands in orange, Germany in white. Every pairing of the 32 passes the clash rules.
- **Flags** are 12x9 rather than 12x8, so three horizontal bands divide evenly. A 1 px SLATE rim goes round the flags with white or black edges (England, Japan, South Korea, Germany). Small marks are simplified but kept where a flag would otherwise look like another: Croatia's chequy (not the Netherlands), Mexico's emblem (not Italy), Portugal's shield, Morocco's star, the US canton. South Korea's circle is plain red over blue halves, without the S-curve, so it can never be drawn the wrong way round; the four trigrams are corner marks.
- **Squads** come from `tools/gen_nations.mjs` (seeded; the same rules as the clubs' generator). Looks are drawn from all eight and a squad is kept only with at least two skin tones and three hair colours. Every surname was checked against the well-known players of that country, and the matches were replaced.
- **Pickers.** The match pickers have four pages (COUNTY LEAGUE, COAST LEAGUE, NATIONS 1/2, NATIONS 2/2). LEFT/RIGHT walk the pages and wrap; the third tab reads NATIONS 1/2 or 2/2. TEAMS keeps its two leagues.
- **A country's squad** opens from the match-up with no options row. ENTER says COUNTRIES CANNOT BE EDITED, and the squad shows that line with the flag.
- **TOURNAMENT** opens on a choice of cup. Each cup is a box with its teams and its saved cup (who, and where it stands), plus BACK. ENTER opens that cup's own hub (CONTINUE / NEW CUP / BACK), and the hub's BACK returns to the choice. The cursor stays on the last cup chosen. Flags show where a row has room: the pick rows, the detail box, the prematch and the champion screen. The group tables, fixtures and bracket keep names and codes only.
- **The base id** is passed to the cup logic as a trailing argument (0 when left out), so every SUMMER CUP call and save is unchanged.
- **Records.** TOURNAMENT WINNERS now reads WIN THE SUMMER OR NATIONS CUP. Other records count country matches as they count club matches, so a 5-star country beating the CPU counts for TOP OF THE CLUB.
- **SAVES** has one row more (NATIONS CUP). To fit it, the list's pitch went from 14 to 12 px, and the import screen's from 12 to 11.
- **Online** wording is "team" where a country can now be picked (THE HOST IS PICKING A TEAM, YOUR TEAM), and the team plate shows a country's flag.
