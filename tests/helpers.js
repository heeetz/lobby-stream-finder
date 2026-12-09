export function memoryStorage() {
  const data = {};
  return {
    data,
    async get(key) {
      if (key === null) return structuredClone(data);
      if (Array.isArray(key)) return Object.fromEntries(key.filter(k=>k in data).map(k=>[k,structuredClone(data[k])]));
      return key in data ? { [key]:structuredClone(data[key]) } : {};
    },
    async set(obj) { Object.assign(data,structuredClone(obj)); },
    async remove(keys) { for(const key of Array.isArray(keys)?keys:[keys]) delete data[key]; }
  };
}
export function deferred() {
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;}); return {promise,resolve,reject};
}
export const idA='11111111-1111-4111-8111-111111111111';
export const idB='22222222-2222-4222-8222-222222222222';
export const steamA='76561198000000001';
export const matchA='1-00000000-0000-4000-8000-000000000000';
export const matchB='1-11111111-1111-4111-8111-111111111111';
export function smallMatch(id=matchA) { return {payload:{id,teams:{
  faction1:{name:'Команда A',roster:[{id:idA,nickname:'LobbyAlias',gameId:steamA,streaming:true}]},
  faction2:{name:'Команда B',roster:[{id:idB,nickname:'OtherPlayer',gameId:'76561198000000002',streaming:false}]}
}}};}
export function profile(id=idA, streaming, extra={}) {
  return {payload:{id,nickname:'CanonicalPlayer',platforms:{steam:{id64:steamA}},...extra,...(streaming?{streaming:{twitchId:streaming}}:{})}};
}
// Calls a runtime.onMessage listener that uses the sendResponse + `return true` protocol.
export function ask(listener, message, sender) {
  return new Promise(resolve => {
    let value, sent = false;
    const keep = listener(message, sender, v => { value = v; sent = true; resolve(v); });
    if (keep !== true && !sent) resolve(undefined); else if (keep !== true) resolve(value);
  });
}
