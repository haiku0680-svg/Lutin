import fs from 'node:fs'
import path from 'node:path'
import { parseEnv } from 'node:util'

const local = fs.existsSync('.env.local') ? parseEnv(fs.readFileSync('.env.local','utf8')) : {}
const checks = [
  ...Object.values(local).filter(x=>x.length>=6).map(x=>['configuration locale',x]),
  ...[process.env.USERNAME, process.env.USERPROFILE, process.env.USERPROFILE?.replaceAll('\\','/'), '@proton.me']
    .filter(x=>x && x.length>=4).map(x=>['profil privé',x]),
]
const patterns = /sk-(?:or-v1-|ant-|proj-)?[a-zA-Z0-9_-]{20,}|gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_[\w]{40,}|-----BEGIN (?:\w+ )?PRIVATE KEY-----|AKIA[A-Z0-9]{16}/
let count = 0
function scan(file) {
  const stat = fs.lstatSync(file)
  if(stat.isDirectory()) {
    for(const child of fs.readdirSync(file)) scan(path.join(file,child))
    return
  }
  if(!stat.isFile() || !stat.size || !/\.(exe|txt|js|css|html|woff2|svg|png|ico)$/i.test(file)) throw Error('Fichier inattendu '+file)
  const data = fs.readFileSync(file)
  for(const [category,value] of checks) {
    for(const x of new Set([value,value.toLowerCase(),value.toUpperCase()])) {
      if(data.includes(x) || data.includes(x,0,'utf16le')) throw Error(category+' dans '+file)
    }
  }
  if([data.toString('latin1'),data.toString('utf16le'),data.subarray(1).toString('utf16le')].some(s=>patterns.test(s))) throw Error('Clé possible dans '+file)
  count++
}
if(!process.argv[2]) throw Error('Indiquer le binaire public à vérifier')
scan('dist')
process.argv.slice(2).forEach(scan)
console.log(count+' fichiers vérifiés')
