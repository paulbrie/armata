/**
 * #919, the blog: short articles on the arena's progress, kept here as data (paragraphs, headings, lists and figures),
 * so the pages are static and a test holds each one to its length. A figure names one of the blog's images
 * (`components/blog/images.ts`); its caption says what it shows. Newest first.
 */

export type BlogImage = "lab-training" | "tiny-net-t810" | "unit-network" | "unit-rewards" | "training-settings";

export type BlogBlock =
  | { kind: "p"; text: string }
  | { kind: "h2"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "figure"; image: BlogImage; alt: string; caption: string };

export interface BlogPost {
  slug: string;
  title: string;
  /** a line for the list and the page's description */
  summary: string;
  /** when it was published, YYYY-MM-DD */
  date: string;
  /** the figure the list shows beside it */
  cover: BlogImage;
  body: BlogBlock[];
}

/** The longest a post may be, in words (its title, summary, text and captions). */
export const POST_MAX_WORDS = 1000;

const FIRST_TINY_NET: BlogPost = {
  slug: "the-first-tiny-network",
  title: "The first commander: one network of 365 weights",
  summary:
    "How the arena began: a single tiny neural network that commands a whole side of Armata, trained by evolution on the players' own computers.",
  date: "2026-12-11",
  cover: "tiny-net-t810",
  body: [
    {
      kind: "p",
      text: "Armata is a real-time wargame with real physics and fog of war. Each side buys its army with credits that trickle in, sends it to three objectives and fights for them. Its built-in AI is a capable opponent. The question behind this arena is simple: how small can a commander be and still beat it?",
    },
    {
      kind: "p",
      text: "The first answer we tried was the smallest thing that could possibly work: one tiny neural network commanding the whole side.",
    },
    { kind: "h2", text: "The network" },
    {
      kind: "p",
      text: "It is a multilayer perceptron with a single hidden layer of six neurons. About forty numbers go in, seventeen come out. In its latest form that is 365 weights in all; the very first versions had about 250.",
    },
    { kind: "p", text: "What it reads, every twenty seconds of battle:" },
    {
      kind: "list",
      items: [
        "the phase and the time, the credits, the units on the field and those on the way, their health, the score lead;",
        "the enemies seen and the contacts heard;",
        "for each of the three objectives nearest its entry: who holds it, how far its capture has gone, how far it is, and how many of ours and theirs are near;",
        "the army's mix by class (tanks, air defence, artillery, infantry…), ours and theirs as seen, and what each is worth.",
      ],
    },
    {
      kind: "p",
      text: "What it says: how to share the army between the three objectives, whether to attack-move or just move, whether to spend or save and how dear a unit to buy, and a wish for each category of the shop. A few lines of ordinary code turn those numbers into Armata's orders: units are split between objectives by the shares, purchases go where they are most wanted, and units already sent stay where they are.",
    },
    {
      kind: "figure",
      image: "tiny-net-t810",
      alt: "A drawing of a small neural network: about forty labelled inputs on the left, six hidden neurons in the middle, seventeen labelled outputs on the right, joined by thin blue and red lines.",
      caption:
        "T8.10, the best of these networks so far, as the Lab draws it: the inputs on the left (with a constant, 1), six hidden neurons, the outputs on the right. Blue lines are positive weights, red negative; 365 in all.",
    },
    { kind: "h2", text: "How it learns" },
    {
      kind: "p",
      text: "A battle gives no gradient to follow, so the network learns by evolution. Each generation, the current weights are nudged in a set of random directions (16 for T8), in pairs that mirror each other. Every variation plays real battles against Armata's AI and gets a fitness: its lead in points, a bonus or a penalty for a win or a loss, and a little for each objective held. The variations are ranked, and the weights take a step towards the better ones. After each generation, an exam on maps it never trained on says whether the network really improved; the best one is kept.",
    },
    {
      kind: "p",
      text: "At first the battles ran on the server, through Armata's command-line simulation. That tool replays the whole battle from its start at every call, so a game's cost grows with the square of its decisions: one battle took minutes of a core. So the training moved into the browser. The Lab loads Armata's own engine, the WebAssembly the game itself runs, into Web Workers, one battle per core of the player's computer. The games are the same decision for decision; a test game took 6 seconds there against 43 on the command line.",
    },
    {
      kind: "figure",
      image: "lab-training",
      alt: "The Lab's page for training T8: its settings, its best result, and a chart of fitness over 40 generations with three lines.",
      caption:
        "Training T8 in the Lab: 40 generations played in a browser against the hard AI. Blue is the exam, orange the generation's mean, green its best variation. Its best, generation 10, won 70 of its 84 exam games.",
    },
    { kind: "h2", text: "What the battles taught it" },
    {
      kind: "p",
      text: "Watching the games, not just the numbers, shaped each new version.",
    },
    {
      kind: "list",
      items: [
        "D.8 held two of three objectives for twenty minutes and still lost: it sent its units one by one into a bigger army, which destroyed 41 of its 43. The next version got a focus output (the shares sharpened) and a group output: new units gather and go to an objective it doesn't hold only two to five together.",
        "H.16 won all eight of its exam maps and 12 of 21 maps it had never seen. On the ones it lost, it bought 13 to 15 of the cheapest light vehicle: income trickles in, so the cheapest unit was all it could afford at each decision. The next version reads its price output as a target to save up for.",
        "T8.10, trained in duels against an earlier network as well as against the hard AI, won 70 of its 84 exam games against the hard AI.",
      ],
    },
    { kind: "h2", text: "Where it falls short" },
    {
      kind: "p",
      text: "One network deciding every twenty seconds can buy an army and place it, but it doesn't fight. Once a unit is sent, it is on its own: the network doesn't choose its targets, seek cover, back off when it is hurt or wait for its friends. Much of the gap to the built-in AI is there, in the second-by-second fighting.",
    },
    {
      kind: "p",
      text: "That is what the next architecture is for: a commander network that keeps the big picture, and a network for each kind of unit that fights every second. It is the subject of the next post.",
    },
  ],
};

const BATTLEGROUP: BlogPost = {
  slug: "a-battlegroup-of-nine-networks",
  title: "Now: a battlegroup of nine networks",
  summary:
    "The current architecture: a commander network gives each kind of unit a zone and a stance, and eight small networks fight every second. 7,531 weights in all.",
  date: "2026-12-11",
  cover: "unit-network",
  body: [
    {
      kind: "p",
      text: "The first commander was one network of 365 weights deciding every twenty seconds. It could place an army, but its units fought by fixed rules. The current one is a battlegroup: a commander's network and one network per kind of unit, trained together. It is still tiny: 7,531 weights in all.",
    },
    { kind: "h2", text: "The commander" },
    {
      kind: "p",
      text: "Every five seconds the commander's network reads 77 numbers: the time, the credits and income, the army against its cap; for each of the three zones (Armata's objectives, left to right from its entry), who holds it, whether it is being taken and what is near it; our units and the enemy's identified, by kind; what has been destroyed and lost; and the score. Everything is measured in the side's own frame, ahead towards the enemy and across to its right, so one network can play either side.",
    },
    {
      kind: "p",
      text: "Its 43 outputs give each kind of unit a zone (left, middle or right) and a stance from attack to survive, and decide what to buy: a score per kind and whether to spend at all. Two more outputs buy a counter to the most valuable threat identified (air defence against anything that flies, say) and resell a unit that is wasted where it stands. With 16 hidden neurons, that is 1,963 weights.",
    },
    { kind: "h2", text: "A network for each kind of unit" },
    {
      kind: "p",
      text: "West fields eight kinds: rifle squads (bought aboard Bradleys), M1A2 tanks, M2A4 Bradleys, AH-64E helicopters, M109A7 howitzers, M-SHORAD air defence, M977 supply trucks and F-16C jets. Each kind has one network, and every unit of that kind plays it, every second of battle.",
    },
    {
      kind: "p",
      text: "A unit's network reads 35 numbers about its own corner of the battle: its strength, its goal (its own spot in its kind's zone) and its stance, the nearest enemy its side has identified, enemies and contacts near it, friends close by, cover, a target in range, whether it was hit lately or is suppressed, its ammunition, the nearest hurt friend and the nearest supply truck. The largest of its outputs is what it does: go, engage, hold or back off. Others pop smoke, board a carrier, seek cover or drive to a truck for repair.",
    },
    {
      kind: "figure",
      image: "unit-network",
      alt: "A drawing of a neural network with 35 labelled inputs on the left, 16 hidden neurons and 8 outputs on the right: go, engage, hold, back, smoke, ride, cover, repair.",
      caption:
        "A kind's network as Training draws it (here the rifle squads'): 35 inputs, 16 hidden neurons, 8 outputs; 696 weights. Blue is positive, red negative.",
    },
    { kind: "h2", text: "Paid for its own job" },
    {
      kind: "p",
      text: "Nine networks trained on one battle's result would each learn little: who deserves the win? So each network is paid for its own part. A unit's network earns for damage done and kills, loses for deaths, and is paid for following its orders, for cover when an enemy is near, for supporting a friend in contact, and docked for loitering in a quiet zone. The commander's network is paid for enemies destroyed, its own units lost, zones taken, lost and held while threatened, the match's result and the score margin.",
    },
    {
      kind: "figure",
      image: "unit-rewards",
      alt: "A panel of knobs titled Unit rewards: damage, kill, death, following orders, cover, support and more, each with its value.",
      caption: "What a unit's network is paid for, one knob per reward; below zero, a reward becomes a penalty. Each kind can have its own.",
    },
    {
      kind: "p",
      text: "The evolution is the same family as before, with a twist: each of the nine networks is nudged along its own noise and ranked by its own rewards. A kind the commander didn't buy in a battle isn't moved by it.",
    },
    { kind: "h2", text: "Where the battles are played" },
    {
      kind: "p",
      text: "Training still runs in the browser, on Armata's own engine: one battle per core, each taking a core 5 to 15 seconds. To try an idea faster there is also Lite Sim, Armata's battle distilled: the same maps, units and rules, a battle in well under a second. It isn't a perfect copy (its East fights back less for a zone once West holds two), so every lesson is checked on Armata before it is trusted.",
    },
    {
      kind: "figure",
      image: "training-settings",
      alt: "A settings panel of knobs: battles per generation, noise, learning rate, battle length, maps, evaluation cadence and maps; then hidden layer size and opponent.",
      caption:
        "Training's settings: battles per generation, the noise and learning rate of the evolution, the battle's length and maps, how often and on how many maps it is judged, the hidden layer's size, and the opponent.",
    },
    { kind: "h2", text: "What the battles taught it" },
    {
      kind: "list",
      items: [
        "A fresh run against the medium AI learned to buy nothing: no units meant no losses, and a reward of zero beat a lost battle. Now credits above 600 are spent whatever the network says, and the commander is paid on the score margin.",
        "A commander trained against Armata's AI alone bought air defence first, whoever it met, and lost to the Sentinel, our own scripted opponent that never flies. So a training can now face a pool: Armata's AI at each level, the Sentinel, and networks kept from earlier, each variation ranked only against others that met the same opponent.",
        "Evaluations are noisy, so the best networks are kept as they are found. On a 16-core M5, one battlegroup won 36 of its 40 evaluation maps at generation 815; it lived only in the tab's memory, and a reload lost it. Keeping the best networks in the save as soon as they appear is the fix under way.",
      ],
    },
    { kind: "h2", text: "Next" },
    {
      kind: "p",
      text: "The home page now sets the best battlegroup shown on Networks against Claude, in measured numbers: its size, how long a decision takes, and its record against Armata's AI. Any signed-in player's AI can play a battlegroup shared there. And every decision made in the arena is kept: the situation, the orders and what came of them, for training open models on next.",
    },
  ],
};

export const POSTS: readonly BlogPost[] = [BATTLEGROUP, FIRST_TINY_NET];

export const postBySlug = (slug: string): BlogPost | undefined => POSTS.find((post) => post.slug === slug);

/** A post's words: its title, summary, text, list items and captions. */
export function wordCount(post: BlogPost): number {
  const texts = [post.title, post.summary, ...post.body.flatMap((block) => (block.kind === "list" ? block.items : block.kind === "figure" ? [block.caption] : [block.text]))];
  return texts.join(" ").split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

/** "11 December 2026" */
export function postDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
