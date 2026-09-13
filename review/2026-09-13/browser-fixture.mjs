// Isolated UI fixture. Uses the real Vue app, in-memory sample data, and no downstream services.
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const root = resolve(import.meta.dirname, '../../ai-workspace-web')
const require = createRequire(resolve(root, 'package.json'))
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
let nextId = 100
const session = (id, title) => ({ id, title, modelName:'fixture-model', kbId:1, pinned:false, favorite:false, updateTime:new Date().toISOString() })
const sessions = [session(1,'会话 A'), session(2,'会话 B')]
const messages = new Map(sessions.map(s => [s.id,[{id:s.id*10+1,role:'user',content:`问题 ${s.id}`},{id:s.id*10+2,role:'assistant',content:`历史回答 ${s.id}`}]]))
const result = (res, data) => {res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({code:200,message:'成功',data}))}
const fixture = {
  name:'review-fixture',
  transformIndexHtml(html) { return html.replace('<head>','<head><script>localStorage.setItem("token","review-fixture-only")</script>') },
  configureServer(server) {
    server.middlewares.use(async (req,res,next) => {
      if (!req.url?.startsWith('/api/')) return next()
      const url = new URL(req.url,'http://localhost'), path = url.pathname
      let text='';for await (const part of req) text+=part
      const body=text?JSON.parse(text):{}
      if (path==='/api/auth/info') return result(res,{id:1,username:'review',nickname:'审查测试用户',isAdmin:true,roles:['ROLE_ADMIN'],mustChangePassword:false})
      if (path==='/api/auth/refresh') return result(res,{token:'review-fixture-only'})
      if (path.endsWith('/model/list')) return result(res,[{id:1,modelName:'fixture-model',enabled:1},{id:2,modelName:'new-session-model',enabled:1}])
      if (path==='/api/kb/list') return result(res,[{id:1,kbName:'审查知识库'}])
      if (path.endsWith('/session/list')) return result(res,sessions)
      if (path.endsWith('/session/add')) {const s=session(++nextId,body.title);s.modelName=body.modelName;sessions.push(s);messages.set(s.id,[]);return result(res,s)}
      const match=path.match(/\/session\/(\d+)\/messages(?:\/(\d+))?$/)
      if (match) {
        const id=Number(match[1])
        if(req.method==='DELETE') messages.set(id,(messages.get(id)||[]).filter(m=>m.id!==Number(match[2])))
        return result(res,messages.get(id)||[])
      }
      if(path==='/api/chat/send'||path==='/api/rag/chat') {
        const id=body.sessionId, history=messages.get(id)||[]
        let content=body.content||body.question
        if(body.regenerateMessageId) {const index=history.findIndex(m=>m.id===body.regenerateMessageId);content=history[index-1]?.content;history.splice(index-1)}
        const user={id:++nextId,role:'user',content};history.push(user);messages.set(id,history)
        res.setHeader('Content-Type','text/event-stream');res.flushHeaders()
        const frame=data=>res.write(`data: ${JSON.stringify(data)}\n\n`)
        frame({type:'sources',sources:[]})
        let count=0, output=''
        const timer=setInterval(()=>{
          count++;const token=`片段${count} `;output+=token;frame({type:'token',token})
          if(count===(content?.includes('error')?2:16)) {
            const assistant={id:++nextId,role:'assistant',content:output};history.push(assistant)
            frame({type:'message_ids',userId:user.id,assistantId:assistant.id})
            if(content?.includes('error'))frame({error:'模拟中途故障'})
            res.end('data: [DONE]\n\n');clearInterval(timer)
          }
        },600)
        res.on('close',()=>{clearInterval(timer)})
        return
      }
      return result(res,[])
    })
  }
}
const server=await createServer({root,configFile:resolve(root,'vite.config.ts'),plugins:[fixture],server:{port:3107,strictPort:true,open:false,host:'127.0.0.1'}})
await server.listen()
console.log('Review fixture: http://127.0.0.1:3107/chat')
