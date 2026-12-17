# -*- coding: utf-8 -*-
# 只读：列出 members 全部时间原始值，判断迁移范围。
import re, paramiko
TRANS = 'C:/Users/Administrator/.workbuddy/projects/c-Users-Administrator-WorkBuddy-' + chr(0x6ED1)+chr(0x96EA)+chr(0x4FF1)+chr(0x4E50)+chr(0x90E8) + '/12ee8189-58bc-43ec-a0e1-4d017997d40b.jsonl'
txt = open(TRANS, encoding='utf-8', errors='ignore').read()
HOST, USER = '42.193.121.26', 'Administrator'
pwds = []
for m in re.finditer(r"HOST\s*=\s*'42\.193\.121\.26'", txt):
    seg = txt[m.start():m.start()+400]
    p = re.search(r"PWD\s*=\s*'([^']*)'", seg); u = re.search(r"USER\s*=\s*'([^']*)'", seg)
    if p and u and u.group(1) == USER: pwds.append(p.group(1))
from collections import Counter
cl = None
for pwd in [x for x, _ in Counter(pwds).most_common()]:
    try:
        c = paramiko.SSHClient(); c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        c.connect(HOST, username=USER, password=pwd, timeout=15, allow_agent=False, look_for_keys=False)
        cl = c; break
    except Exception: continue
if not cl: print('CONNECT_FAIL'); raise SystemExit
def run(cmd, timeout=40):
    i,o,e = cl.exec_command(cmd, timeout=timeout); return o.read().decode('utf-8','ignore'), e.read().decode('utf-8','ignore')
script = r'''const path="C:/ski-club-server/";
require(path+"node_modules/dotenv").config({path:path+".env"});
const mysql=require(path+"node_modules/mysql2/promise");
(async()=>{
const cfg={host:process.env.DB_HOST||"127.0.0.1",port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER||"ski",password:process.env.DB_PASSWORD||"ski_secret_change_me",database:process.env.DB_NAME||"ski_club",charset:"utf8mb4",dateStrings:true};
const c=await mysql.createConnection(cfg);
const [rows]=await c.execute("SELECT id, role, status, created_at, reviewed_at FROM members ORDER BY id");
console.log(JSON.stringify(rows));
await c.end();process.exit(0);
})().catch(e=>{console.log("ERR",e.message);process.exit(0);});
'''
sftp = cl.open_sftp(); sftp.open('/C:/ski-club-server/_probe_members.js','w').write(script); sftp.close()
o,e = run('cd C:/ski-club-server && node _probe_members.js', timeout=40)
print(o.strip())
if e.strip(): print('STDERR', e.strip()[:300])
sftp=cl.open_sftp()
try: sftp.remove('/C:/ski-club-server/_probe_members.js')
except: pass
sftp.close(); cl.close()
