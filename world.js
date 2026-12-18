import { Vec3 } from 'vec3'
import navigation from 'mineflayer-pathfinder'
import { setTimeout as sleep } from 'node:timers/promises'

const { goals, Movements, pathfinder } = navigation
const { GoalNear, GoalNearXZ, GoalFollow, GoalLookAtBlock } = goals
const directions = [[0,1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[0,-1,0]].map(p => new Vec3(...p))
const plain = /^(air|cave_air|void_air|short_grass|tall_grass|snow|fern)$/
const collected = new WeakMap()
export const stack = (bot, name) => bot.inventory.items().find(i => i.name === name)
const countOf = (bot, name) => bot.inventory.items().reduce((n,s) => n + (s.name === name ? s.count : 0),0)
const position = p => {
  if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isSafeInteger)) throw Error('Expected [x,y,z]')
  return new Vec3(...p)
}

export function navigationFor(bot) {
  bot.loadPlugin(pathfinder)
  const recent = new Set()
  collected.set(bot,recent)
  bot.on('playerCollect',(player,drop)=>{
    if (player?.id !== bot.entity.id || !drop) return
    recent.add(drop.id)
    if (recent.size > 64) recent.delete(recent.values().next().value)
  })
  const moves = new Movements(bot)
  moves.allowParkour = false
  moves.canDig = false
  moves.allow1by1towers = false
  moves.scafoldingBlocks = []
  bot.pathfinder.setMovements(moves)
  bot.pathfinder.thinkTimeout = 1500
}

async function move(bot, goal, signal, ms = 15000) {
  signal.throwIfAborted()
  if (goal.isEnd(bot.entity.position.floored())) return
  const stop = () => bot.pathfinder.setGoal(null)
  const timeout = setTimeout(stop,ms)
  signal.addEventListener('abort',stop,{once:true})
  try {
    await bot.pathfinder.goto(goal)
    signal.throwIfAborted()
    if (!goal.isEnd(bot.entity.position.floored())) throw Error('No path to target')
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort',stop)
    stop()
  }
}

async function equip(bot,name,destination = 'hand') {
  const found = stack(bot,name)
  if (!found) throw Error('Missing ' + name)
  await bot.equip(found,destination)
}

async function reach(bot, pos, signal) {
  const block = bot.blockAt(pos)
  if (!block) throw Error('Unloaded block')
  if (!bot.canSeeBlock(block) || bot.entity.position.distanceTo(pos) > 4) {
    await move(bot, new GoalLookAtBlock(pos,bot.world,{reach:4}),signal)
  }
  return bot.blockAt(pos)
}

function find(bot, name, distance = 32) {
  const type = bot.registry.blocksByName[name]
  if (!type) return
  const candidates = bot.findBlocks({matching:type.id,maxDistance:distance,count:64})
    .map(p=>bot.blockAt(p))
    .filter(b=>b && directions.some(d=>bot.blockAt(b.position.plus(d))?.boundingBox === 'empty'))
  return candidates.find(b=>bot.canSeeBlock(b)) ?? candidates[0]
}

async function pickup(bot,drop,signal,wait) {
  for (let attempt=0; attempt<3 && drop.isValid; attempt++) {
    const {x,y,z} = drop.position.floored()
    await move(bot,new GoalNear(x,y,z,0),signal,5000)
    await wait(350)
  }
  if (drop.isValid) throw Error('Item out of reach')
}

async function mine(bot, action, signal, wait) {
  const target = action.pos ? bot.blockAt(position(action.pos)) : find(bot,action.name)
  if (!target || target.name === 'air') throw Error('No matching block nearby')
  const block = await reach(bot,target.position,signal)
  if (!block || !bot.canDigBlock(block) || !bot.canSeeBlock(block)) throw Error('Out of reach')
  const tool = bot.pathfinder.bestHarvestTool(block)
  if (!block.canHarvest(tool?.type ?? null)) throw Error('Need a better tool for ' + block.name)
  if (tool) await bot.equip(tool,'hand')
  if (!Number.isFinite(bot.digTime(block)) || bot.digTime(block) > 15000) throw Error('Cannot mine with current tools')
  await bot.dig(block,true,'raycast')
  await wait(400)
  if (bot.blockAt(block.position)?.name === block.name) throw Error('Mining failed')
  const drop = bot.nearestEntity(e => e.name === 'item' && e.position.distanceTo(block.position) < 3.5)
  if (drop) await pickup(bot,drop,signal,wait)
  return block.name
}

async function place(bot, name, pos, signal, wait) {
  const p = bot.entity.position.floored()
  const targets = pos ? [position(pos)] : [p.offset(1,0,0),p.offset(0,0,1),p.offset(-1,0,0),p.offset(0,0,-1)]
  for (const dest of targets) {
    if (!plain.test(bot.blockAt(dest)?.name)) continue
    const dir = directions.find(d => bot.blockAt(dest.minus(d))?.boundingBox === 'block')
    if (!dir) continue
    const ref = await reach(bot,dest.minus(dir),signal)
    await equip(bot,name)
    if (bot.blockAt(dest)?.name !== 'air') await bot.dig(bot.blockAt(dest),true)
    await bot.placeBlock(ref,dir)
    await wait(250)
    return dest.toString()
  }
  throw Error('No adjacent support or clear space')
}

async function craft(bot, name, signal, wait) {
  const id = bot.registry.itemsByName[name]?.id
  if (!id) throw Error('Unknown item ' + name)
  const table = bot.recipesFor(id,null,1,null).length ? null : find(bot,'crafting_table',16)
  if (!bot.recipesFor(id,null,1,table).length) throw Error('Need materials or a crafting table for ' + name)
  const window = table ? await bot.openBlock(await reach(bot,table.position,signal)) : bot.inventory
  const before = countOf(bot,name)
  try {
    // The 1.21.1 recipe book places the ingredients. The server verifies the result.
    bot._client.write('craft_recipe_request',{windowId:window.id,recipe:'minecraft:' + name,makeAll:false})
    for (let i = 0; i < 20 && window.slots[0]?.name !== name; i++) await wait(80)
    if (window.slots[0]?.name !== name) throw Error('Recipe not unlocked or unsupported: ' + name)
    bot._client.write('window_click',{windowId:window.id,stateId:-1,slot:0,mode:1,
      mouseButton:0,changedSlots:[],cursorItem:{itemCount:0}})
    for (let i = 0; i < 20 && window.slots[0]; i++) await wait(80)
  } finally {
    if (table) window.close()
  }
  await wait(200)
  if (countOf(bot,name) <= before) throw Error('Craft not confirmed')
}

function mob(bot,a) {
  const e = bot.nearestEntity(e => e !== bot.entity && e.isValid &&
    (a.id != null ? e.id === a.id : (e.username ?? e.name) === a.name))
  if (!e) throw Error('Target is gone')
  return e
}

async function useContainer(bot,a,signal,wait) {
  const type = a.action === 'smelt' ? 'furnace' : 'chest'
  const pos = a.pos ? position(a.pos) : find(bot,type,16)?.position
  if (!pos) throw Error('No ' + type)
  const block = await reach(bot,pos,signal)
  const w = type === 'furnace' ? await bot.openFurnace(block) : await bot.openContainer(block)
  try {
    const id = name => bot.registry.itemsByName[name]?.id
    if (a.action === 'store') await w.deposit(id(a.name),null,a.count)
    if (a.action === 'take') await w.withdraw(id(a.name),null,a.count)
    if (a.action === 'smelt') {
      if (w.outputItem()) await w.takeOutput()
      if (a.fuel) await w.putFuel(id(a.fuel),null,1)
      if (a.name) await w.putInput(id(a.name),null,a.count)
      if (w.inputItem()) {
        for (let n = 0; n < 48 && !w.outputItem(); n++) await wait(250)
        if (w.outputItem()) await w.takeOutput()
      }
    }
    return w.containerItems().map(s => s.name + ' x' + s.count).join(', ').slice(0,250)
  } finally {
    w.close()
  }
}

export async function perform(bot,a,signal) {
  const wait = ms => sleep(ms,undefined,{signal})
  const { action, name, pos, count } = a
  signal.throwIfAborted()
  if (!bot.isAlive) throw Error('Respawning')
  switch (action) {
    case 'go': {
      const p = position(pos)
      await move(bot, new GoalNear(p.x,p.y,p.z,a.range ?? 1),signal)
      break
    }
    case 'explore': {
      const p = position(pos)
      const normal = bot.pathfinder.movements
      const travel = new Movements(bot)
      travel.allowParkour = false
      // Allow steps out of pits, using only materials the player actually has.
      for (const type of ['crafting_table','furnace','barrel','chest']) {
        travel.blocksCantBreak.add(bot.registry.blocksByName[type].id)
      }
      bot.pathfinder.setMovements(travel)
      try {
        await move(bot,new GoalNearXZ(p.x,p.z,2),signal)
      } finally {
        bot.pathfinder.setMovements(normal)
      }
      break
    }
    case 'seek': {
      const target = find(bot,name,48)
      if (!target) throw Error('Cannot find ' + name)
      await reach(bot,target.position,signal)
      return target.position.toString()
    }
    case 'mine':
    case 'craft':
      for (let i = 0; i < count; i++) {
        signal.throwIfAborted()
        if (action === 'mine') await mine(bot,a,signal,wait)
        else await craft(bot,name,signal,wait)
      }
      break
    case 'place': return place(bot,name,pos,signal,wait)
    case 'equip': await equip(bot,name,a.slot); break
    case 'eat': await equip(bot,name); await bot.consume(); break
    case 'drop': await bot.toss(stack(bot,name).type,null,count); break
    case 'sleep':
    case 'activate': {
      const block = await reach(bot,position(pos),signal)
      if (name) await equip(bot,name)
      if (action === 'sleep') await bot.sleep(block)
      else await bot.activateBlock(block)
      await wait(300)
      bot.currentWindow?.close()
      break
    }
    case 'use':
      if (name) await equip(bot,name)
      if (pos) await bot.lookAt(position(pos).offset(0.5,0.5,0.5),true)
      bot.activateItem()
      try { await wait(count * 250) } finally { bot.deactivateItem() }
      break
    case 'pickup':
      if (!collected.get(bot)?.has(a.id)) await pickup(bot,mob(bot,a),signal,wait)
      break
    case 'follow':
    case 'attack':
    case 'interact': {
      const target = mob(bot,a)
      for (let i = 0; i < count && target.isValid; i++) {
        await move(bot,new GoalFollow(target,2),signal,8000)
        if (!target.isValid) break
        await bot.lookAt(target.position.offset(0,target.height * 0.65,0),true)
        if (action === 'attack' && bot.entity.position.distanceTo(target.position) < 3) bot.attack(target)
        if (action === 'interact') bot.activateEntity(target)
        await wait(750)
        if (action === 'interact') bot.currentWindow?.close()
      }
      break
    }
    case 'smelt': case 'inspect': case 'store': case 'take': return useContainer(bot,a,signal,wait)
    case 'wait': await wait(count * 1000); break
    default: throw Error('Unsupported action ' + action)
  }
  return 'ok'
}
