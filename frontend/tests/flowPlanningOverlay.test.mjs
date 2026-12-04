import test from 'node:test'
import assert from 'node:assert/strict'
import { flowComparisonSourceMismatch, flowPlanningOverlayLayers } from '../src/flowPlanningOverlay.js'
import { routeOverviewPoints } from '../src/routeOverview.js'

const template = () => ({ unitId: 'technology', unitName: '科技公司', routeId: 3613, routeName: '测试扩充路线',
  points: [{ facilityId: 'split-A' }], mapLayers: [
    { key: 'plan-0', label: '规划 · 第1趟', templateReference: true, color: '#64748b', points: [{ facilityId: 'split-A', longitude: 118, latitude: 36 }, { facilityId: 'split-B', longitude: 118.1, latitude: 36 }], segments: [{ durationMinutes: 10, distance: 1000, pathSource: 'OD_CACHE', path: [{ longitude: 118, latitude: 36 }, { longitude: 118.1, latitude: 36 }] }] },
    { key: 'plan-1', label: '规划 · 第2趟', templateReference: true, color: '#64748b', points: [{ facilityId: 'split-C', longitude: 118.2, latitude: 36 }, { facilityId: 'split-D', longitude: 118.3, latitude: 36 }], segments: [] }
  ] })

test('科技公司拆分点规划可叠加淄博不同岗位流水，ID不一致不抹掉规划道路', () => {
  const plan = template(), original = structuredClone(plan)
  assert.match(flowComparisonSourceMismatch(plan, 'zibo', 534), /不同公司/)
  const layers = flowPlanningOverlayLayers(plan, true, true)
  assert.deepEqual(layers.map(layer => layer.key), ['plan-0', 'plan-1'])
  assert.equal(layers[0].segments[0].distance, 1000)
  assert.deepEqual(routeOverviewPoints(layers).map(point => point.facilityId), ['split-A', 'split-B', 'split-C', 'split-D'])
  assert.deepEqual(plan, original)
})

test('相同公司不同岗位也可显示；公司岗位一致仍保持原有评分资格', () => {
  const plan = template()
  assert.match(flowComparisonSourceMismatch(plan, 'technology', 9999), /不同岗位/)
  assert.equal(flowPlanningOverlayLayers(plan, true, true).length, 2)
  assert.equal(flowComparisonSourceMismatch(plan, 'technology', '3613'), '')
})

test('规划路线勾选独立控制图层，切换实际公司岗位不会改变捕获的规划', () => {
  const plan = template()
  for (const [company, route] of [['zibo', 534], ['other', 888], ['technology', 3613]]) {
    flowComparisonSourceMismatch(plan, company, route)
    assert.equal(flowPlanningOverlayLayers(plan, true, true).length, 2)
    assert.deepEqual(flowPlanningOverlayLayers(plan, true, false), [])
  }
  assert.equal(plan.unitId, 'technology')
  assert.equal(plan.routeId, 3613)
  assert.deepEqual(flowPlanningOverlayLayers(plan, false, true), [])
  assert.deepEqual(flowPlanningOverlayLayers(null, true, true), [])
})

test('未选择实际岗位时仍保留规划几何，不错误开放跨来源的顺序统计', () => {
  const plan = template()
  assert.ok(flowComparisonSourceMismatch(plan, '', ''))
  assert.equal(flowPlanningOverlayLayers(plan, true, true).length, 2)
  assert.match(flowComparisonSourceMismatch(plan, 'zibo', 534), /暂不计算/)
  assert.equal(flowComparisonSourceMismatch(null, '', ''), '')
})
