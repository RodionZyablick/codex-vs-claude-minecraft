import mineflayer from 'mineflayer'
import { once } from 'node:events'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { launch, host, port, directory } from './server.js'
import { checkLogin } from './clients.js'
import { names } from './arena.js'
import { observe, practicePlan, think } from './planner.js'
import { perform, navigationFor } from './world.js'

const demo = process.argv.includes('--demo')
const test = process.argv.includes('--test-arena')
const turnLimit = test ? Number(process.argv.find(x=>x.startsWith('--turns='))?.split('=')[1] || Infinity) : Infinity
const controller = new AbortController()
const { signal } = controller
const wait = ms => delay(ms,undefined,{signal})
const bots = []
const inbox = [[],[]]
const goals = ['Вход в мир','Вход в мир']
const fail = error => controller.abort(error)
process.on('SIGINT', () => fail(new Error('Остановлено')))
process.on('SIGTERM', () => fail(new Error('Остановлено')))

function watch(send,user,text) {
  if (names.includes(user) || !/^[A-Za-z0-9_]{1,16}$/.test(user)) return
  const target = names.find(name => text.trim().toLowerCase() === '!' + name.toLowerCase())
  if (target) {
    send('gamemode spectator ' + user)
    send('tp ' + user + ' ' + target)
  }
  if (text.trim() === '!play') send('gamemode survival ' + user)
}

async function connect(username,send) {
  const bot = mineflayer.createBot({host,port,username,version:'1.21.1',auth:'offline',hideErrors:true})
  bots.push(bot)
  bot.on('error',fail)
  bot.on('end',()=>{if(!signal.aborted) fail(Error(username + ' отключился'))})
  bot.on('kicked',reason=>fail(Error(username+' — '+JSON.stringify(reason))))
  if (username === names[0]) {
    bot.on('chat',(user,text)=>watch(send,user,text))
    bot.on('playerJoined',player=>{
      if (names.includes(player.username) || !/^[A-Za-z0-9_]{1,16}$/.test(player.username)) return
      send('tellraw ' + player.username + ' ' + JSON.stringify({text:'Наблюдать за ботом — !codex или !claude. Вернуться в выживание — !play',color:'yellow'}))
    })
  }
  await once(bot,'spawn',{signal:AbortSignal.any([signal,AbortSignal.timeout(60000)])})
  navigationFor(bot)
  await bot.waitForChunksToLoad()
  return bot
}

async function play(bot,i,send) {
  const file = join(directory,bot.username + '.json')
  const saved = !demo && existsSync(file) ? JSON.parse(readFileSync(file,'utf8')) : {}
  let memory = saved.memory, last = saved.last
  let failures = 0
  let generation = 0
  bot.on('death',()=>{
    generation++
    bot.pathfinder.setGoal(null)
    console.log(bot.username,'погиб',bot.entity.position.toString())
    last = {event:'death',pos:bot.entity.position.floored().toString()}
  })
  for (let turn=0; turn<turnLimit && !signal.aborted; turn++) {
    while (!bot.isAlive || bot.isSleeping) await wait(1000)
    const life = generation
    const state = {...observe(bot),memory,last,messages:inbox[i].splice(0)}
    let plan
    try {
      plan = demo ? practicePlan(state,i) : await think(i,state,signal)
      failures = 0
    } catch (error) {
      signal.throwIfAborted()
      if (++failures >= 2) throw error
      console.error(bot.username,error.message)
      await wait(5000)
      continue
    }
    if (generation !== life) continue
    goals[i] = plan.goal || plan.actions[0].action
    console.log(bot.username,state.pos,goals[i],plan.actions.map(a => [a.action,a.name ?? a.id].join(' ')).join(' → '))
    if (plan.message) {
      inbox[1-i].push(plan.message)
      send('tellraw @a ' + JSON.stringify({text:bot.username+' » '+plan.message,color:i?'gold':'aqua'}))
    }
    memory = plan.memory || memory
    const history = []
    for (const action of plan.actions) {
      if (life !== generation || !bot.isAlive || bot.isSleeping) break
      try {
        const result = await perform(bot,action,signal)
        history.push({action,result})
        if (test) console.log(bot.username,action.action,result)
        last = {history}
      } catch(error) {
        signal.throwIfAborted()
        bot.pathfinder.setGoal(null)
        bot.clearControlStates()
        if (generation === life) last = {history,action,error:error.message.slice(0,180)}
        console.log(bot.username,action.action,error.message.slice(0,180))
        break
      }
    }
    if (!demo) writeFileSync(file,JSON.stringify({memory,last},null,2))
    if (turn+1 < turnLimit) await wait(demo ? 1000 : 4000)
  }
}

async function main() {
  if (!demo) checkLogin()
  console.log(demo ? 'Демо выживания • локальные боты' : 'Выживание • обе модели расходуют лимиты до остановки через Ctrl+C')
  const {command:send,stop} = await launch(signal,fail)
  let hud
  try {
    console.log('Minecraft Java 1.21.1 → ' + host + ':' + port)
    await Promise.all(names.map(name=>connect(name,send)))
    hud = setInterval(()=>{
      const info = bots.map((bot,i)=>({text:bot.username + ' ' + Math.ceil(bot.health) + ' ♥ ' + goals[i].slice(0,34),color:i?'gold':'aqua'}))
      send('execute if entity @a[gamemode=spectator] run title @a[gamemode=spectator] actionbar '+JSON.stringify(['',info[0],'   •   ',info[1]]))
    },1000)
    await Promise.all(bots.map((bot,i)=>play(bot,i,send)))
  } finally {
    clearInterval(hud)
    controller.abort()
    for(const bot of bots) {
      bot.pathfinder?.setGoal(null)
      bot.quit()
    }
    await stop()
  }
}
main().catch(error=>{
  console.error('Остановка —',error.name === 'AbortError' ? signal.reason?.message : error.message)
  process.exitCode = 1
})
