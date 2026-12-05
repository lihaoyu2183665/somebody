// 全国雪场清单种子生成器
// 数据来源：俱乐部雪场分布图（按省份组织）。运行本脚本会把 ski_resorts 表数据
// 写入 server/data/seed.json 与 server/data/cloud-export.json。
// 以后要更新雪场清单，改下面的 RESORTS 再运行 `node scripts/seed-ski-resorts.js` 即可。
const fs = require('fs');
const path = require('path');

// [省份, [雪场名...]]，室内雪场写成 "名称|室内"
const RESORTS = [
  ['新疆', ['将军山', '可可托海', '禾木吉克普林', '青格里狼山', '丝绸之路', '天山天池']],
  ['甘肃', ['乌鞘岭', '兴隆山', '松鸣岩']],
  ['宁夏', ['雅豪', '阅海', '鸣翠湖']],
  ['陕西', ['鳌山', '照金']],
  ['内蒙古', ['美林谷', '马鬃山', '九龙湾', '岱海', '阿尔山', '金龙山', '凤凰山']],
  ['黑龙江', ['亚布力|黑龙江省哈尔滨市尚志市亚布力镇大青山滑雪旅游度假区', '帽儿山', '圣洁摇篮山']],
  ['吉林', ['北大湖', '中旅松花湖', '万峰通化', '长白山万达|吉林省白山市抚松县松江河镇万达长白山国际度假区', '长白山华美胜地', '长白山', '和平', '天定山和府', '香山', '长春莲花山']],
  ['辽宁', ['东北亚', '怪坡', '白清寨', '天桥沟']],
  ['北京', ['南山', '怀北', '军都山', '渔阳', '万科石京龙', '国家高山滑雪中心', '云居', '启迪|室内']],
  ['天津', ['蓟洲国际', '盘山', '玉龙']],
  ['河北', ['万龙', '云顶', '太舞|河北省张家口市崇礼区太舞滑雪小镇', '富龙', '翠云山银河', '多乐美地', '金山岭', '七山']],
  ['山西', ['万龙白登山', '广武']],
  ['山东', ['金象山', '驼山', '林山']],
  ['河南', ['伏牛山', '高顶']],
  ['江苏', ['徐州大景山', '太仓阿尔卑斯|室内', '无锡热雪奇迹|室内', '苏州热雪奇迹|室内']],
  ['安徽', ['霍山大别山', '岳西大别山', '金寨莲花山']],
  ['上海', ['耀雪冰雪世界|室内']],
  ['浙江', ['云上草原', '江南天池', '大明山万松岭', '桐庐生仙里', '绍兴乔波|室内']],
  ['湖北', ['神农架国际', '绿葱坡', '桃花冲', '九宫山', '五峰', '百里荒']],
  ['湖南', ['大围山', '赤马湖|室内', '三只熊|室内', '长沙冰雪世界|室内']],
  ['江西', ['铜鼓七星岭', '靖安国际', '明月山']],
  ['四川', ['西岭雪山', '太子岭', '鹧鸪山', '毕棚沟', '成都热雪奇迹|室内']],
  ['重庆', ['金佛山', '仙女山', '南天湖', '冷水天山', '重庆热雪奇迹|室内', '龙兴际华园|室内']],
  ['贵州', ['梅花山', '玉舍雪山', '乌蒙']],
  ['云南', ['轿子雪山', '大海草山', '七星雪']],
  ['广西', ['全州天湖', '梧州雪立方|室内']],
  ['广东', ['广州热雪奇迹|室内', '深圳华发冰雪热雪奇迹|室内']],
];

const CREATED_AT = '2026-12-05T18:00:00.000+08:00';
const rows = [];
let id = 1;
RESORTS.forEach(([province, list], provinceIndex) => {
  list.forEach((entry, resortIndex) => {
    const parts = entry.split('|');
    const name = parts[0].trim();
    const extra = parts[1] || '';
    const indoor = extra === '室内';
    const address = indoor || !extra ? '' : extra;
    rows.push({
      id: id++,
      name,
      region: province,
      address,
      indoor: indoor ? 1 : 0,
      images: '[]',
      // 省份顺序优先、省内顺序次之，保证小程序分组展示顺序与分布图一致。
      sort_order: (provinceIndex + 1) * 100 + resortIndex + 1,
      status: 'active',
      created_at: CREATED_AT,
      updated_at: null,
      updated_by: null,
    });
  });
});

const dataDir = path.join(__dirname, '..', 'data');
['seed.json', 'cloud-export.json'].forEach(file => {
  const file_path = path.join(dataDir, file);
  const json = JSON.parse(fs.readFileSync(file_path, 'utf8'));
  json.ski_resorts = rows;
  fs.writeFileSync(file_path, JSON.stringify(json, null, 2) + '\n');
  console.log(`${file}: 写入 ${rows.length} 个雪场`);
});
const indoorCount = rows.filter(r => r.indoor === 1).length;
console.log(`省份 ${RESORTS.length} 个，雪场 ${rows.length} 个（室内 ${indoorCount} 个）`);
