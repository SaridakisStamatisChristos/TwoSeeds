# Two Seeds

Type two, three or four seeds. Each one grows an army of real neural networks that race for land, fight, and evolve while you watch. Or lead a side yourself. Nobody wrote the brains' tactics: the war itself trains them.

**[Play it online](https://saridakisstamatischristos.github.io/TwoSeeds/)**

![Three armies on a round hex map while plague spreads, with the war log beside it](docs/war.png)

## What you can do

- **Watch** two to four seeds fight over a map that is exactly fair to all of them.
- **Choose the length:** 300 years, 1,000 years without siege guns, or until one side wins.
- **Lead** a side. Every 20 years you get one move: a fort, a road, supplies or a blessing. You never command soldiers.
- **Read the war log.** Every line comes from something that was counted. Select one to replay that moment.
- **Look inside** any tile: its network, its year 0 ancestor, the rules, and the code that is running.
- **See what they learned.** The Tactics page compares each side with its own ancestors, tests whether a tactic helps, and draws it on the map.
- **Keep champions.** Save a winning brain, send it as a link, and let it fight a friend's.
- **Play the daily war.** Everyone gets the same rival and map. Find the seed that wins soonest.
- **Watch the film.** Each war is cut into about a minute of turning points, which you can save as a video or a picture.

The same seeds, map, champions and moves always give exactly the same war, so a link is enough to replay it. There is no server and no account. Champions and daily tries are stored in your own browser.

## Run it yourself

```
npm start
```

Open http://localhost:8080. There is nothing to install or build; you only need Node 22 or newer. A war can also run in the terminal:

```
node cli.js Fire Ice Wind --map=1 --years=300 --numbers
```

## How it works

Each of about 4,000 land tiles has its own network: 18 inputs, 7 to 12 hidden cells and 6 outputs. Once a day it looks at its six neighbours, gives one order, sends its friends a signal, and chooses to be line troops, a wall, raiders or scouts.

Brains change in four ways:

1. The brain that leads an attack is copied, with small mutations, into the land it captures.
2. Now and then a tile copies a neighbouring friend that has been at least as useful.
3. Every 25 years each side's best brains fight past champions in a small training camp, and the winner teaches part of the land.
4. A cell sometimes divides when a brain is copied. The two halves behave like the original at first and can then specialise. Cells that matter little can die.

| File in `src/engine` | What it does |
|---|---|
| `brain.js` | The neural network, seed traits and mutation |
| `war.js` | One day of war: decisions, battle, evolution, supply, growth |
| `camp.js` | Training against past champions |
| `tactics.js` | Finding out what the brains learned |
| `events.js` | Winter, plague, flood and rebellion |
| `moves.js` | What a leader can do, and the simple adviser that leads rivals |
| `map.js` | Maps that are identical from every homeland |
| `arena.js` | The learning tests |
| `chronicle.js` | The war log |
| `challenge.js` | Links, champions and the daily war |

`src/ui` holds the page: the map (WebGL 2), brain viewer, film and sound.

## Do they really learn?

In years 50, 100 and 200, 32 brains from each side are frozen and fight 20 duels on small maps they have never seen.

**Against their untrained year 0 ancestors:**

| Year | Duels won |
|---|---|
| 50 | 435 of 460 (95%) |
| 100 | 293 of 300 (98%) |
| 200 | 113 of 120 (94%) |

**Against their own earlier brains**, which is much harder:

| Later brains | Earlier brains | Duels won by the later brains |
|---|---|---|
| Year 100 | Year 50 | 191 of 300 (64%) |
| Year 200 | Year 50 | 77 of 120 (64%) |
| Year 200 | Year 100 | 64 of 120 (53%) |
| Year 290 | Year 100 | 82 of 120 (68%) |
| Year 290 | Year 200 | 77 of 120 (64%) |

Both tables come from the same 10 wars. Sides drop out as they lose, so later rows rest on fewer of them. On average brains keep improving, but not every side does every time.

These are small samples from single evolutionary runs. The ancestors are random networks, so beating them shows that learning happened, not that the brains are strong.

### Does growing new cells help?

Yes, on average. Before siege guns were last strengthened, the same 8 pairs of seeds were run with and without growth. Then each side's growing brains fought 20 duels against its fixed brains from the same year, on unseen maps:

| Year | Duels won by growing brains |
|---|---|
| 300 | 165 of 240 (69%), 12 sides |
| 600 | 52 of 80 (65%), 4 sides |

A brain grows about 1 to 3 extra cells in a normal war, and about 3 to 4 by year 600. This does not prove that brains now keep improving forever. Year 600 brains beat their own year 300 brains in 47 of 80 duels with growth and 80 of 120 without, which is too few sides to tell apart. Making mutations smaller over time was also tried. It gave no clear extra benefit, so it was left out.

## What do they learn?

A side's brains and their own year 0 ancestors are asked how they would act in the same real places on the map. A tactic counts as learned when today's brains use it at least 15 points more often, in two exams running. It is called a discovery only if the brains then lose at least 28 of 40 duels against copies of themselves that have it taken away.

In 7 complete wars (14 sides) this found 6 discoveries, on 5 sides:

| Tactic | Proven on | Duels lost without it |
|---|---|---|
| Feed the front: send help toward the fighting | 3 sides | 29, 36 and 38 of 40 |
| Hold the front line: do not send its troops to the rear | 3 sides | 28, 31 and 34 of 40 |

- **Ganging up** on one enemy tile was learned on 7 of the 14 sides, but taking it away never clearly hurt. It is a habit, not a proven advantage.
- **Attacking the weakest tile** is something many random brains already do, and evolution often makes it rarer.
- **Some habits are bad.** On three sides, brains clearly did better with a new habit taken away. For one of them that habit was feeding the front, so even the best tactic does not suit every brain.

The list holds 14 tactics written by hand, so it cannot find what nobody thought of. Taking a tactic away means hiding the information it needs or forbidding the choice, which can affect other behaviour too. The duels run on small maps with frozen brains, so a tactic that only pays off in a big war could be missed. Luck passes the 28 of 40 test less than once in 100 tries, but one war runs several of these tests.

## Do a leader's moves matter?

Measured on 6 pairs of seeds over 85 years, before brains could grow, always using the same kind of move at the front and leading one side only, compared with the same war without a leader:

| Move | Average change in land |
|---|---|
| Road | +9 percentage points |
| Bless | +9 points |
| Fort | +2 points |
| Supplies | +1.5 points |

Results varied a lot from war to war, and a badly placed move can hurt. Forts and supplies are situational: they were placed by a simple rule here, not to save a city or a surrounded army.

## Tests

```
npm test
npm install && npx playwright install chromium && npm run test:browser
```

They check, among other things, that a war replays exactly in Chromium, Firefox and WebKit, that changing seats gives the same war turned or mirrored, that a shared link replays a leader's whole war, and that the brain on screen matches the one that fights.

## Limits

- A seed that wins on one map is not better in general.
- 9 of 14 measured wars ended in conquest, between years 70 and 274. The others ran to year 300, some of them nearly even.
- With no limit, and slightly weaker siege guns than now, 7 of 8 measured wars ended in conquest, between years 165 and 954. One was still undecided in year 1124, when the measurement stopped. After year 300 every defence slowly crumbles in these wars, to break deadlocks, but an endless war is still possible, so there is an **End war** button.
- Siege guns are a rule written by hand to help wars end: from year 90 they weaken every defence, equally for all sides, and that favours attackers. A 1,000-year war has none. Without them, 7 of 12 measured wars still ended in conquest, between years 76 and 777, and 5 were still undecided in year 1000. The guns can change who wins: Rome beats Carthage on map 1 in year 180 with them, while Carthage is slightly ahead after 1,000 years without them.
- "Fast" depends on your device, because it runs as many days as the processor allows.
- Links from version 1 still open the same seeds and map number, but the rules changed, so the war is a different one.

The fonts are Sofia Sans and Sofia Sans Extra Condensed, under the SIL Open Font License (`fonts/OFL.txt`).
