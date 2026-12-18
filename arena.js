export const names = ['Codex', 'Claude']
const colors = ['aqua', 'gold']
export const labels = {
  rush: 'Натиск', left: 'Обход слева', right: 'Обход справа',
  counter: 'Контратака', crit: 'Прыжки', kite: 'Отход'
}
const component = (text, color = 'white') => ({ text, color, bold: true })
export function title(send, message, winner) {
  send('title @a times 3 30 6')
  send('title @a title ' + JSON.stringify(component(message, colors[winner])))
}

export function build(send) {
  for (const rule of ['doDaylightCycle false', 'doWeatherCycle false', 'doMobSpawning false',
    'doTraderSpawning false', 'naturalRegeneration false', 'keepInventory true',
    'showDeathMessages false', 'spawnRadius 0', 'doImmediateRespawn false']) send('gamerule ' + rule)
  send('time set noon')
  send('weather clear')
  send('setworldspawn 0 81 0')
  send('fill -14 79 -14 14 90 14 minecraft:air')
  send('fill -13 80 -13 13 84 13 minecraft:tinted_glass hollow')
  send('fill -12 84 -12 12 84 12 air')
  send('fill -13 80 -13 13 80 13 polished_deepslate')
  for (const edge of [-1, 1]) {
    const color = edge === -1 ? 'cyan' : 'orange'
    const x = edge * 12
    send('fill ' + x + ' 80 -12 ' + x + ' 80 12 ' + color + '_concrete')
    for (const z of [-12, 12]) {
      send('fill ' + edge + ' 80 ' + z + ' ' + x + ' 80 ' + z + ' ' + color + '_concrete')
      send('fill ' + x + ' 81 ' + z + ' ' + x + ' 86 ' + z + ' ' + color + '_concrete')
      send('setblock ' + x + ' 87 ' + z + ' sea_lantern')
    }
    send('fill ' + edge * 7 + ' 80 -1 ' + edge * 9 + ' 80 1 ' + color + '_glazed_terracotta')
  }
  for (let z = -12; z <= 12; z += 2) send('setblock 0 80 ' + z + ' sea_lantern')
  send('fill -2 80 -2 2 80 2 smooth_quartz outline')
  send('fill -1 80 -1 1 80 1 polished_blackstone')
  send('setblock 0 80 0 sea_lantern')
  names.forEach((name, i) => {
    send('team add ' + name)
    send('team modify ' + name + ' color ' + colors[i])
  })
}

export function placeFighters(send, round) {
  names.forEach((name, i) => {
    const x = (round + i) % 2 ? -8 : 8
    send('gamemode adventure ' + name)
    send('team join ' + name + ' ' + name)
    send('spawnpoint ' + name + ' 0 81 0')
    send('tp ' + name + ' ' + (x + 0.5) + ' 81 0.5 ' + (x < 0 ? -90 : 90) + ' 0')
    send('clear ' + name)
    send('effect clear ' + name)
    send('effect give ' + name + ' instant_health 1 5 true')
    send('effect give ' + name + ' saturation 1 5 true')
    send('effect give ' + name + ' resistance infinite 0 true')
    for (const [slot, item] of Object.entries({
      'weapon.mainhand': 'iron_sword', 'armor.head': 'iron_helmet',
      'armor.chest': 'iron_chestplate', 'armor.legs': 'iron_leggings', 'armor.feet': 'iron_boots'
    })) send('item replace entity ' + name + ' ' + slot + ' with ' + item)
  })
}

export function audience(send, username) {
  if (names.includes(username) || !/^[A-Za-z0-9_]{1,16}$/.test(username)) return
  send('tp @a[gamemode=spectator,name=' + username + '] 0.5 89 14.5 180 32')
}

export function display(send, round, score, health, tactics, demo) {
  const side = i => component(names[i] + ' ' + Math.ceil(health[i]) + ' ♥  ' +
    (labels[tactics[i]] ?? '…'), colors[i])
  const middle = component('    ' + score.join(' : ') + '  |  ' + (demo ? 'ТЕСТ ' : 'Раунд ') + round + '    ')
  send('title @a actionbar ' + JSON.stringify(['', side(0), middle, side(1)]))
}
