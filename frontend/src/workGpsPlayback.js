import {flowTimeMillis} from './flowGpsLayers.js'
import {validPoint} from './parkingOwnership.js'

export function vehiclePlaybackIcon(BMap) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="38" height="30" viewBox="0 0 38 30"><rect x="3" y="7" width="20" height="15" rx="3" fill="#1d4ed8" stroke="white" stroke-width="2"/><path d="M23 12h7l5 6v4H23z" fill="#2563eb" stroke="white" stroke-width="2"/><circle cx="11" cy="23" r="4" fill="#172554" stroke="white" stroke-width="1.5"/><circle cx="29" cy="23" r="4" fill="#172554" stroke="white" stroke-width="1.5"/></svg>'
  return new BMap.Icon('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), new BMap.Size(38, 30),
    { anchor: new BMap.Size(19, 15), imageSize: new BMap.Size(38, 30) })
}


export function samplesOf(points){
 const byTime=new Map()
 for(const p of points){
  const t=flowTimeMillis(p.equipmentTime)
  if(t!=null&&validPoint(p))byTime.set(t,{time:t,longitude:+p.longitude,latitude:+p.latitude})
 }
 return [...byTime.values()].sort((a,b)=>a.time-b.time)
}
export function locate(track,time){
 if(!track.length)return null
 let lo=0,hi=track.length-1
 while(lo<hi){
  const mid=Math.ceil((lo+hi)/2)
  if(track[mid].time<=time)lo=mid
  else hi=mid-1
 }
 const a=track[lo],b=track[lo+1]
 if(!b||time<=a.time)return a
 if(b.time-a.time>300000)return {...a,gap:true}
 const ratio=(time-a.time)/(b.time-a.time)
 return {time,longitude:a.longitude+ratio*(b.longitude-a.longitude),latitude:a.latitude+ratio*(b.latitude-a.latitude)}
}
