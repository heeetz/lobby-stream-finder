import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'..');
function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(f=>f.isDirectory()?walk(path.join(dir,f.name)):[path.join(dir,f.name)]);}
const files=walk(path.join(root,'src'));
for(const file of files.filter(f=>f.endsWith('.js')))execFileSync(process.execPath,['--check',file],{stdio:'pipe'});
const manifest=JSON.parse(fs.readFileSync(path.join(root,'src/manifest.json'),'utf8'));
for(const file of [...manifest.background.scripts,...manifest.content_scripts.flatMap(s=>s.js),manifest.action.default_popup,...Object.values(manifest.icons)]){
  if(!fs.existsSync(path.join(root,'src',file)))throw Error('Missing manifest file: '+file);
}
if(JSON.stringify(manifest.permissions)!==JSON.stringify(['storage','scripting','identity']))throw Error('Unexpected permissions');
for(const file of files) {
  const content=fs.readFileSync(file,'utf8');
  if(/a0000001-0000|HiddenStreamer/.test(content))throw Error('Fixture or external dependency in runtime: '+file);
  if(/\beval\s*\(|new Function|innerHTML\s*=|document\.cookie|headers\.get\(['"](?:cookie|authorization)/i.test(content))throw Error('Unsafe runtime pattern: '+file);
}
console.log(`Checked ${files.length} runtime files: syntax, manifest targets, permissions, no embedded control mapping or sensitive reads.`);
