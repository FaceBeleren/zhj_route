import test from 'node:test'
import assert from 'node:assert/strict'
import {routePattern} from '../src/routePatterns.js'
import {routeIntervals,visibleIntervals} from '../src/routeIntervals.js'

const dates=Array.from({length:29},(_,i)=>new Date(Date.UTC(2026,10,23+i)).toISOString().slice(0,10))
function analyze(paths){
  const visits=paths.flatMap((seq,i)=>[...seq].map((key,order)=>({
    car:'甲',day:dates[i],key,name:key,order,type:'collect'
  })))
  const tree=routePattern(visits,dates,{car:'甲'})
  const blocks=routeIntervals(tree)
  for(const [i,day] of dates.entries()){
    for(const keys of [[],blocks.map(b=>b.key)]){
      const ids=visibleIntervals(blocks,day,keys).flatMap(s=>{
        if(s.control)return []
        const chosen=s.visible.filter(v=>v.days.includes(day))
        assert.equal(chosen.length,1)
        return chosen[0].ids
      })
      assert.equal(ids.map(id=>tree.nodes.get(id).name).join(''),paths[i])
    }
  }
  return blocks
}

test('连续前移只展开一个区间，切回常规日期后保留隔日分叉',()=>{
  const blocks=analyze(dates.map((_,i)=>(['DABCE','DCBAE'][i] || 'ABCDE')+(i%2?'X':'Y')))
  const regular=visibleIntervals(blocks,dates[2],[])
  const range=blocks.find(b=>b.normal)
  assert.deepEqual(range.dates,dates.slice(0,2))
  assert.equal(regular.some(s=>s.auto),false)
  assert.ok(regular.some(s=>s.visible?.length===2 && s.visible.every(v=>v.ids.length)))
  const special=visibleIntervals(blocks,dates[0],[])
  assert.equal(special.filter(s=>s.auto).length,1)
  assert.equal(special.find(s=>s.adjusted).visible.length,3)
  assert.ok(visibleIntervals(blocks,'',[range.key]).some(s=>s.adjusted))
})
test('不同区间按日期独立展开，缺站和二次到访都能还原',()=>{
  const blocks=analyze(dates.map((_,i)=>['BACDEFG','ABCDEGF','ACDEFG','ABBCDEFG'][i] || 'ABCDEFG'))
  const left=visibleIntervals(blocks,dates[0],[]).filter(s=>s.auto)
  const right=visibleIntervals(blocks,dates[1],[]).filter(s=>s.auto)
  assert.equal(left.length,1)
  assert.equal(right.length,1)
  assert.notEqual(left[0].key,right[0].key)
})
test('手动门槛高于每周一次的出现天数时仍展示周期分支',()=>{
  const paths=dates.map((_,i)=>i%7===1?'AXB':'AB')
  const visits=paths.flatMap((seq,i)=>[...seq].map((key,order)=>({car:'甲',day:dates[i],key,name:key,order,type:'collect'})))
  const view=visibleIntervals(routeIntervals(routePattern(visits,dates,{car:'甲'}),5),'',[])
  assert.ok(view.some(s=>s.visible?.length===2))
})
