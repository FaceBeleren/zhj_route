import {optimizeFuture} from './workFuture.js'
self.onmessage=({data})=>{
 try{
  const result=optimizeFuture(data.draft,data.matrix,progress=>self.postMessage({progress}))
  self.postMessage({result})
 }catch(e){self.postMessage({error:e.message})}
}
