import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { executable } from './clients.js'
import { labels, names } from './arena.js'

const run = promisify(execFile)

export function parseMove(answer) {
  const word = answer.trim().toLowerCase().replace(/^[`"']+|[`"'.!]+$/g, '')
  if (!Object.hasOwn(labels, word)) throw new Error('ожидалась одна из тактик ' + Object.keys(labels).join(', '))
  return word
}

function prompt(state) {
  return [
    'Play a Minecraft Java 1.21.1 sword duel. Win three rounds first. Choose the best next tactic.',
    'No tools. Reply with ONE word only: rush, left, right, counter, crit or kite.',
    'rush=sprint straight for knockback, left/right=circle while closing, counter=retreat between strikes,',
    'crit=jump to land stronger strikes while falling, kite=back off while still hitting within reach.',
    'Automatic aiming and attacks. Iron armor and swords, no regeneration, glass walls. More HP wins at 25s.',
    'Your state (health out of 20, distances in blocks): ' + JSON.stringify(state)
  ].join(' ')
}

export async function decide(i, state, signal) {
  return parseMove(await ask(i, prompt(state), signal))
}

export async function ask(i, request, signal) {
  const name = names[i].toLowerCase()
  const args = i === 0
    ? ['exec', '--ephemeral', '--ignore-user-config', '--no-subagents', '--skip-git-repo-check',
        '--sandbox', 'read-only', '--color', 'never', '-c', 'model_reasoning_effort="low"']
    : ['-p', '--safe-mode', '--tools', '', '--disallowedTools', 'mcp__*',
        '--no-session-persistence', '--output-format', 'text', '--effort', 'low']
  try {
    const task = run(executable(name), [...args, request], {
      signal, timeout: 45000, windowsHide: true, maxBuffer: 1024 * 1024, cwd: process.cwd()
    })
    task.child.stdin?.end()
    const { stdout } = await task
    return stdout.trim()
  } catch (error) {
    signal.throwIfAborted()
    const detail = error.killed ? 'нет ответа за 45 секунд' :
      (error.stderr?.trim() || error.stdout?.trim() || error.message).slice(-360)
    throw new Error(names[i] + ' — ' + detail)
  }
}

export function practice(i, state) {
  const moves = [['rush', 'left', 'counter'], ['right', 'crit', 'rush']]
  return moves[i][(state.round - 1 + state.stage) % 3]
}
