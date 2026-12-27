import "./style.css";
/* Vollbild and staying lit: the screen the week is on, which is not the week. */
import "./screen.js";
import { mount } from "svelte";
import { initializeServerSync, settings, whenStuck } from "./db.js";

import { preferRendering, restore } from "./symbols.js";
import { listen } from "./reader.js";
import Board from "./board/Board.svelte";
import { askedLasts, draw, pressed, reads, redraw, trouble, view, wire } from "./board/board.svelte.js";
import { everyMinute } from "./minutes.js";
import { entryOf, watchVersion } from "./fresh.js";
import { preparing, speaking } from "./speech.js";
import { standing } from "./announce.js";
import { keepReady } from "./ready.js";

/* The board's own file is board/Board.svelte, and what it holds between draws is
   board/board.svelte.ts. This is the boot: the page, the doors input comes
   through, and the order the stores are read in. */

const app = document.querySelector<HTMLElement>("#app")!;
mount(Board, { target: app });
/* For the watchdog in index.html: the bundle ran. Without this mark it reloads. */
document.documentElement.dataset.started = "";

wire(app);

whenStuck(trouble);

/* The reader's door, and it carries two facts rather than one, because they fail
   apart: which card is lying there, and whether there is a reader at all. A tag
   that is gone and a reader that is gone look identical from here and mean opposite
   things — one is an answer taken back, the other is a machine to fix while every
   answer stays exactly as it was.

   `karte` is the UID, or `null` for no card. `leser` is whether the reader is
   answering. Debouncing belongs on the other side of this door, where the polling
   is: a single missed read must never arrive here as a removal. */
addEventListener("karte", event => { void reads((event as CustomEvent<string | null>).detail ?? null); });
addEventListener("leser", event => {
  view.readerGone = !(event as CustomEvent<boolean>).detail;
  void draw(new Date());
});

addEventListener("keydown", pressed);

/* A deploy reaches the wall on its own — see fresh.ts. Quiet is a minute with
   nothing in it: no sentence playing, no press, no card laid or taken back, no
   question standing over the slot. */
let touched = Date.now();
addEventListener("keydown", () => { touched = Date.now(); });
addEventListener("karte", () => { touched = Date.now(); });
watchVersion({
  running: entryOf(document.documentElement.outerHTML),
  quiet: () => {
    const now = Date.now();
    return !speaking() && !view.lit && now - touched > 60_000 && now - view.taken.at > 60_000
      && now - view.asked.at > askedLasts;
  },
});

await restore().catch(() => false);
await initializeServerSync();
/* Where a folder is the store, it is read before anything is drawn, and watched
   afterwards: another household member editing on another machine is the reason
   a folder was chosen at all. */

/* The board resolves references rather than searching, but a reference whose
   qualified path no longer matches is looked up by name — and that lookup answers
   in index order unless it is told which fassung was meant. See `urlFor`. */
preferRendering((await settings()).metacomRendering ?? null);
/* The sentences that belong to no appointment, spoken into this browser's cache
   before anybody presses: the calendar prepares into its own browser, and this
   is another one. Once per voice, looked at on every minute, so a voice changed
   on the laptop is prepared for here too. See ready.ts. */
const ready = keepReady({ voice: async () => (await settings()).voice, prepare: preparing, texts: standing });
/* The minute loop, started here and nowhere else. Everything below redraws
   without starting another one. */
everyMinute(async () => { await redraw(); void ready(); });
/* Und der Leser, falls auf dieser Maschine eine Brücke läuft. */
listen();
