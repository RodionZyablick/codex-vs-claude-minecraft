// End-to-end test with a third Minecraft client watching a scripted match.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import mineflayer from 'mineflayer'
import { host, port } from './server.js'


const args = process.argv.slice(2).filter(arg => ['--test-arena'].includes(arg))
const match = spawn(process.execPath, ['match.js', '--demo', ...args], { stdio: ['pipe', 'pipe', 'inherit'] })
const finished = once(match, 'close')
let log = ''
match.stdout.setEncoding('utf8')
match.stdout.on('data', text => {
  process.stdout.write(text)
  log += text
  if (log.includes('выиграл матч!')) viewer?.quit()
})
let viewer
try {
  const deadline = Date.now() + 130000
  while (!log.includes('Enter')) {
    assert.equal(match.exitCode, null, 'Demo shut down before the prompt')
    assert.ok(Date.now() < deadline, 'Server startup timed out')
    await wait(200)
  }
  viewer = mineflayer.createBot({ host, port, version: '1.21.1', username: 'Viewer',
    auth: 'offline', physicsEnabled: false })
  const hud = once(viewer._client, 'action_bar', { signal: AbortSignal.timeout(15000) })
  await once(viewer, 'spawn', { signal: AbortSignal.timeout(10000) })
  const [packet] = await hud
  await wait(1500)
  console.log(viewer.game.gameMode, viewer.entity.position)
  assert.equal(viewer.game.gameMode, 'spectator')
  assert.equal(viewer.entity.position.z, 14.5)
  assert.equal(viewer.entity.position.y, 89)
  assert.match(JSON.stringify(packet), /ТЕСТ/)
  assert.ok(viewer.players.Codex?.entity && viewer.players.Claude?.entity)
  viewer.chat('start')
  await wait(3000)
  const chatWorked = /выбирают тактику/.test(log)
  if (!chatWorked) match.stdin.end('\n')
  const [status] = await finished
  assert.equal(status, 0)
  assert.ok(chatWorked, 'Chat command ignored')
  assert.match(log, /выиграл матч! (3 : [012]|[012] : 3)/)
} finally {
  if (viewer && !log.includes('выиграл матч!')) viewer.quit()
  if (match.exitCode === null) {
    match.stdin.end('\n')
    await finished
  }
}
