import test from 'node:test';
import assert from 'node:assert/strict';
import {BattleClock, moveTiming, VOICE_GRACE} from '../web/battle-clock.mjs';
import {newGame, chooseStarter, startBattle, resolveImpact, restoreGame} from '../web/game.mjs';

test('independent swings land once, reject speech begun during recovery and scale with power', () => {
  const clock = new BattleClock(['tackle'], 0, () => .5);
  assert.equal(clock.command('tackle',20,200,65),'attack');
  assert.deepEqual(clock.advance(799),[]);
  assert.equal(clock.advance(800)[0].db,65);
  assert.deepEqual(clock.advance(1201),[]);
  assert.equal(clock.command('gust',1199,1400,70),'busy');
  assert.equal(clock.command('gust',1210,1450,70),'attack');
  clock.advance(1500);
  assert.equal(clock.advance(2100)[0].side,'enemy');
  assert.ok(moveTiming('chime').windup > moveTiming('gust').windup);
  assert.ok(moveTiming('chime').recovery > moveTiming('gust').recovery);
});

test('timely onset survives recognition delay, cancels windup and boosts exactly one incoming hit', () => {
  const c = new BattleClock(['tackle'],0,()=>.79);
  c.advance(1500);
  c.command('chime',1950,1990,60);
  c.speech=2050;
  assert.deepEqual(c.advance(2150),[]);
  assert.equal(c.command('dodge',2050,2500),'dodge');
  assert.equal(c.command('dodge',2050,2510),'late');
  assert.equal(c.player,null);
  assert.equal(c.advance(2520)[0].evaded,true);
  c.advance(4100);
  assert.equal(c.advance(4700)[0].evaded,false);
});

test('late onset gets no bonus and an unfinished phrase cannot hold damage indefinitely', () => {
  for (const onset of [2000,2110]) {
    const c = new BattleClock(['tackle'],0,()=>.15);
    c.advance(1500); c.speech=onset;
    if (onset>2100) assert.equal(c.command('dodge',onset,2200),'late');
    const hits=c.advance(2100+VOICE_GRACE);
    assert.equal(hits.length,1);assert.equal(hits[0].evaded,false);
    assert.equal(c.command('dodge',onset,3200),'late');
  }
});

test('instant impacts preserve progress and grant the wild victory once', () => {
  const s=newGame();chooseStarter(s,'grove');s.stage='camp';s.lesson=null;
  const b=startBattle(s,'grove');b.mode='command';
  b.enemyHp=1;
  resolveImpact(s,{side:'player',id:'tackle',db:65});
  resolveImpact(s,{side:'enemy',id:'brace'});
  assert.equal(s.wallet,1);assert.equal(s.wins,1);assert.equal(b.hp,100);
  assert.deepEqual(restoreGame(s),s);
});
