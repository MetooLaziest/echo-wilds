// Bake turns using the same rules as the live game. No network or module
// loading is needed when the old Android WebView plays the tape from the APK.
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, addLessonTemplate, attemptLesson, chooseStarter, currentMonster, endBattle, newGame,
  startBattle, startLesson, WILDS } from '../web/game.mjs';

const root = fileURLToPath(new URL('../web/', import.meta.url));
if (!process.argv[2]) throw new Error('Usage: node tools/chest_demo.mjs OUTPUT_DIRECTORY');
const destination = resolve(process.argv[2]);
const frames = [];
let seed = 1807;
const originalRandom = Math.random;
try {
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const game = newGame();
  const player = chooseStarter(game, 'grove');
  // Deterministic acoustic reference for the baked demonstration only.
  const reference = Array.from({length:8}, () => [1, ...Array(15).fill(0)]);
  addLessonTemplate(game, reference);
  for (const preset of ['crag', 'grove', 'tide']) {
    if (preset !== 'crag') {
      startLesson(game, preset === 'grove' ? 'bramble' : 'gust');
      addLessonTemplate(game, reference);
      for (let i = 0; i < 5; i++) attemptLesson(game, reference);
    }
    const battle = startBattle(game, preset);
    function snapshot() {
      frames.push({
        player:{name:player.name,preset:player.preset,hp:battle.hp,maxHp:battle.maxHp},
        enemy:{name:battle.enemy.name,preset,hp:battle.enemyHp,maxHp:battle.enemy.maxHp},
        playerSkills:[...player.skills], lastAction:battle.lastAction,
        kind:battle.kind,status:battle.status,turn:battle.turn,message:battle.log.at(-1)
      });
    }
    snapshot();
    while (battle.status === 'active') {
      if (battle.turn === 1) act(game, {mode:'tactic', command:'dodge'});
      else if (preset === 'tide' && battle.turn === 3) act(game, {mode:'tactic', command:'escape'});
      else act(game, {mode:'command', skillId:player.skills.at(-1), features:reference, db:65});
      snapshot();
    }
    endBattle(game);
  }
} finally { Math.random = originalRandom; }

const sheets = (await readdir(join(root, 'art/fx'))).filter(name => name.endsWith('.png'));
if (!sheets.length) throw new Error('No skill animation sheets were found');
const assets = ['mark.svg', 'effects.js', 'effects.css', 'art/fx/LICENSE', 'art/fx/NOTICE.md', 'chest/chest.css', 'chest/viewer.js', 'art/arena.webp',
  'art/valley.webp', 'art/grove-back.webp', ...WILDS.map(w => 'art/'+w.preset+'-front.webp'),
  ...sheets.map(name => 'art/fx/'+name)];
for (const asset of assets) {
  const target = join(destination, asset);
  await mkdir(dirname(target), {recursive:true});
  await copyFile(join(root, asset), target);
}
const page = await readFile(join(root, 'chest/index.html'), 'utf8');
await writeFile(join(destination,'chest/index.html'), page.replace(
  '<script src="./viewer.js">', '<script src="./demo-state.js"></script>\n  <script src="./viewer.js">'
));
await writeFile(join(destination,'chest/demo-state.js'), 'window.echoWildsDemoFrames = '+JSON.stringify(frames)+';\n');
