// The same small document format is used in saved files, the browser and the server.
// Items use world coordinates. Lines and paths keep their points relative to their box.
export type Point = { x:number; y:number }
export type Box = Point & { w:number; h:number }
export type Camera = Point & { z:number }
export type Grid = 'grid'|'dots'|'plain'|'ruled'|'dark'
export type Meta = {
  kind:'board'; id:'meta'; name:string; grid:Grid; // timer values are shared
  end?:number; left?:number; duration?:number; timerName?:string
}
export type Page = {kind:'page'; id:string; name:string; z:number}
export const shapes = ['rect','round','ellipse','triangle','diamond','bubble','slant','star','blockArrow',
  'hexagon','pentagon','trapezoid','heart','cloud','cylinder','cross','octagon','rightTriangle'] as const
export type Shape = typeof shapes[number]
export const shapeNames = ['Прямоугольник','Со скруглением','Эллипс','Треугольник','Ромб','Реплика','Параллелограмм','Звезда','Стрелка',
  'Шестиугольник','Пятиугольник','Трапеция','Сердце','Облако','Цилиндр','Крест','Восьмиугольник','Прямоугольный треугольник']
export const kinds = ['pen','marker','text','note','shape','line','frame','card','image','embed','mind','column'] as const
export type Kind = typeof kinds[number]
export type FontName = 'Open Sans'|'Montserrat'|'Caveat'|'Arial'|'Georgia'|'Consolas'
export type Tip = 'none'|'arrow'|'circle'|'bar'
export type Item = Box & {
  id:string; page:string; kind:Kind; z:number
  group?:string; locked?:boolean
  color?:string; fill?:string; ink?:string; opacity?:number
  stroke?:number; dash?:'solid'|'dash'|'dot'; shape?:Shape
  points?:number[] // [x,y,pressure, ...]; for lines: [x1,y1,x2,y2, bendX?,bendY?]
  start?:Tip; end?:Tip; from?:string; to?:string; curve?:'straight'|'curve'|'elbow'
  text?:string; size?:number; font?:FontName; bold?:boolean; italic?:boolean
  align?:'left'|'center'|'right'; bullet?:boolean; link?:string
  done?:boolean; owner?:string; tag?:string
  src?:string; name?:string; parent?:string
}
export type Entry = Item|Page|Meta
export type Doc = Record<string,Entry> & { meta:Meta }
export type Peer = { id:string; name:string; color:string; page:string; x?:number; y?:number; view?:boolean; preview?:Item|null }
export type Chat = { id:string; name:string; color:string; text:string; time:number; author:string }
export type Changes = [string,Record<string,unknown>|null][]
export type Transaction = {id:string; changes:Changes}
export type HistoryEntry = {forward:Changes; backward:Changes}
export type Tool = 'select'|'pan'|'erase'|'laser'|Exclude<Kind,'image'|'embed'|'column'>
export type Settings = {
  pen:string; marker:string; penSize:number; markerSize:number; eraserSize:number; eraseMode:'whole'|'part'
  note:string; shape:Shape; shapeFill:string; shapeLine:string; stroke:number;
  start:Tip; end:Tip; curve:Item['curve']; line:string; lineSize:number;
  font:FontName; fontSize:number; text:string; frame:number; snap:boolean; penOnly:boolean
}
export const colors = ['#0c0c0c','#ffffff','#cc103b','#f78a25','#fba176','#ffda00','#9ccc17','#70cda8',
  '#267f80','#4392ff','#84b8f9','#ef547e','#f566b1','#b456d6']
export const papers = ['#fff89a','#ff9940','#c9de47','#73c9c0','#e686b4','#ef6977','#72d3fa','#edc700','#d8fa8a',
  '#95d56b','#fac9dc','#b17dc0','#9ebff5','#7c87ff']
export const peerColors = ['#427def','#af56df','#078d88','#e45175','#d26b27','#5363d4','#1f9452']
export const fonts:FontName[]=['Open Sans','Montserrat','Caveat','Arial','Georgia','Consolas']
export const defaultSettings:Settings = {
  pen:colors[0],marker:'#ffda00',penSize:3,markerSize:22,eraserSize:26,eraseMode:'whole', note:papers[0],
  shape:'rect',shapeFill:'transparent',shapeLine:'#252931',stroke:2,start:'none',end:'arrow',curve:'straight',
  line:'#252931',lineSize:2,font:'Open Sans',fontSize:24,text:'#18191f',frame:0,snap:false,penOnly:false,
}
export const bounds = { maxItems:10000, maxBytes:32*1024*1024, maxImage:2*1024*1024, maxPoints:60000, maxText:12000 }
export const clamp=(n:number,min:number,max:number)=>Math.max(min, Math.min(n,max))
export const uid = () => crypto.randomUUID().replaceAll('-','')
export const validKey=(s:unknown):s is string=>typeof s==='string' && /^(v-)?[a-f0-9]{32}$/.test(s)
export const isItem = (e?:Entry):e is Item => !!e && e.kind!=='board' && e.kind!=='page'
export const isInk = (e:Item)=>e.kind==='pen'||e.kind==='marker'
export const editable = (e:Item)=>!isInk(e)&&!['image','embed'].includes(e.kind)
export const byZ = (a:Item|Page,b:Item|Page)=>a.z-b.z||a.id.localeCompare(b.id)
export const pagesOf = (doc:Doc)=>Object.values(doc).filter((v):v is Page=>v.kind==='page').sort(byZ)
export const layer = (i:Item) => i.kind==='frame'?0:i.kind==='column'?1:2
export const itemsOf = (doc:Doc,page:string)=>Object.values(doc).filter((v):v is Item=>isItem(v)&&v.page===page)
  .sort((a,b)=>layer(a)-layer(b)||byZ(a,b))
export const emptyDoc = (name='Ваша первая доска'):Doc=>({
  meta:{id:'meta',kind:'board',name,grid:'grid'},
  p1:{id:'p1',kind:'page',name:'Страница 1',z:1}
})
export function makeItem(kind:Kind,page:string,z:number,box:Box,extra:Partial<Item>={}): Item {
  return {...box,kind,page,z,id:uid(),...extra}
}
export function normalizeUrl(value:string,embed=false) {
  try {
    const u=new URL(value)
    if(u.username||u.password||!['https:',...(!embed?['http:']:[])].includes(u.protocol))return ''
    return u.href
  } catch {return ''}
}
export function duplicate(items:Item[],page:string,dx:number,dy:number,z:number){
  const ids=new Map(items.map(item=>[item.id,uid()]))
  const groups=new Map<string,string>()
  return items.map((item,k)=>{
    const next={...item,id:ids.get(item.id)!,page,x:item.x+dx,y:item.y+dy,z:z+k}
    if(item.group){
      if(!groups.has(item.group))groups.set(item.group,uid())
      next.group=groups.get(item.group)
    }
    for(const key of ['parent','from','to'] as const)if(item[key])next[key]=ids.get(item[key]!)
    return next
  })
}
export const same=(a:unknown,b:unknown)=>a===b||Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,k)=>v===b[k])
const data=(e:Entry)=>e as Record<string,unknown>
// Only changed fields travel over the wire. A move never replaces another person's text.
export function diff(doc:Doc,upserts:Entry[],deletes:string[]=[]):HistoryEntry {
  const forward:Changes=[],backward:Changes=[]
  for(const entry of upserts){
    const was=doc[entry.id]
    if(!was){forward.push([entry.id,data(entry)]);backward.push([entry.id,null]);continue}
    const after:Record<string,unknown>={},before:Record<string,unknown>={}
    for(const key of new Set([...Object.keys(was),...Object.keys(entry)])){
      const a=data(was)[key], b=data(entry)[key]
      if(!same(a,b)){after[key]=b??null;before[key]=a??null}
    }
    if(Object.keys(after).length){forward.push([entry.id,after]);backward.push([entry.id,before])}
  }
  for(const id of new Set(deletes))if(doc[id] && id!=='meta'){
    forward.push([id,null]); backward.push([id,data(doc[id])])
  }
  return {forward,backward}
}
// When undoing a command, preserve fields edited by another participant afterwards.
export function inverse(doc:Doc,history:HistoryEntry):HistoryEntry {
  const a:Entry[]=[],d:string[]=[]
  history.backward.forEach(([id,old],i)=>{
    const current=doc[id],next=history.forward[i][1]
    if(!current){if(old && next===null)a.push(old as Entry);return}
    if(!next)return
    if(!old){
      if(Object.keys(current).every(k=>same(data(current)[k],next[k])))d.push(id)
      return
    }
    const e={...current} as Record<string,unknown>
    for(const key of Object.keys(old)){
      if(!same(e[key]??null,next[key]))continue
      if(old[key]===null)delete e[key];else e[key]=old[key]
    }
    a.push(e as Entry)
  })
  return diff(doc,a,d)
}
const safeId=(id:unknown):id is string=>typeof id==='string'&&/^(meta|p1|[a-f0-9]{32})$/.test(id)
const col=(s:unknown)=>typeof s==='string'&&/^(#[0-9a-f]{6}|transparent)$/i.test(s)
const num=(n:unknown,min:number,max:number)=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max
const str=(s:unknown,limit:number)=>typeof s==='string'&&s.length<=limit
const inSet=(v:unknown,vs:readonly string[])=>typeof v==='string'&&vs.includes(v)
const knownKeys=new Set(('id kind page x y w h z group locked color fill ink opacity stroke dash shape points start end from to curve text size font bold italic align bullet link done owner tag src name parent').split(' '))
export function validEntry(e:Entry):boolean{
  if(!e || !safeId(e.id))return false
  if(e.kind==='board'){
    return e.id==='meta' && str(e.name,120) && inSet(e.grid,['grid','dots','plain','ruled','dark']) &&
      [e.end,e.left,e.duration].every(n=>n===undefined||num(n,0,9e15)) && (e.timerName===undefined||str(e.timerName,80)) &&
      Object.keys(e).every(k=>['id','kind','name','grid','end','left','duration','timerName'].includes(k))
  }
  if(e.id==='meta'||!num(e.z,-1e12,1e12))return false
  if(e.kind==='page')return str(e.name,120)&&Object.keys(e).every(k=>['id','kind','name','z'].includes(k))
  if(!kinds.includes(e.kind)||!safeId(e.page)||!num(e.x,-1e7,1e7)||!num(e.y,-1e7,1e7)||
    !num(e.w,0,1e6)||!num(e.h,0,1e6)||Object.keys(e).some(k=>!knownKeys.has(k)))return false
  if([e.parent,e.from,e.to,e.group].some(v=>v!==undefined&&!safeId(v))||
    [e.ink,e.fill,e.color].some(v=>v!==undefined&&!col(v))||
    [e.locked,e.bold,e.italic,e.done,e.bullet].some(v=>v!==undefined&&typeof v!=='boolean'))return false
  if((e.stroke!==undefined&&!num(e.stroke,0,512))||(e.size!==undefined&&!num(e.size,0,1024))||
    (e.opacity!==undefined&&!num(e.opacity,0,1))||(e.font!==undefined&&!fonts.includes(e.font))||
    (e.shape!==undefined&&!shapes.includes(e.shape))|| (e.align!==undefined&&!inSet(e.align,['left','center','right']))||
    (e.dash!==undefined&&!inSet(e.dash,['solid','dash','dot']))||(e.curve!==undefined&&!inSet(e.curve,['straight','curve','elbow']))||
    [e.start,e.end].some(v=>v!==undefined&&!inSet(v,['none','arrow','circle','bar'])))return false
  if([e.name,e.tag,e.owner].some(v=>v!==undefined&&!str(v,240))|| (e.text!==undefined&&!str(e.text,bounds.maxText)))return false
  if(e.link!==undefined&&(!str(e.link,4096)||!normalizeUrl(e.link)))return false
  if(e.kind==='image'){
    if(typeof e.src!=='string'||e.src.length>bounds.maxImage||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(e.src))return false
  }else if(e.kind==='embed'){
    if(typeof e.src!=='string'||!str(e.src,4096)||!normalizeUrl(e.src,true))return false
  }else if(e.src!==undefined)return false
  if(isInk(e)||e.kind==='line'){
    const p=e.points
    if(!Array.isArray(p)||p.length>bounds.maxPoints||p.some(x=>!num(x,-1e7,1e7)))return false
    return e.kind==='line'?[4,6].includes(p.length):p.length>=3&&p.length%3===0
  }
  return !e.points
}
export function validateDoc(doc:Doc){
  if(!doc||typeof doc!=='object'||!doc.meta||doc.meta.kind!=='board'||Object.keys(doc).length>bounds.maxItems||!pagesOf(doc).length)return false
  return Object.entries(doc).every(([id,e])=>e && id===e.id && validEntry(e) && (!isItem(e)||doc[e.page]?.kind==='page'))
}
// A mutation is atomic. Invalid keys and changes to an object's type are refused.
export function apply(doc:Doc,changes:Changes,strict=false):Doc{
  if(!Array.isArray(changes)||changes.length>bounds.maxItems)throw Error('Слишком много объектов')
  const result={...doc}
  let structural=false
  const seen=new Set<string>()
  for(const [id,delta] of changes){
    if(!safeId(id)||seen.has(id))throw Error('Некорректный объект')
    seen.add(id)
    const old=doc[id]
    if(delta===null){
      if(id==='meta')throw Error('Удаление заголовка невозможно')
      if(old?.kind==='page')structural=true
      delete result[id];continue
    }
    if(!delta||typeof delta!=='object'||Array.isArray(delta))throw Error('Неверные данные')
    if(!old && !delta.kind)continue
    if(old && delta.kind)continue // already committed before a reconnect
    const next={...old,...delta} as Record<string,unknown>
    for(const [key,value] of Object.entries(delta))if(value===null)delete next[key]
    if(strict&&(next.id!==id||!validEntry(next as Entry)))throw Error('Проверьте параметры объекта')
    if(next.kind==='page'||(old && next.page!==data(old).page))structural=true
    result[id]=next as Entry
  }
  if(strict){
    if(Object.keys(result).length>bounds.maxItems)throw Error('На доске слишком много объектов')
    if(structural&&!pagesOf(result).length)throw Error('Нужна хотя бы одна страница')
    const check=structural?Object.values(result):Array.from(seen,id=>result[id])
    for(const e of check)if(isItem(e)&&result[e.page]?.kind!=='page')throw Error('Сначала обновите страницу доски')
  }
  return result
}
