import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, statSync, createReadStream, statfsSync } from 'node:fs'
import { resolve, extname, join } from 'node:path'
import { WebSocketServer, WebSocket } from 'ws'
import { apply, emptyDoc, uid, bounds, validKey, validEntry, isItem, peerColors, clamp } from '../src/board/model.ts'
import type { Chat, Entry, Item, Doc, Peer, Changes } from '../src/board/model.ts'

const port=Number(process.env.PORT??16483)
const dir=resolve(process.env.BOARD_DATA||'data')
const web=resolve(process.env.BOARD_WEB||'dist/client')
const host=process.env.BOARD_HOST
mkdirSync(dir,{recursive:true,mode:0o700})
const db=new DatabaseSync(join(dir,'boards.sqlite'))
db.exec(`
  PRAGMA journal_mode=WAL;
  PRAGMA synchronous=FULL;
  PRAGMA busy_timeout=5000;
  PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS boards (id TEXT PRIMARY KEY, viewer TEXT UNIQUE NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS objects (board TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(board,id), FOREIGN KEY(board) REFERENCES boards(id));
  CREATE TABLE IF NOT EXISTS chat (board TEXT NOT NULL, value TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS chat_room ON chat(board);
  CREATE TABLE IF NOT EXISTS receipts (board TEXT NOT NULL, id TEXT NOT NULL, UNIQUE(board,id));
`)
const lookup=db.prepare('SELECT id,viewer FROM boards WHERE id=? OR viewer=?')
const create=db.prepare('INSERT INTO boards VALUES (?,?,?)')
const load=db.prepare('SELECT id,value FROM objects WHERE board=?')
const save=db.prepare('INSERT INTO objects VALUES (?,?,?) ON CONFLICT(board,id) DO UPDATE SET value=excluded.value')
const drop=db.prepare('DELETE FROM objects WHERE board=? AND id=?')
const touch=db.prepare('UPDATE boards SET updated=? WHERE id=?')
const receipt=db.prepare('SELECT 1 FROM receipts WHERE board=? AND id=?')
const remember=db.prepare('INSERT INTO receipts VALUES (?,?)')
const trimIds=db.prepare('DELETE FROM receipts WHERE board=? AND rowid<=(SELECT rowid FROM receipts WHERE board=? ORDER BY rowid DESC LIMIT 1 OFFSET 512)')
const readChat=db.prepare('SELECT value FROM chat WHERE board=? ORDER BY rowid DESC LIMIT 120')
const addChat=db.prepare('INSERT INTO chat VALUES (?,?)')
const trimChat=db.prepare('DELETE FROM chat WHERE board=? AND rowid<=(SELECT rowid FROM chat WHERE board=? ORDER BY rowid DESC LIMIT 1 OFFSET 120)')
function transaction(f:()=>void){
  db.exec('BEGIN IMMEDIATE')
  try{ f();db.exec('COMMIT') }catch(e){db.exec('ROLLBACK');throw e}
}
type Room = {id:string;viewer:string;doc:Doc;bytes:number;sizes:Map<string,number>;members:Set<Client>;messages:Chat[]}
type Client = {ws:WebSocket;addr:string;room?:Room;peer:Peer;alive:boolean;tokens:number;last:number;lastCursor:number;lastChat:number}
const rooms=new Map<string,Room>(),clients=new Set<Client>()
const limits=new Map<string,{period:number;created:number;connections:number;volume:number}>()
function rates(ip:string){
  const period=Math.floor(Date.now()/3600000),r=limits.get(ip)
  if(r&&r.period===period)return r
  const next={period,created:0,connections:0,volume:0}
  limits.set(ip,next);return next
}
function storageOK(){
  const stats=statfsSync(dir)
  return stats.bavail*stats.bsize>1e9 && statSync(join(dir,'boards.sqlite')).size<8*1024**3
}
function send(ws:WebSocket,obj:unknown){
  if(ws.readyState!==WebSocket.OPEN)return
  if(ws.bufferedAmount>40*1024**2){ws.terminate();return}
  ws.send(typeof obj==='string'?obj:JSON.stringify(obj))
}
function broadcast(room:Room,obj:unknown,except?:Client,editorsOnly=false){
  const msg=JSON.stringify(obj)
  for(const c of room.members)if(c!==except&&(!editorsOnly||!c.peer.view))send(c.ws,msg)
}
function getRoom(key:string,ip:string):Room {
  const match=lookup.get(key,key)
  const id=String(match?.id??key)
  const cached=rooms.get(id)
  if(cached)return cached
  if(rooms.size>=160)throw Error('Слишком много открытых досок. Повторите позже.')
  const sizes=new Map<string,number>()
  let viewer=String(match?.viewer??'')
  const doc=emptyDoc()
  if(match){
    // p1 can be deleted when other pages exist.
    delete doc.p1
    for(const row of load.iterate(id)){
      const raw=String(row.value)
      doc[String(row.id)]=JSON.parse(raw);sizes.set(String(row.id),Buffer.byteLength(raw))
    }
  }else{
    if(id.startsWith('v-'))throw Error('Ссылка для просмотра недействительна')
    if(++rates(ip).created>80||!storageOK())throw Error('Сейчас нельзя создать новую доску')
    viewer='v-'+uid()
    transaction(()=>{
      create.run(id,viewer,Date.now())
      for(const entry of Object.values(doc)){
        const value=JSON.stringify(entry)
        save.run(id,entry.id,value)
        sizes.set(entry.id,Buffer.byteLength(value))
      }
    })
  }
  const messages=readChat.all(id).reverse().map(v=>JSON.parse(String(v.value)) as Chat)
  const room={id,viewer,doc,bytes:[...sizes.values()].reduce((s,n)=>s+n,0),sizes,members:new Set<Client>(),messages}
  rooms.set(id,room)
  return room
}
function commit(room:Room,id:string,changes:Changes){
  const next=apply(room.doc,changes,true)
  const modified=new Map<string,string>()
  let bytes=room.bytes
  for(const [key] of changes){
    const value=next[key]?JSON.stringify(next[key]):''
    modified.set(key,value);bytes+=Buffer.byteLength(value)-(room.sizes.get(key)||0)
  }
  if(bytes>bounds.maxBytes||bytes>room.bytes&&!storageOK())throw Error('Недостаточно места. Удалите часть изображений или создайте ещё одну доску.')
  transaction(()=>{
    for(const [key,json] of modified){
      if(json)save.run(room.id,key,json);else drop.run(room.id,key)
    }
    remember.run(room.id,id);trimIds.run(room.id,room.id)
    touch.run(Date.now(),room.id)
  })
  for(const [key,json] of modified){
    if(json)room.sizes.set(key,Buffer.byteLength(json));else room.sizes.delete(key)
  }
  room.bytes=bytes;room.doc=next
}
const short=(v:unknown,n:number)=>typeof v==='string'?v.trim().slice(0,n):''
function profile(peer:Peer,msg:Record<string,unknown>){
  peer.name=short(msg.name,40)||'Гость'
  peer.color=peerColors.includes(String(msg.color))?String(msg.color):peerColors[0]
}
function handle(c:Client,message:string){
  const msg=JSON.parse(message)
  const {peer,ws}=c,now=Date.now()
  if(!c.room){
    if(msg.type!=='join'||!validKey(msg.key))return ws.close(1008,'invalid link')
    const room=getRoom(msg.key,c.addr)
    if(room.members.size>=48)throw Error('На доске уже 48 участников')
    c.room=room
    profile(peer,msg);peer.view=msg.key===room.viewer
    peer.page=short(msg.page,32)||'p1'
    const confirmed=Array.isArray(msg.pending)?msg.pending.slice(0,512).filter((k:unknown)=>validKey(k)&&receipt.get(room.id,k)):[]
    send(ws,{type:'snapshot',me:peer.id,doc:room.doc,viewer:room.viewer,peers:[...room.members].map(m=>m.peer),
      messages:room.messages,confirmed,serverTime:now})
    room.members.add(c)
    broadcast(room,{type:'peer',peer},c)
    return
  }
  const room=c.room
  if(msg.type==='cursor'||msg.type==='profile'){
    if(msg.type==='profile')profile(peer,msg)
    if(msg.type==='cursor'){
      if(now-c.lastCursor<19&&msg.preview!==null)return
      c.lastCursor=now
      peer.page=short(msg.page,32)
      peer.x=Number.isFinite(msg.x)?clamp(msg.x,-1e7,1e7):undefined
      peer.y=Number.isFinite(msg.y)?clamp(msg.y,-1e7,1e7):undefined
      peer.preview=null
      if(!peer.view&&msg.preview&&message.length<50000&&isItem(msg.preview as Entry)&&validEntry(msg.preview)&&
        !['image','embed'].includes(msg.preview.kind))peer.preview=msg.preview as Item
    }
    broadcast(room,{type:'peer',peer},c)
    return
  }
  if(peer.view){send(ws,{type:'error',message:'Доступен только просмотр'});return}
  if(msg.type==='chat'){
    const text=short(msg.text,2000)
    if(!text)return
    if(now-c.lastChat<350)throw Error('Сообщения отправляются слишком часто')
    c.lastChat=now
    const entry:Chat={id:uid(),time:now,text,author:peer.id,color:peer.color,name:peer.name}
    transaction(()=>{addChat.run(room.id,JSON.stringify(entry));trimChat.run(room.id,room.id)})
    room.messages.push(entry);room.messages=room.messages.slice(-120)
    broadcast(room,{type:'chat',entry})
    return
  }
  if(msg.type==='change'&&validKey(msg.id)){
    if(receipt.get(room.id,msg.id)){send(ws,{type:'ack',id:msg.id});return}
    try{commit(room,msg.id,msg.changes)}
    catch(e){
      send(ws,{type:'reject',id:msg.id,message:reason(e)})
      return
    }
    peer.preview=null
    broadcast(room,{type:'change',id:msg.id,changes:msg.changes,author:peer.id})
  }
}
function reason(e:unknown){
  return e instanceof Error && /^[А-ЯЁ]/.test(e.message)?e.message:'Не удалось сохранить изменение'
}
const mime:Record<string,string>={'.css':'text/css','.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.woff2':'font/woff2','.txt':'text/plain','.png':'image/png','.ico':'image/x-icon'}
const api=createServer((req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Robots-Tag','noindex, nofollow')
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Content-Security-Policy',"default-src 'self'; base-uri 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob:; frame-src https:; form-action 'none'; frame-ancestors 'self'; object-src 'none'")
  if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405).end();return}
  const path=(req.url||'/').split('?')[0]
  if(path==='/health'){
    const ok=!!db.prepare('SELECT 1').get()
    res.writeHead(ok?200:503,{'Content-Type':'application/json'}).end(JSON.stringify({ok}));return
  }
  const target=path==='/'?'/index.html':path
  if(!/^\/(?:index\.html|favicon\.png|licenses\.txt|assets\/[\w.-]+)$/.test(target)||!mime[extname(target)]){
    res.writeHead(404).end();return
  }
  const filename=join(web,target)
  const info=statSync(filename,{throwIfNoEntry:false})
  if(!info?.isFile()){res.writeHead(404).end();return}
  if(target.startsWith('/assets/'))res.setHeader('Cache-Control','public, max-age=31536000, immutable')
  res.writeHead(200,{'Content-Type':mime[extname(target)],'Content-Length':info.size})
  if(req.method==='HEAD'){res.end();return}
  createReadStream(filename).on('error',()=>res.destroy()).pipe(res)
})
const wss=new WebSocketServer({noServer:true,maxPayload:36*1024**2,perMessageDeflate:false})
api.on('upgrade',(req,socket,head)=>{
  const origin=req.headers.origin
  const addr=host?String(req.headers['x-board-ip']??'unknown'):req.socket.remoteAddress||'dev'
  if(req.url!=='/live'||(host && origin!=='https://'+host)||
    (!host&&origin&&new URL(origin).host!==req.headers.host)||
    ++rates(addr).connections>1600||clients.size>=512){socket.destroy();return}
  wss.handleUpgrade(req,socket,head,ws=>{
    const c:Client={addr,ws,peer:{id:uid(),name:'Гость',color:peerColors[0],page:'p1'},alive:true,tokens:140,last:Date.now(),lastCursor:0,lastChat:0}
    clients.add(c)
    const timeout=setTimeout(()=>{if(!c.room)ws.close(1008,'join required')},12000)
    ws.on('pong',()=>{c.alive=true})
    ws.on('error',()=>ws.terminate())
    ws.on('message',(data,binary)=>{
      const now=Date.now()
      c.tokens=Math.min(140,c.tokens+(now-c.last)*.075)-1
      c.last=now
      const r=rates(addr)
      r.volume+=Array.isArray(data)?data.reduce((s,n)=>s+n.byteLength,0):data.byteLength
      if(binary||r.volume>640*1024**2||c.tokens<0){ws.close(1008,'rate limit');return}
      try{handle(c,data.toString())}
      catch(e){
        send(ws,{type:'error',message:reason(e),fatal:!c.room})
        if(!c.room)ws.close(1008,'room unavailable')
      }
    })
    ws.on('close',()=>{
      clearTimeout(timeout)
      clients.delete(c)
      if(!c.room)return
      c.room.members.delete(c)
      if(c.room.members.size===0)rooms.delete(c.room.id)
      else broadcast(c.room,{type:'leave',id:c.peer.id})
    })
  })
})
const heartbeat=setInterval(()=>{
  for(const c of clients){if(!c.alive)c.ws.terminate();else {c.alive=false;c.ws.ping()}}
  for(const [ip,r] of limits)if(r.period<Math.floor(Date.now()/3600000))limits.delete(ip)
},25000)
function close(){
  clearInterval(heartbeat)
  for(const client of clients)client.ws.close(1001,'restart')
  api.close(()=>{db.close();process.exit(0)})
  setTimeout(()=>process.exit(1),4500).unref()
}
process.on('SIGINT',close);process.on('SIGTERM',close)
api.listen(port,'127.0.0.1',()=>console.log('Board listening on 127.0.0.1:'+port))
