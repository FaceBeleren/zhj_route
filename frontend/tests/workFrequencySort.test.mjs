import test from 'node:test'
import assert from 'node:assert/strict'
import {sortFrequencyRows as sort} from '../src/workFrequencySort.js'

const day='2026-12-01'
const a={name:'点10',active:2,count:10,counts:{},meanGap:null,configured:{period:2,count:1},
 schedule:{mode:'weekly',count:1,weekdays:[2,6]}}
const b={name:'点2',active:4,count:5,counts:{[day]:2},meanGap:3,configured:{period:1,count:1},
 calendar:{period:1,count:1,phase:day,errors:1,changed:[day]}}
test('频次表独立按天、次数和单日排序，不改变原数组',()=>{
 const rows=[a,b]
 for(const key of ['name','count'])assert.deepEqual(sort(rows,key),[b,a])
 for(const key of ['active',day,'configured','plan'])assert.deepEqual(sort(rows,key,-1),[b,a])
 assert.deepEqual(sort(rows,''),[a,b])
})
test('缺失指标置底，相同值保留原顺序',()=>{
 const c={...b,name:'点3'}
 for(const dir of [1,-1])for(const key of ['errors','meanGap','medianGap','longest']){
  const rows=[a,b,c].map(r=>({...r,medianGap:r.meanGap,longest:r.meanGap}))
  assert.deepEqual(sort(rows,key,dir).map(r=>r.name),['点2','点3','点10'])
 }
})
