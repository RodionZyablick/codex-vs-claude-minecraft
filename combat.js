import { names } from './arena.js'

const cooldown = 650
export const stages = [4000, 5000, 16000]

export function outcome([a, b]) {
  if (a === b) return null
  return a > b ? 0 : 1
}

export function snapshot(bots, i, round, score, stage, moves, previous) {
  const self = bots[i]
  const rival = bots[1 - i]
  const p = self.entity.position
  const roundToTenths = n => Math.round(n * 10) / 10
  return {
    round, stage, player: names[i], score: [score[i], score[1 - i]],
    hp: roundToTenths(self.health), enemyHp: roundToTenths(rival.health),
    distance: roundToTenths(p.distanceTo(rival.entity.position)),
    wallDistance: roundToTenths(12.5 - Math.max(Math.abs(p.x - 0.5), Math.abs(p.z - 0.5))),
    lastMove: moves[i], enemyLastMove: moves[1 - i], previousRound: previous,
    nextDecisionIn: stage === 2 ? 'last move' : stages[stage] / 1000 + 's'
  }
}

export function controls(move, distance, sinceHit, onGround, verticalSpeed) {
  const backing = (move === 'kite' && distance < 5) ||
    (move === 'counter' && distance < 3.5 && sinceHit < 420)
  const circling = distance < 4.5
  const jump = move === 'crit' && distance < 4 && onGround && sinceHit >= 280
  const ready = sinceHit >= cooldown
  const attack = ready && distance <= 2.95 &&
    (move !== 'crit' || verticalSpeed < -0.05 || sinceHit > 1150)
  return {
    motion: {
      forward: !backing && distance > 1.45, back: backing,
      left: move === 'left' && circling, right: move === 'right' && circling,
      sprint: !backing && (move === 'rush' || distance > 4), jump
    },
    attack
  }
}

export function drive(bot, opponent, move, lastHit, now) {
  const target = bot.players[opponent]?.entity
  if (!target || !target.isValid) {
    bot.clearControlStates()
    return lastHit
  }
  const self = bot.entity
  const distance = self.position.distanceTo(target.position)
  const { motion, attack } = controls(move, distance, now - lastHit, self.onGround, self.velocity.y)
  bot.lookAt(target.position.offset(0, 1.25, 0), true).catch(error => bot.emit('error', error))
  for (const [key, value] of Object.entries(motion)) bot.setControlState(key, value)
  if (!attack) return lastHit
  bot.attack(target)
  return now
}
