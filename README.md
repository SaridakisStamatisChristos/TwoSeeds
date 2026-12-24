# Two Seeds

Type two, three or four seeds. Each one grows an army of real neural networks that race for land, fight, and evolve while you watch. Or lead a side yourself. Nobody wrote the brains' tactics: the war itself trains them.

**[Play it online](https://saridakisstamatischristos.github.io/TwoSeeds/)**

![Three armies on a round hex map while plague spreads, with the war log beside it](docs/war.png)

## What you can do

- **Watch** two to four seeds fight over a map that is exactly fair to all of them.
- **Choose the length:** 300 years, 1,000 years, or until one side wins.
- **Lead** a side. Every 20 years you get one move: a fort, a road, supplies or a blessing. You never command soldiers.
- **Read the war log.** Every line comes from something that was counted. Select one to replay that moment.
- **Look inside** any tile: its network, its year 0 ancestor, the rules, and the code that is running.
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

Brains change in three ways:

1. The brain that leads an attack is copied, with small mutations, into the land it captures.
2. Now and then a tile copies a neighbouring friend that has been at least as useful.
3. Every 25 years each side's best brains fight past champions in a small training camp, and the winner teaches part of the land.

| File in `src/engine` | What it does |
|---|---|
| `brain.js` | The neural network, seed traits and mutation |
| `war.js` | One day of war: decisions, battle, evolution, supply, growth |
| `camp.js` | Training against past champions |
| `events.js` | Winter, plague, flood and rebellion |
| `moves.js` | What a leader can do, and the simple adviser that leads rivals |
| `map.js` | Maps that are identical from every homeland |
| `arena.js` | The learning tests |
| `chronicle.js` | The war log |
| `challenge.js` | Links, champions and the daily war |

`src/ui` holds the page: the map (WebGL 2), brain viewer, film and sound.

## Do they really learn?

In years 50, 100 and 200, 32 brains from each side are frozen and fight 20 duels on small maps they have never seen.

**Against their untrained year 0 ancestors** (4 wars):

| Year | Duels won |
|---|---|
| 50 | 144 of 160 (90%) |
| 100 | 148 of 160 (93%) |
| 200 | 111 of 120 (93%) |

**Against their own earlier brains**, which is much harder (10 wars; long wars only for the later rows):

| Later brains | Earlier brains | Duels won by the later brains |
|---|---|---|
| Year 100 | Year 50 | 228 of 360 (63%) |
| Year 200 | Year 50 | 161 of 200 (81%) |
| Year 200 | Year 100 | 126 of 200 (63%) |
| Year 290 | Year 200 | 48 of 80 (60%) |

So on average they keep improving, but not every side does every time. The training camps matter here: in an earlier version, where the old champion could not defend its title, year 290 brains won only 41% against year 200.

These are small samples from single evolutionary runs. The ancestors are random networks, so beating them shows that learning happened, not that the brains are strong.

**After year 300**, brains stop improving on average. In long wars, brains tested against their own from 300 years earlier won 68 of 120 duels under the first long-war rules, and 37 of 80 in the one war that lasted long enough to test under the current ones.

## Do a leader's moves matter?

Measured on 6 pairs of seeds over 85 years, always using the same kind of move at the front and leading one side only, compared with the same war without a leader:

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
- 8 of 10 measured wars ended in conquest, between years 57 and 265. The others ran to year 300.
- With no limit, all 8 measured wars ended in conquest, the longest in year 984. After year 300 every defence slowly crumbles, because without that rule one war stayed locked near 50/50 for 1,000 years. An endless war is still possible, so there is an **End war** button.
- "Fast" depends on your device, because it runs as many days as the processor allows.
- Links from version 1 still open the same seeds and map number, but the rules changed, so the war is a different one.

The fonts are Sofia Sans and Sofia Sans Extra Condensed, under the SIL Open Font License (`fonts/OFL.txt`).
