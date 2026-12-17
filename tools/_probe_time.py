# -*- coding: utf-8 -*-
# 只读探针：查询服务器 members.created_at 的原始/规整值与时区环境，不改动任何数据。
import re, paramiko

TRANS = 'C:/Users/Administrator/.workbuddy/projects/c-Users-Administrator-WorkBuddy-' + chr(0x6ED1)+chr(0x96EA)+chr(0x4FF1)+chr(0x4E50)+chr(0x90E8) + '/12ee8189-58bc-43ec-a0e1-4d017997d40b.jsonl'
txt = open(TRANS, encoding='utf-8', errors='ignore').read()
HOST, USER = '42.193.121.26', 'Administrator'
pwds = []
for m in re.finditer(r"HOST\s*=\s*'42\.193\.121\.26'", txt):
    seg = txt[m.start():m.start()+400]
    p = re.search(r"PWD\s*=\s*'([^']*)'", seg)
    u = re.search(r"USER\s*=\s*'([^']*)'", seg)
    if p and u and u.group(1) == USER:
        pwds.append(p.group(1))
from collections import Counter
cl = None
for pwd in [x for x, _ in Counter(pwds).most_common()]:
    try:
        c = paramiko.SSHClient(); c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        c.connect(HOST, username=USER, password=pwd, timeout=15, allow_agent=False, look_for_keys=False)
        cl = c; break
    except Exception:
        continue
if not cl:
    print('CONNECT_FAIL'); raise SystemExit

def run(cmd, timeout=40):
    i, o, e = cl.exec_command(cmd, timeout=timeout)
    return o.read().decode('utf-8', 'ignore'), e.read().decode('utf-8', 'ignore')

script = r'''const path="C:/ski-club-server/";
require(path+"node_modules/dotenv").config({path:path+".env"});
const mysql=require(path+"node_modules/mysql2/promise");
(async()=>{
const cfg={host:process.env.DB_HOST||"127.0.0.1",port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER||"ski",password:process.env.DB_PASSWORD||"ski_secret_change_me",database:process.env.DB_NAME||"ski_club",charset:"utf8mb4",timezone:"local",dateStrings:false};
const c=await mysql.createConnection(cfg);
try { const [tz]=await c.execute("SELECT @@system_time_zone AS stz, NOW() AS now, UTC_TIMESTAMP() AS utc"); console.log("TZ_ENV", JSON.stringify(tz[0])); } catch(e){ console.log("TZ_ENV_ERR", e.message); }
console.log("NODE_OFFSET_MIN", new Date().getTimezoneOffset());
console.log("NODE_NOW", new Date().toString());
// 原始 DATETIME 字符串（dateStrings）
const c2=await mysql.createConnection(Object.assign({},cfg,{dateStrings:true}));
const [raw]=await c2.execute("SELECT id, created_at, reviewed_at FROM members ORDER BY id DESC LIMIT 6");
console.log("RAW", JSON.stringify(raw));
await c2.end();
// 经 mysql2 默认解析成 Date，再 toISOString
const [parsed]=await c.execute("SELECT id, created_at FROM members ORDER BY id DESC LIMIT 6");
console.log("PARSED", JSON.stringify(parsed.map(r=>({id:r.id, d:r.created_at, iso:r.created_at&&r.created_at.toISOString?r.created_at.toISOString():null}))));
// 字段情况
const [cols]=await c.execute("SHOW COLUMNS FROM members");
console.log("COLS", JSON.stringify(cols.map(x=>x.Field)));
await c.end();
process.exit(0);
})().catch(e=>{console.log("ERR",e.message);process.exit(0);});
'''
import base64
b64 = base64.b64encode(script.encode()).decode()
sftp = cl.open_sftp()
remote = '/C:/ski-club-server/_probe_time.js'
sftp.open(remote, 'w').write(script)
sftp.close()
o, e = run('cd C:/ski-club-server && node _probe_time.js', timeout=40)
print(o.strip())
if e.strip():
    print('STDERR', e.strip()[:400])
sftp = cl.open_sftp()
try:
    sftp.remove(remote)
except Exception:
    pass
sftp.close()
cl.close()
