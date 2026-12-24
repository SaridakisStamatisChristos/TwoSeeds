# Two Seeds

Type two seeds. Each one grows an army of real neural networks, and they fight over a map while you watch. Nobody wrote their tactics: the war itself trains them.

![Two armies meet on a hex map, with the war log beside it](docs/war.png)

## Play

**[Play it online](https://saridakisstamatischristos.github.io/TwoSeeds/)**, or run it yourself:

```
npm start
```

Open http://localhost:8080. There is nothing to install or build; you only need Node 22 or newer.

- **Watch** the front move. Bigger dots mean more troops.
- **Read the war log**, and select any line to replay that moment.
- **Drag the timeline** to look back at any year.
- **Switch to Brain families** to see new kinds of brain appear and spread.
- **Tap a tile** to open its network and compare it with its year 0 ancestor.
- **Copy a challenge** and ask a friend to find a seed that beats yours. The same seeds and map number always give the same war.

A war can also run in the terminal:

```
node cli.js Athens Sparta 1 --numbers
```

## How it works

Every land tile, about 4,000 of them, has its own network: 15 inputs, 7 to 12 hidden cells and 3 outputs. Once a day it looks at its six neighbours and attacks, sends help or stays. It sees only what is next to it.

Brains change in two ways:

1. The brain that leads an attack is copied, with small mutations, into the land it captures.
2. Now and then a tile copies a neighbouring friend that has been at least as useful.

There is no other training, and no tactic is written in the code. The rules of supply, terrain and battle are explained in the game under **Look inside**, which also shows the source files that are running.

| File | What it does |
|---|---|
| `src/engine/brain.js` | The neural network, seed traits and mutation |
| `src/engine/war.js` | One day of war: supply, decisions, battle, evolution, growth |
| `src/engine/map.js` | Maps that are identical from both ends |
| `src/engine/arena.js` | The learning tests |
| `src/engine/chronicle.js` | The war log, written from counted events |
| `src/engine/random.js` | Repeatable randomness |
| `src/ui/` | Map drawing (WebGL 2), brain viewer and page |

## Do they really learn?

During each war, 32 brains from each side are frozen and fight 20 duels on small maps they have never seen. Measured over 10 complete wars, one of which ended before year 50:

| Year | Duels won against their year 0 ancestors |
|---|---|
| 50 | 336 of 360 |
| 100 | 357 of 360 |
| 200 | 240 of 240 |
| 300 | 200 of 200 |
| 400 | 200 of 200 |

Wars that ended early have no later tests, so the totals fall.

The ancestors are untrained random networks, so beating them shows that learning happened, not that the brains are strong. Against their own brains from the previous test, progress is clear up to year 100 and mixed afterwards. Evolution can lose skills as well as gain them, and the log says so when it happens.

## Tests

```
npm test
npm install && npx playwright install chromium && npm run test:browser
```

They check, among other things, that a war replays exactly, that swapping the seeds gives the same war turned around, and that the brain shown on screen matches the one that fights.

## Limits

- A war is one evolutionary run, not a benchmark. One seed beating another on one map does not make it better in general.
- About half the measured wars ended in conquest and half ran to year 500. A few are over within 50 years.
- "Fast" depends on your device, because it runs as many days as the processor allows.

The fonts are Sofia Sans and Sofia Sans Extra Condensed, under the SIL Open Font License (`fonts/OFL.txt`).
