import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ref, reactive } from 'vue'

const component = readFileSync(new URL('../src/components/AssignedTripPlanning.vue', import.meta.url), 'utf8')
const scopeCode = component.slice(component.indexOf('function applyScope()'), component.indexOf('function newTrip()'))

function fixture() {
  const points = [1, 2, 3].map(facilityId => ({ facilityId, facilityName: '点' + facilityId, frequencyKey: facilityId === 3 ? '2/1' : '1/1' }))
  const scope = {
    sourceContext: { points, frequencyDays: [{ day: 1, indices: [0, 2] }, { day: 2, indices: [1] }] },
    context: reactive({ points: [...points] }),
    scopeMode: ref('ALL'), scopeSchemeId: ref('scheme-1'), scopeDay: ref(1), customIndices: ref([0, 1, 2]),
    remainingSelection: ref([2]), trips: ref([{ indices: [0, 1], lockedIndices: [1] }, { indices: [1], lockedIndices: [1] }]),
    balanceUndo: ref({}), balanceResult: ref({}), allocationPending: ref([{ index: 1 }]), status: ref(''), error: ref(''),
    scopeVisiblePoints: ref(points.map((point, index) => ({ point, index }))), frequencyBatch: ref('2/1')
  }
  const methods = new Function('scope', 'with (scope) { ' + scopeCode + '; return { applyScope, batchScope, batchFrequency }; }')(scope)
  return { ...scope, ...methods }
}

test('按天过滤同时更新分趟、锁定与待分配索引，不更改岗位全集', () => {
  const f = fixture()
  f.scopeMode.value = 'DAY'
  f.applyScope()
  assert.deepEqual(f.context.points.map(point => point.facilityId), [1, 3])
  assert.deepEqual(f.trips.value.map(trip => trip.indices), [[0], []])
  assert.deepEqual(f.trips.value.map(trip => trip.lockedIndices), [[], []])
  assert.deepEqual(f.remainingSelection.value, [1])
  assert.equal(f.sourceContext.points.length, 3)
  assert.deepEqual(f.context.participation.facilityIds, [1, 3])
  assert.equal(f.balanceUndo.value, null)
  f.scopeMode.value = 'ALL'
  f.applyScope()
  assert.deepEqual(f.context.points.map(point => point.facilityId), [1, 2, 3])
  assert.deepEqual(f.remainingSelection.value, [2, 1])
})

test('批量排除频次后自动分组只会获得保留的点位全集', () => {
  const f = fixture()
  f.scopeMode.value = 'CUSTOM'
  f.batchFrequency(false)
  assert.deepEqual(f.context.points.map(point => point.facilityId), [1, 2])
  assert.deepEqual(f.trips.value.map(trip => trip.indices), [[0, 1], [1]])
  assert.deepEqual(f.trips.value.map(trip => trip.lockedIndices), [[1], [1]])
  assert.deepEqual(f.remainingSelection.value, [])
  f.batchScope('NONE')
  assert.equal(f.context.points.length, 0)
  assert.deepEqual(f.trips.value.map(trip => trip.indices), [[], []])
})

test('生成插入队列只采用用户勾选的待分配点', async () => {
  const code = component.slice(component.indexOf('function generate()'), component.indexOf('function insertNext()'))
  const scope = {
    run: async (_, work) => work({ aborted: false }),
    trips: ref([{ id: 1, indices: [], lockedIndices: [], waypoints: [] }]),
    context: {
      points: [{ facilityId: 1 }, { facilityId: 2 }, { facilityId: 3 }],
      anchors: [], resolve: async () => ({ routes: [{ points: [] }] })
    },
    selectedRemaining: ref([1]), routes: ref([]), queue: ref([]), history: ref([]), status: ref(''),
    tripEndpoint: () => ({ role: 'START' }), tripTimeRange: () => {}
  }
  const generate = new Function('scope', 'with (scope) { ' + code + '; return generate; }')(scope)
  await generate()
  assert.deepEqual(scope.queue.value, [1])
})


test('沿用手选方案时按方案点位带入，不依赖频次周期或自动排班', () => {
  const f = fixture()
  f.sourceContext.frequencyDays = []
  f.sourceContext.schemes = [
    { id: 'scheme-1', name: '手选31点方案', indices: [0, 1], applicableDays: [] },
    { id: 'scheme-2', name: '另一个方案', indices: [2], applicableDays: [] }
  ]
  f.scopeMode.value = 'SCHEME'
  f.applyScope()
  assert.deepEqual(f.context.points.map(point => point.facilityId), [1, 2])
  assert.equal(f.context.participation.schemeName, '手选31点方案')
  f.scopeSchemeId.value = 'scheme-2'
  f.applyScope()
  assert.deepEqual(f.context.points.map(point => point.facilityId), [3])
  assert.deepEqual(f.trips.value.map(trip => trip.indices), [[], []])
  assert.deepEqual(f.remainingSelection.value, [0])
})
