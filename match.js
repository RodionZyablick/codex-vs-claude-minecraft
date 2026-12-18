import mineflayer from 'mineflayer'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { createInterface } from 'node:readline/promises'
import { build, names, labels, title, display, audience, placeFighters } from './arena.js'
import { launch, host, port } from './server.js'
import { decide, practice } from './brains.js'
import { checkLogin } from './clients.js'
import { drive, snapshot, stages, outcome } from './combat.js'


const demo = process.argv.includes('--demo')
const auto = demo && process.argv.includes('--auto')
const choose = demo ? practice : decide
const controller = new AbortController()
const { signal } = controller
const fail = error => controller.abort(error)
const wait = ms => sleep(ms, undefined, { signal })
const bots = []
const fallen = new Set()
const score = [0, 0]
const health = () => bots.map(bot => fallen.has(bot) ? 0 : bot.health)
let round = 1
let moves = []
let previous
let closing = false
process.on('SIGINT', () => fail(new Error('Матч остановлен')))

async function connect(username, send) {
  const bot = mineflayer.createBot({ host, port, username, version: '1.21.1', auth: 'offline',
    hideErrors: true, checkTimeoutInterval: 60000 })
  bots.push(bot)
  if (username === names[0]) bot.on('playerJoined', player => audience(send, player.username))
  bot.on('death', () => fallen.add(bot))
  bot.on('error', fail)
  bot.on('kicked', reason => fail(new Error(username + ' отключён — ' + JSON.stringify(reason))))
  bot.on('end', () => { if (!closing) fail(new Error(username + ' вышел из игры')) })
  await once(bot, 'spawn', { signal: AbortSignal.any([signal, AbortSignal.timeout(35000)]) })
}

async function untilReady(test, why) {
  const start = Date.now()
  while (!test()) {
    if (Date.now() - start > 12000) throw new Error(why)
    await wait(100)
  }
}

async function prepareRound(send) {
  moves = []
  await untilReady(() => bots.every(bot => bot.isAlive), 'Боец не возродился')
  fallen.clear()
  placeFighters(send, round)
  await wait(500)
  await untilReady(() => bots.every((bot, i) =>
    bot.health === 20 && bot.heldItem?.name === 'iron_sword' &&
    bot.players[names[1 - i]]?.entity && Math.abs(bot.entity.position.y - 81) < 0.2 &&
    Math.abs(bot.entity.position.x - ((round + i) % 2 ? -7.5 : 8.5)) < 0.4),
  'Бойцы не готовы. Проверь .server/logs/latest.log')
  title(send, 'Раунд ' + round)
}

async function fight(send) {
  let lastHits = [0, 0]
  let turn = round % 2
  for (const [stage, duration] of stages.entries()) {
    const states = bots.map((_, i) => snapshot(bots, i, round, score, stage, moves, previous))
    console.log('Раунд ' + round, '| HP', health().map(Math.ceil).join(' / '), '| выбирают тактику…')
    if (stage && !demo) title(send, 'Выбор тактики')
    moves = []
    moves = await Promise.all(states.map((state, i) => choose(i, state, signal)))
    console.log(moves.map((move, i) => names[i] + ' — ' + labels[move]).join('    '))
    if (!stage && !auto) {
      for (const number of [3, 2, 1]) {
        title(send, String(number))
        await wait(950)
      }
    }
    send('title @a clear')
    const end = performance.now() + duration
    while (performance.now() < end && health().every(hp => hp > 0)) {
      const now = performance.now()
      for (const i of [turn, 1 - turn]) {
        lastHits[i] = drive(bots[i], names[1 - i], moves[i], lastHits[i], now)
      }
      turn = 1 - turn
      await wait(50)
    }
    for (const bot of bots) bot.clearControlStates()
    // Let both clients receive damage from the last server tick before scoring.
    await wait(250)
    if (health().some(hp => hp <= 0)) return outcome(health())
  }
  return outcome(health())
}

async function spectatorPrompt(send) {
  console.log('Minecraft Java 1.21.1 → Прямое подключение → ' + host + ':' + port)
  if (auto) return
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  const chat = Promise.withResolvers()
  const onChat = (username, text) => {
    if (!names.includes(username) && /^(старт|start|2)$/i.test(text.trim())) chat.resolve()
  }
  const hint = () => send('tellraw @a[gamemode=spectator] ' +
    JSON.stringify({text:'Напиши «старт» в чат, чтобы начать PvP',color:'yellow'}))
  if (demo) {
    bots[0].on('chat',onChat)
    bots[0].on('playerJoined',hint)
    hint()
  }
  try {
    await Promise.race([chat.promise,terminal.question('Нажми Enter для начала боя. ', { signal })])
  } finally {
    bots[0].off('chat',onChat)
    bots[0].off('playerJoined',hint)
    terminal.close()
  }
}

async function main() {
  if (!demo) checkLogin()
  else console.log('ДЕМО — тестовые бойцы, без обращений к моделям')
  const { command: send, stop } = await launch(signal, fail)
  let hud
  try {
    send('forceload add -16 -16 15 15')
    await wait(1000)
    build(send)
    await wait(400)
    await Promise.all(names.map(name => connect(name, send)))
    await prepareRound(send)
    hud = setInterval(() => {
      display(send, round, score, health(), moves, demo)
    }, 500)
    await spectatorPrompt(send)
    let draws = 0
    while (true) {
      const winner = await fight(send)
      if (winner !== null) score[winner]++
      draws = winner === null ? draws + 1 : 0
      previous = { winner: names[winner] ?? 'draw', lastMoves: moves }
      const final = score.includes(3)
      const message = winner === null ? 'Ничья' : names[winner] + (final ? ' выиграл матч!' : ' выиграл раунд')
      console.log(message, score.join(' : '))
      title(send, message, winner)
      send('tellraw @a ' + JSON.stringify({ text: message + '   ' + score.join(' : '), color: 'yellow' }))
      await wait(auto ? 1200 : final ? 9000 : 3500)
      if (final) break
      if (draws >= 3) throw new Error('Три ничьи подряд. Матч остановлен без победителя.')
      round++
      await prepareRound(send)
    }
  } finally {
    closing = true
    clearInterval(hud)
    controller.abort()
    for (const bot of bots) bot.quit()
    await stop()
  }
}

main().catch(error => {
  console.error('Остановка —', error.name === 'AbortError' ? signal.reason?.message : error.message)
  process.exitCode = 1
})
