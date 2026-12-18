import { existsSync, globSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

function newest(pattern) {
  if (!process.env.LOCALAPPDATA) return
  const paths = globSync(pattern, { cwd: process.env.LOCALAPPDATA })
    .map(path => join(process.env.LOCALAPPDATA, path))
  return paths.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
}

export function executable(name) {
  const override = process.env[name.toUpperCase() + '_BIN']
  if (override) return override
  if (process.platform !== 'win32') return name
  if (name === 'claude') {
    const native = join(process.env.USERPROFILE, '.local', 'bin', 'claude.exe')
    if (existsSync(native)) return native
    return newest('Claude-Data/*/claude-code/*/*/claude.exe') ?? 'claude.exe'
  }
  return newest('OpenAI/Codex/bin/*/codex.exe') ?? 'codex.exe'
}

export function checkLogin() {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) {
    throw new Error('Для игры по подписке запусти без ANTHROPIC_API_KEY и ANTHROPIC_AUTH_TOKEN.')
  }
  for (const name of ['codex', 'claude']) {
    const args = name === 'claude' ? ['auth', 'status', '--text'] : ['login', 'status']
    const result = spawnSync(executable(name), args, { timeout: 15000, windowsHide: true })
    if (result.error) throw new Error(name + ' — ' + result.error.message)
    if (result.status !== 0) throw new Error('Проверь вход в ' + name + '. Запусти ' +
      (name === 'claude' ? 'login-claude.cmd' : 'codex login'))
    console.log(name + ' — вход выполнен')
  }
}

if (process.argv[2] === '--login-claude') {
  const result = spawnSync(executable('claude'), ['auth', 'login', '--claudeai'], { stdio: 'inherit' })
  if (result.error) console.error(result.error.message)
  process.exitCode = result.status ?? 1
}
