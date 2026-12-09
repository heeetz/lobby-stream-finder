// Usage: npm run bump -- 1.2.2   (updates src/manifest.json and package.json)
import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..'),version=process.argv[2];
if(!/^\d+\.\d+\.\d+$/.test(version||''))throw Error('Укажите версию вида 1.2.3');
for(const file of ['src/manifest.json','package.json']){
  const p=path.join(root,file),data=JSON.parse(fs.readFileSync(p,'utf8'));
  data.version=version;fs.writeFileSync(p,JSON.stringify(data,null,2)+'\n');
}
console.log(`Версия ${version}. Дальше: git commit -am "v${version}" && git tag v${version} && git push --follow-tags`);
