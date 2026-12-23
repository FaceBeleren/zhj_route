import {optimize} from './workRouteOptimize.js'
self.onmessage=({data})=>{
 try{self.postMessage({result:optimize(data.draft,data.matrix)})}
 catch(e){self.postMessage({error:e.message})}
}
