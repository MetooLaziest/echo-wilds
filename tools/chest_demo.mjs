// Bake genuine free-mode battles into the APK so old Android WebViews can play them offline.
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, currentMonster, newGame, startBattle, WILDS } from '../web/game.mjs';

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
  for (const preset of ['crag', 'tide', 'grove']) {
    const game = newGame();
    const player = currentMonster(game);
    const battle = startBattle(game, preset);
    const frame = () => ({
      player:{name:player.name,preset:player.preset,hp:battle.hp,maxHp:battle.maxHp},
      enemy:{name:battle.enemy.name,preset,hp:battle.enemyHp,maxHp:battle.enemy.maxHp},
      kind:battle.kind,status:battle.status,turn:battle.turn,message:battle.log.at(-1)
    });
    frames.push(frame());
    while (battle.status === 'active') {
      act(game, {mode:'free'});
      frames.push(frame());
    }
  }
} finally { Math.random = originalRandom; }

const assets = ['mark.svg', 'chest/chest.css', 'chest/viewer.js', 'art/arena.webp',
  'art/valley.webp', 'art/grove-back.webp', ...WILDS.map(w => 'art/'+w.preset+'-front.webp')];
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
