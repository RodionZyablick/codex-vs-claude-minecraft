import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createInterface as prompt } from 'node:readline/promises'
import { once } from 'node:events'

const testRun = process.argv.includes('--test-arena')
export const survival = process.argv[1]?.endsWith('survival.js')
export const directory = resolve(testRun ? (survival ? '.server/test-smp' : '.server/test')
  : (survival ? '.server/survival' : '.server'))
const jar = resolve('.server/server.jar')
const sha1 = '59353fb40c36d304f2035d51e7d6e6baa98dc05c'
const digest = data => createHash('sha1').update(data).digest('hex')
export const host = '127.0.0.1'
export const port = (survival ? 25570 : 25569) + (testRun ? 2 : 0)

async function prepare() {
  mkdirSync(directory, { recursive: true })
  const eula = resolve('.server/eula.txt')
  if (!existsSync(eula) && process.stdin.isTTY && !testRun) {
    const terminal = prompt({ input: process.stdin, output: process.stdout })
    try {
      console.log('Лицензионное соглашение Minecraft — https://aka.ms/MinecraftEULA')
      const answer = await terminal.question('Если принимаешь соглашение, введи YES, чтобы сохранить согласие в .server/eula.txt. ')
      if (answer.trim() === 'YES') writeFileSync(eula, 'eula=true\n', { flag: 'wx' })
    } finally {
      terminal.close()
    }
  }
  if (!existsSync(eula) || !/^eula=true\s*$/m.test(readFileSync(eula, 'utf8'))) {
    throw new Error('См. https://aka.ms/MinecraftEULA — если согласен, запиши eula=true в .server/eula.txt')
  }
  if (testRun || survival) writeFileSync(join(directory, 'eula.txt'), readFileSync(eula))
  if (!existsSync(jar) || digest(readFileSync(jar)) !== sha1) {
    console.log('Скачиваю Minecraft Server 1.21.1 с сайта Mojang…')
    const response = await fetch('https://piston-data.mojang.com/v1/objects/' + sha1 + '/server.jar',
      { signal: AbortSignal.timeout(120000) })
    if (!response.ok) throw new Error('Mojang HTTP ' + response.status)
    const data = Buffer.from(await response.arrayBuffer())
    if (digest(data) !== sha1) throw new Error('Не совпала контрольная сумма server.jar')
    writeFileSync(jar, data)
  }
  const world = survival ? [
    'level-name=world', 'level-type=minecraft:normal', 'generate-structures=true',
    'gamemode=survival', 'force-gamemode=false', 'spawn-protection=0',
    'spawn-animals=true', 'view-distance=8', 'simulation-distance=6',
    'motd=CODEX vs CLAUDE | Survival'
  ] : [
    testRun ? 'level-name=course' : 'level-name=duel', 'level-type=minecraft:flat', 'generate-structures=false',
    'generator-settings={"biome":"minecraft:plains","layers":[{"block":"minecraft:bedrock","height":1}]}',
    'gamemode=spectator', 'force-gamemode=true', 'spawn-protection=0',
    'spawn-animals=false', 'view-distance=5', 'simulation-distance=4',
    'motd=CODEX vs CLAUDE | First to 3'
  ]
  writeFileSync(join(directory, 'server.properties'), [
    'server-ip=' + host, 'server-port=' + port, 'online-mode=false',
    'enforce-secure-profile=false', 'enable-rcon=false', 'enable-query=false',
    ...world, 'pvp=true', 'difficulty=normal', 'allow-flight=true', 'spawn-monsters=true',
    'sync-chunk-writes=true'
  ].join('\n') + '\n')
}

export async function launch(signal, onFailure) {
  await prepare()
  signal.throwIfAborted()
  const bundled = join(process.env.APPDATA || '', '.minecraft/runtime/java-runtime-delta/windows/java-runtime-delta/bin/java.exe')
  const java = process.env.DUEL_JAVA || (existsSync(bundled) ? bundled : 'java')
  console.log(survival ? 'Загружаю мир выживания…' : 'Запускаю локальную арену…')
  const child = spawn(java, ['-Xms384M', '-Xmx1536M', '-XX:ActiveProcessorCount=4', '-jar', jar, 'nogui'],
    { cwd: directory, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: child.stdout })
  const closed = once(child, 'close').catch(() => {})
  let stopping = false
  const command = text => {
    if (child.stdin.writable) child.stdin.write(text + '\n')
  }
  const stop = async () => {
    stopping = true
    command('stop')
    const timer = setTimeout(() => child.kill(), 20000)
    await closed
    clearTimeout(timer)
  }
  child.on('error', onFailure)
  child.stdin.on('error', error => { if (!stopping) onFailure(error) })
  child.on('close', () => {
    if (!stopping) onFailure(new Error('Сервер остановился. Проверь ' + join(directory,'logs/latest.log') + ' и порт ' + port))
  })
  try {
    const ready = Promise.withResolvers()
    lines.on('line', line => {
      if (line.includes('Done (')) ready.resolve()
      if (/ERROR|Exception|Unknown or incomplete|Incorrect argument|<--\[HERE\]|FAILED TO BIND/.test(line)) console.log(line)
    })
    const startup = AbortSignal.any([signal, AbortSignal.timeout(120000)])
    startup.addEventListener('abort', () => ready.reject(startup.reason), { once: true })
    await ready.promise
    return { command, stop }
  } catch (error) {
    await stop()
    throw error
  }
}
