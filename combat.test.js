import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseMove } from './brains.js'
import { controls, outcome, snapshot } from './combat.js'
import { audience, labels, placeFighters } from './arena.js'

test('Камера возвращается на арену при повторном входе зрителя', () => {
  const positions = []
  for (const name of ['Codex', 'Claude', 'Guest', 'Guest', '@a', 'wrong\nstop']) {
    audience(command => positions.push(command), name)
  }
  assert.equal(positions.length, 2)
  assert.equal(positions[0], positions[1])
  assert.match(positions[0], /gamemode=spectator,name=Guest\] 0.5 89 14.5/)
})

test('Принимаются только известные тактики', () => {
  for (const move of Object.keys(labels)) assert.equal(parseMove(move), move)
  assert.equal(parseMove(' "RUSH"\n'), 'rush')
  for (const invalid of ['rush\n/stop', 'constructor', 'left or right', '']) {
    assert.throws(() => parseMove(invalid))
  }
})

test('Удар требует дистанции и перезарядки', () => {
  assert.equal(controls('rush', 3.5, 900).attack, false)
  assert.equal(controls('left', 2, 600).attack, false)
  assert.equal(controls('rush', 2, 650).attack, true)
  assert.equal(controls('crit', 2, 800, false, 0.2).attack, false)
  assert.equal(controls('crit', 2, 800, false, -0.2).attack, true)
})

test('Отход, обход и контратака меняют движение', () => {
  assert.ok(controls('kite', 4, 1000).motion.back)
  assert.ok(controls('left', 3, 1000).motion.left)
  assert.ok(controls('right', 3, 1000).motion.right)
  assert.ok(controls('counter', 3, 150).motion.back)
  assert.ok(controls('counter', 3, 500).motion.forward)
})

test('Судья не округляет здоровье и учитывает двойной нокаут', () => {
  assert.equal(outcome([1, 0]), 0)
  assert.equal(outcome([0, 0]), null)
  assert.equal(outcome([3, 3]), null)
  assert.equal(outcome([3.1, 3.2]), 1)
})

test('Оба бойца получают данные относительно себя', () => {
  const bots = [7, 12].map(health => ({
    health, entity: { position: { x: 0.5, z: 2, distanceTo: () => 5 } }
  }))
  const state = snapshot(bots, 1, 3, [2, 0], 1, ['rush', 'crit'])
  assert.deepEqual(state.score, [0, 2])
  assert.equal(state.hp, 12)
  assert.equal(state.enemyHp, 7)
  assert.equal(state.enemyLastMove, 'rush')
  assert.equal(state.wallDistance, 11)
})

test('После раунда меняются стороны, экипировка одинакова', () => {
  const commands = []
  for (const round of [1, 2]) placeFighters(cmd => commands.push(cmd), round)
  const starts = commands.filter(cmd => cmd.startsWith('tp ')).map(cmd => cmd.split(' ')[2])
  assert.deepEqual(starts, ['-7.5', '8.5', '8.5', '-7.5'])
  const items = name => commands.filter(cmd => cmd.startsWith('item replace entity ' + name))
    .map(cmd => cmd.replace(name, 'player'))
  assert.deepEqual(items('Codex'), items('Claude'))
})
