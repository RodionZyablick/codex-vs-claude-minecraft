import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePlan, practicePlan } from './planner.js'

test('Игрок сам выбирает цель, координаты и порядок действий', () => {
  const plan = parsePlan(JSON.stringify({
    goal: 'Построить маяк', memory: 'Вход в пещеру у воды',
    actions: [{action:'go',pos:[-5,72,31],range:0},{action:'place',name:'torch',pos:[-4,72,31]}]
  }))
  assert.equal(plan.goal,'Построить маяк')
  assert.deepEqual(plan.actions[0].pos,[-5,72,31])
  assert.equal(plan.actions[0].range,0)
  assert.equal(plan.actions[1].name,'torch')
})

test('Ответ модели не может передать серверную команду', () => {
  for (const action of [{action:'op'}, {action:'tp'}, {action:'mine',name:'oak_log\nstop'},
    {action:'go',pos:[3,null,4]}, {action:'attack',id:'@a'}]) {
    assert.throws(()=>parsePlan(JSON.stringify({actions:[action]})))
  }
})

test('Длинное действие ограничено одной серией, следующая зависит от результата', () => {
  const {actions} = parsePlan(JSON.stringify({actions:Array(12).fill({action:'wait',count:99})}))
  assert.equal(actions.length,6)
  assert.equal(actions[0].count,8)
})

test('Демо подстраивается под инвентарь и доступные деревья', () => {
  const state={inventory:{},pos:[4,64,3],blocks:{birch_log:[[2,64,3]]},nearby:[],food:20}
  assert.equal(practicePlan(state,0).actions[0].name,'birch_log')
  assert.equal(practicePlan({...state,inventory:{birch_log:2}},0).actions[0].name,'birch_planks')
  assert.equal(practicePlan({...state,inventory:{apple:1},food:10},1).actions[0].action,'eat')
  assert.equal(practicePlan({...state,blocks:{}},1).actions[0].action,'explore')
})
