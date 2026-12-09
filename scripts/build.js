import fs from 'node:fs';
import path from 'node:path';
import {deflateRawSync} from 'node:zlib';
const root=path.resolve(import.meta.dirname,'..'),dist=path.join(root,'dist'),release=path.join(root,'release');
if(path.dirname(dist)!==root || path.basename(dist)!=='dist')throw Error('Unsafe build directory');
fs.rmSync(dist,{recursive:true,force:true});
fs.mkdirSync(dist,{recursive:true});fs.mkdirSync(release,{recursive:true});
const manifest=JSON.parse(fs.readFileSync(path.join(root,'src/manifest.json'),'utf8')),version=manifest.version;
// Chrome: service worker instead of event page, no gecko-only keys.
const chromeManifest={...manifest,background:{service_worker:'background.js',type:'module'},minimum_chrome_version:'116'};
delete chromeManifest.browser_specific_settings;
const targets={firefox:manifest,chrome:chromeManifest};
for(const [name,m] of Object.entries(targets)){
  const out=path.join(dist,name);
  fs.cpSync(path.join(root,'src'),out,{recursive:true});
  fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(m,null,2));
}
const table=Array.from({length:256},(_,i)=>{let c=i;for(let n=0;n<8;n++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc32=b=>{let c=0xffffffff;for(const byte of b)c=table[(c^byte)&255]^(c>>>8);return(c^0xffffffff)>>>0;};
function walk(dir,base=''){return fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(f=>f.isDirectory()?walk(path.join(dir,f.name),base+f.name+'/'):[{name:base+f.name,data:fs.readFileSync(path.join(dir,f.name))}]);}
function zip(files,destination){
  let offset=0;const bodies=[],directory=[];
  for(const file of files){
    const name=Buffer.from(file.name.replaceAll('\\','/'),'utf8'),raw=file.data,body=deflateRawSync(raw,{level:9}),crc=crc32(raw);
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800,6);local.writeUInt16LE(8,8);local.writeUInt16LE(0x5821,12);local.writeUInt32LE(crc,14);local.writeUInt32LE(body.length,18);local.writeUInt32LE(raw.length,22);local.writeUInt16LE(name.length,26);
    bodies.push(local,name,body);
    const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x800,8);central.writeUInt16LE(8,10);central.writeUInt16LE(0x5821,14);central.writeUInt32LE(crc,16);central.writeUInt32LE(body.length,20);central.writeUInt32LE(raw.length,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(offset,42);directory.push(central,name);offset+=local.length+name.length+body.length;
  }
  const central=Buffer.concat(directory),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);
  fs.writeFileSync(destination,Buffer.concat([...bodies,central,end]));
}
for(const file of fs.readdirSync(release))if(/\.(xpi|zip)$/.test(file))fs.rmSync(path.join(release,file));
const firefox=walk(path.join(dist,'firefox'));zip(firefox,path.join(release,`lobby-stream-finder-${version}-firefox.zip`));
zip(firefox,path.join(release,`lobby-stream-finder-${version}-firefox-unsigned.xpi`));
zip(walk(path.join(dist,'chrome')),path.join(release,`lobby-stream-finder-${version}-chrome.zip`));
const sources=['src','tests','scripts'].flatMap(name=>walk(path.join(root,name),name+'/'));
for(const name of ['package.json','README.md','TEST_REPORT.md','LICENSE'])if(fs.existsSync(path.join(root,name)))sources.push({name,data:fs.readFileSync(path.join(root,name))});
zip(sources,path.join(release,`lobby-stream-finder-${version}-source.zip`));
console.log(JSON.stringify({dist,artifacts:fs.readdirSync(release).filter(f=>/\.(xpi|zip)$/.test(f)).map(name=>({name,bytes:fs.statSync(path.join(release,name)).size}))},null,2));
