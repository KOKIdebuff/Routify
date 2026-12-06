import {
  ConstraintsLedger,
  HotelTier,
  MemoryAtom,
  OptionCompareMode,
  OptionItem,
  PrebookedAnchors,
} from '../types/routify';

export interface CatalogSpot {
  id: string;
  title: string;
  category: 'sight' | 'dining';
  district: string;
  default_start: string;
  default_end: string;
  open_hours: [string, string];
  closed_weekdays?: number[]; // 0 Sun, 1 Mon ... 6 Sat
  base_cost_per_person: number;
  dietary_tags?: string[];
  description: string;
  meal_slot?: 'lunch' | 'dinner';
}

export interface DestinationCatalog {
  city: string;
  cover_image?: string;
  tagline: string;
  packages: OptionItem[];
  sights: CatalogSpot[];
  dining: CatalogSpot[];
}

export const DEFAULT_MEMORIES: MemoryAtom[] = [
  {
    id: 'mem-hotel-tier',
    user_id: 'traveler-01',
    memory_type: 'semantic',
    scope: 'global',
    slot_key: 'hotel_tier',
    label: '住宿档次偏好',
    content: '过往出行倾向高性价比经济型酒店（约 ¥350–450/晚），注重交通便利而非豪华设施',
    value: 'economy',
    confidence: 0.86,
    status: 'active',
    updated_at: '2026-10-12',
  },
  {
    id: 'mem-pace',
    user_id: 'traveler-01',
    memory_type: 'episodic',
    scope: 'global',
    slot_key: 'pace',
    label: '行程节奏偏好',
    content: '偏好舒缓从容的节奏，每日安排 2–3 个核心景点，避免早于 08:30 出发',
    value: 'relaxed',
    confidence: 0.9,
    status: 'active',
    updated_at: '2026-11-02',
  },
  {
    id: 'mem-diet',
    user_id: 'traveler-01',
    memory_type: 'semantic',
    scope: 'global',
    slot_key: 'dietary',
    label: '饮食忌口记忆',
    content: '同行家人肠胃偏弱，倾向清淡少辣，忌重油重辣',
    value: '不吃辣',
    confidence: 0.88,
    status: 'active',
    updated_at: '2026-11-18',
  },
];

export const DESTINATION_CATALOGS: Record<string, DestinationCatalog> = {
  北京: {
    city: '北京',
    cover_image: '/src/assets/images/dest_beijing_courtyard_1796471103449.jpg',
    tagline: '红墙银杏与胡同烟火，兼顾长辈步速的历史中轴之旅',
    packages: [
      {
        id: 'bj-pkg-eco',
        title: '高铁二等座 + 东四胡同品质连锁',
        subtitle: '近地铁 5/6 号线 · 步行可达王府井',
        flight_summary: '去程 09:00–13:20 高铁直达 · 返程 16:30–20:50',
        hotel_summary: '东四地铁旁舒适型酒店（含双早 · 电梯直达）',
        hotel_tier: 'economy',
        total_price: 3600,
        match_reason: '贴合长辈少换乘、预算可控需求',
        highlights: ['高铁准点省体力', '地铁直达天安门东', '含每日营养早餐'],
      },
      {
        id: 'bj-pkg-comfort',
        title: '早班直飞 + 前门四合院精品酒店',
        subtitle: '步行 10 分钟抵广场 · 静谧庭院房',
        flight_summary: '去程 08:30–10:50 直飞首都 · 返程 17:40–20:00',
        hotel_summary: '前门东区四合院精品酒店（地暖静音 · 庭院早茶）',
        hotel_tier: 'comfort',
        total_price: 5400,
        match_reason: '黄金起降时段，住宿质感与地段俱佳',
        highlights: ['黄金时段不红眼', '步行可达前门大栅栏', '免费接机一次'],
      },
      {
        id: 'bj-pkg-luxury',
        title: '宽体直飞 + 景山观景设计酒店',
        subtitle: '推窗见故宫角楼 · 私家接送',
        flight_summary: '去程 09:20–11:30 宽体客机 · 返程 18:00–20:20',
        hotel_summary: '王府井/景山旁五星设计酒店（含行政礼遇）',
        hotel_tier: 'luxury',
        total_price: 8200,
        match_reason: '极致省心体验与皇城景观视野',
        highlights: ['专车无缝接送机', '礼宾协助预约门票', '景观露台茶歇'],
      },
    ],
    sights: [
      {
        id: 'bj-forbidden-city',
        title: '故宫博物院（午门进神武门出）',
        category: 'sight',
        district: '东城中轴',
        default_start: '09:00',
        default_end: '12:00',
        open_hours: ['08:30', '16:30'],
        closed_weekdays: [1], // 周一闭馆
        base_cost_per_person: 60,
        description: '沿中轴三大殿与珍宝馆慢逛，神武门出可顺路登景山俯瞰紫禁城全景。',
      },
      {
        id: 'bj-jingshan',
        title: '景山公园万春亭',
        category: 'sight',
        district: '东城中轴',
        default_start: '14:30',
        default_end: '16:30',
        open_hours: ['06:30', '20:00'],
        base_cost_per_person: 10,
        description: '缓坡石阶登顶万春亭，黄金光线时段俯瞰整座紫禁城琉璃瓦顶。',
      },
      {
        id: 'bj-tiantan',
        title: '天坛公园（祈年殿联票）',
        category: 'sight',
        district: '东城南线',
        default_start: '09:00',
        default_end: '11:45',
        open_hours: ['08:00', '17:30'],
        base_cost_per_person: 34,
        description: '古柏参天步道平坦，极其适合长辈上午慢行游览祈年殿与回音壁。',
      },
      {
        id: 'bj-national-museum',
        title: '中国国家博物馆',
        category: 'sight',
        district: '东城中轴',
        default_start: '14:00',
        default_end: '16:45',
        open_hours: ['09:00', '17:00'],
        closed_weekdays: [1], // 周一闭馆
        base_cost_per_person: 0,
        description: '重点参观古代中国基本陈列，馆内恒温空调与休息座椅充足。',
      },
      {
        id: 'bj-summer-palace',
        title: '颐和园（东宫门进北宫门出）',
        category: 'sight',
        district: '海淀西郊',
        default_start: '09:00',
        default_end: '12:30',
        open_hours: ['06:30', '18:00'],
        base_cost_per_person: 60,
        description: '沿着长廊漫步昆明湖畔，可乘游船渡湖减少长距离步行。',
      },
      {
        id: 'bj-shichahai',
        title: '什刹海与五道营胡同漫步',
        category: 'sight',
        district: '西城北线',
        default_start: '15:00',
        default_end: '17:30',
        open_hours: ['00:00', '23:59'],
        base_cost_per_person: 0,
        description: '银杏落叶季最惬意的京味胡同散步路线，沿途有独立咖啡与文创茶室。',
      },
      {
        id: 'bj-mutianyu',
        title: '慕田峪长城（含往返缆车）',
        category: 'sight',
        district: '怀柔北郊',
        default_start: '08:30',
        default_end: '13:30',
        open_hours: ['07:30', '17:30'],
        base_cost_per_person: 180,
        description: '人少树密且缆车直达 14 号敌楼，坡度平缓，老少皆宜。',
      },
      {
        id: 'bj-lama-temple',
        title: '雍和宫与国子监',
        category: 'sight',
        district: '东城北线',
        default_start: '09:30',
        default_end: '11:45',
        open_hours: ['09:00', '16:30'],
        base_cost_per_person: 55,
        description: '红墙碧瓦银杏大道相映成趣，出雍和宫步行 5 分钟即达孔庙国子监。',
      },
      {
        id: 'bj-qianmen-walk',
        title: '前门大栅栏与琉璃厂古街漫步',
        category: 'sight',
        district: '东城南线',
        default_start: '14:30',
        default_end: '17:00',
        open_hours: ['00:00', '23:59'],
        base_cost_per_person: 0,
        description: '免门票逛百年老字号街区与古玩书画巷，步行衔接天安门南口极近。',
      },
      {
        id: 'bj-beihai',
        title: '北海公园或景山外围漫步',
        category: 'sight',
        district: '西城北线',
        default_start: '09:00',
        default_end: '11:30',
        open_hours: ['06:30', '20:00'],
        base_cost_per_person: 10,
        description: '十元门票即可漫步白塔湖畔与九龙壁，树荫平坦惬意。',
      },
    ],
    dining: [
      {
        id: 'bj-din-siji',
        title: '四季民福烤鸭（故宫东华门店）',
        category: 'dining',
        district: '东城中轴',
        default_start: '12:15',
        default_end: '13:45',
        open_hours: ['10:30', '21:30'],
        base_cost_per_person: 155,
        dietary_tags: ['non-spicy', 'seafood-free', 'elder-friendly'],
        meal_slot: 'lunch',
        description: '经典酥香不腻北京烤鸭，搭配贝勒烤肉与爽口巧拌豆苗，清淡适口。',
      },
      {
        id: 'bj-din-zhajiang',
        title: '海碗居老北京炸酱面',
        category: 'dining',
        district: '东城南线',
        default_start: '12:00',
        default_end: '13:15',
        open_hours: ['11:00', '21:00'],
        base_cost_per_person: 75,
        dietary_tags: ['non-spicy', 'seafood-free', 'vegetarian-friendly'],
        meal_slot: 'lunch',
        description: '地道手擀面配八样菜码，可选择素炸酱，热乎暖胃且性价比高。',
      },
      {
        id: 'bj-din-donglaishun',
        title: '南门涮肉（后海清真铜锅）',
        category: 'dining',
        district: '西城北线',
        default_start: '18:00',
        default_end: '19:45',
        open_hours: ['11:00', '22:00'],
        base_cost_per_person: 145,
        dietary_tags: ['non-spicy', 'halal-friendly', 'seafood-free'],
        meal_slot: 'dinner',
        description: '清汤炭火铜锅配手切鲜羊肉与麻酱小料，零辣度且符合清真饮食习惯。',
      },
      {
        id: 'bj-din-gongting',
        title: '御仙都皇家菜或淮扬府素雅宴',
        category: 'dining',
        district: '东城北线',
        default_start: '18:00',
        default_end: '19:45',
        open_hours: ['11:00', '21:30'],
        base_cost_per_person: 165,
        dietary_tags: ['non-spicy', 'vegetarian-friendly', 'elder-friendly'],
        meal_slot: 'dinner',
        description: '清鲜温润的淮扬与京味融合菜，可提前告知做纯素/无辣处理。',
      },
      {
        id: 'bj-din-spicy',
        title: '胡大簋街麻辣小龙虾江湖菜',
        category: 'dining',
        district: '东城北线',
        default_start: '18:30',
        default_end: '20:15',
        open_hours: ['11:00', '23:30'],
        base_cost_per_person: 160,
        dietary_tags: ['spicy', 'seafood'],
        meal_slot: 'dinner',
        description: '重油重辣人气夜宵名店，招牌麻辣小龙虾与水煮鱼。',
      },
      {
        id: 'bj-din-summer',
        title: '听鹂馆或湖畔轻食茶膳',
        category: 'dining',
        district: '海淀西郊',
        default_start: '12:45',
        default_end: '14:00',
        open_hours: ['11:00', '20:30'],
        base_cost_per_person: 130,
        dietary_tags: ['non-spicy', 'vegetarian-friendly', 'seafood-free'],
        meal_slot: 'lunch',
        description: '颐和园内园林茶膳，清淡爽口且省去出园找餐厅的往返时间。',
      },
      {
        id: 'bj-din-huguosi',
        title: '护国寺小吃（胡同老店）',
        category: 'dining',
        district: '西城北线',
        default_start: '12:00',
        default_end: '13:00',
        open_hours: ['07:00', '20:30'],
        base_cost_per_person: 28,
        dietary_tags: ['non-spicy', 'vegetarian-friendly', 'seafood-free', 'halal-friendly', 'elder-friendly'],
        meal_slot: 'lunch',
        description: '老字号清真京味小吃，豌豆黄、糖油饼配热豆汁或豆腐脑，实惠管饱。',
      },
      {
        id: 'bj-din-mending',
        title: '老北京门钉肉饼与小米粥（平价老店）',
        category: 'dining',
        district: '东城南线',
        default_start: '18:00',
        default_end: '19:15',
        open_hours: ['10:30', '21:00'],
        base_cost_per_person: 32,
        dietary_tags: ['non-spicy', 'seafood-free', 'elder-friendly'],
        meal_slot: 'dinner',
        description: '胡同口碑平价家常馆，门钉肉饼配小菜与小米粥，人均三十出头吃得舒坦。',
      },
      {
        id: 'bj-din-gongdelin',
        title: '前门素面与家常热炒小馆',
        category: 'dining',
        district: '东城南线',
        default_start: '18:00',
        default_end: '19:15',
        open_hours: ['10:30', '21:00'],
        base_cost_per_person: 35,
        dietary_tags: ['non-spicy', 'vegetarian-friendly', 'seafood-free', 'halal-friendly'],
        meal_slot: 'dinner',
        description: '清爽菌菇素面与家常时蔬盖饭，干净热乎且严格符合素食及清淡要求。',
      },
    ],
  },

  京都: {
    city: '京都',
    cover_image: '/src/assets/images/dest_kyoto_maple_1796471103101.jpg',
    tagline: '枫叶古刹与町屋茶烟，精确避开周三休馆日的深秋慢行',
    packages: [
      {
        id: 'ky-pkg-eco',
        title: '经济直飞大阪 + 京都站南口商务酒店',
        subtitle: 'Haruka 直达 75 分钟 · JR 换乘零压力',
        flight_summary: '去程 09:15–12:40 飞抵关西 · 返程 16:50–19:10',
        hotel_summary: '京都站八条口精致商务酒店（近机场巴士与新干线）',
        hotel_tier: 'economy',
        total_price: 5800,
        match_reason: '往返机场最省时，辐射岚山、伏见与市区极便',
        highlights: ['Haruka 特急直达', '行李寄存无忧', '楼下即便利店'],
      },
      {
        id: 'ky-pkg-comfort',
        title: '午间直飞 + 四条河原町町屋风酒店',
        subtitle: '步行可达鸭川与先斗町 · 含大浴场',
        flight_summary: '去程 10:10–13:30 飞抵关西 · 返程 17:30–19:50',
        hotel_summary: '四条河原町和风精品酒店（碳酸泉大浴场 · 双床房）',
        hotel_tier: 'comfort',
        total_price: 7600,
        match_reason: '夜游鸭川与祇园步行即达，泡汤解乏',
        highlights: ['鸭川夜散步零通勤', '大浴场缓解步行疲劳', '含和洋自助早餐'],
      },
      {
        id: 'ky-pkg-luxury',
        title: '精选航司直飞 + 岚山温泉旅馆连住',
        subtitle: '一泊二食 · 私汤庭院枫景',
        flight_summary: '去程 09:00–12:20 正班直飞 · 返程 18:10–20:30',
        hotel_summary: '京都岚山/东山静谧温泉庭院旅馆（含早晚怀石）',
        hotel_tier: 'luxury',
        total_price: 11800,
        match_reason: '沉浸式感受京都庭院美学与私汤静养',
        highlights: ['私人庭院温泉', '主厨定制时令怀石', '专属礼宾车接送'],
      },
    ],
    sights: [
      {
        id: 'ky-kiyomizu',
        title: '清水寺与二年坂·三年坂',
        category: 'sight',
        district: '东山区',
        default_start: '08:45',
        default_end: '11:30',
        open_hours: ['06:00', '18:00'],
        base_cost_per_person: 30,
        description: '清晨错峰登上清水舞台眺望红叶山谷，顺石板坡道漫步至高台寺。',
      },
      {
        id: 'ky-fushimi',
        title: '伏见稻荷大社千本鸟居',
        category: 'sight',
        district: '伏见区',
        default_start: '14:15',
        default_end: '16:30',
        open_hours: ['00:00', '23:59'],
        base_cost_per_person: 0,
        description: '避开正午人流，沿朱红鸟居漫步至四辻观景台俯瞰京都南翼。',
      },
      {
        id: 'ky-museum',
        title: '京都市立美术馆与南禅寺水路阁',
        category: 'sight',
        district: '左京东山',
        default_start: '09:30',
        default_end: '12:00',
        open_hours: ['09:00', '17:00'],
        closed_weekdays: [3], // 设定周三闭馆以验证避开周三闭馆约束
        base_cost_per_person: 85,
        description: '红砖拱廊与玻璃建筑空间极美，注意周三例行休馆需避开。',
      },
      {
        id: 'ky-arashiyama',
        title: '岚山竹林小径与天龙寺曹源池',
        category: 'sight',
        district: '岚山区',
        default_start: '09:00',
        default_end: '12:00',
        open_hours: ['08:30', '17:00'],
        base_cost_per_person: 40,
        description: '借景岚山群峰的枯山水庭院，上午光线穿过竹林最富禅意。',
      },
      {
        id: 'ky-sagano-train',
        title: '嵯峨野岚山观光小火车',
        category: 'sight',
        district: '岚山区',
        default_start: '14:00',
        default_end: '15:45',
        open_hours: ['09:00', '16:30'],
        closed_weekdays: [3], // 嵯峨野小火车淡季常周三停运
        base_cost_per_person: 45,
        description: '沿保津川峡谷穿行红叶隧道，注意每周三通常停运检修。',
      },
      {
        id: 'ky-kinkakuji',
        title: '金阁寺与龙安寺枯山水',
        category: 'sight',
        district: '北区',
        default_start: '09:30',
        default_end: '12:00',
        open_hours: ['09:00', '17:00'],
        base_cost_per_person: 55,
        description: '上午阳光斜照镜湖池倒映金阁，随后步行至龙安寺静坐石庭。',
      },
      {
        id: 'ky-gion',
        title: '祇园花见小路与鸭川散步',
        category: 'sight',
        district: '东山区',
        default_start: '16:00',
        default_end: '18:00',
        open_hours: ['00:00', '23:59'],
        base_cost_per_person: 0,
        description: '黄昏时分町屋灯笼初上，沿白川巽桥感受最温润的古都暮色。',
      },
      {
        id: 'ky-philosopher',
        title: '哲学之道与平安神宫外苑',
        category: 'sight',
        district: '左京东山',
        default_start: '09:00',
        default_end: '11:30',
        open_hours: ['00:00', '23:59'],
        base_cost_per_person: 0,
        description: '沿着疏水渠红叶步道慢行，免费欣赏古都庭院水景与鸟居大道。',
      },
      {
        id: 'ky-imperial-park',
        title: '京都御苑与锦市场漫步',
        category: 'sight',
        district: '中京区',
        default_start: '14:15',
        default_end: '16:45',
        open_hours: ['00:00', '23:59'],
        base_cost_per_person: 0,
        description: '免门票走进古树参天的御苑草坪，顺路逛当地人日常采买的市井长廊。',
      },
    ],
    dining: [
      {
        id: 'ky-din-tofu',
        title: '南禅寺顺正汤豆腐料理',
        category: 'dining',
        district: '左京东山',
        default_start: '12:15',
        default_end: '13:30',
        open_hours: ['11:00', '20:30'],
        base_cost_per_person: 190,
        dietary_tags: ['non-spicy', 'vegetarian-friendly', 'seafood-free'],
        meal_slot: 'lunch',
        description: '百年园林内的温热京豆腐怀石套餐，清雅无辣，素食友好。',
      },
      {
        id: 'ky-din-soba',
        title: '岚山芳村手打荞麦面',
        category: 'dining',
        district: '岚山区',
        default_start: '12:15',
        default_end: '13:30',
        open_hours: ['11:00', '17:00'],
        base_cost_per_person: 110,
        dietary_tags: ['non-spicy', 'vegetarian-friendly', 'seafood-free'],
        meal_slot: 'lunch',
        description: '临渡月桥窗景席位，现磨现切十割荞麦面配时蔬天妇罗。',
      },
      {
        id: 'ky-din-kaiseki',
        title: '鸭川畔时令小怀石料理',
        category: 'dining',
        district: '东山区',
        default_start: '18:15',
        default_end: '20:00',
        open_hours: ['17:00', '22:00'],
        base_cost_per_person: 260,
        dietary_tags: ['non-spicy', 'seafood'],
        meal_slot: 'dinner',
        description: '选取秋冬季时令松茸、银杏与鲷鱼炊饭，精致温润。',
      },
      {
        id: 'ky-din-ramen',
        title: '京都站拉面小路·清汤柚子盐拉面',
        category: 'dining',
        district: '京都站',
        default_start: '18:00',
        default_end: '19:15',
        open_hours: ['11:00', '22:00'],
        base_cost_per_person: 80,
        dietary_tags: ['non-spicy', 'seafood-free'],
        meal_slot: 'dinner',
        description: '清爽柚子鸡白汤底，不辣不腻，经济实惠。',
      },
      {
        id: 'ky-din-udon',
        title: '丸龟制面鲜蔬乌冬定食（京都站店）',
        category: 'dining',
        district: '京都站',
        default_start: '12:00',
        default_end: '13:00',
        open_hours: ['10:30', '21:30'],
        base_cost_per_person: 40,
        dietary_tags: ['non-spicy', 'vegetarian-friendly', 'seafood-free', 'elder-friendly'],
        meal_slot: 'lunch',
        description: '平价国民乌冬面配时蔬天妇罗与温汤底，出餐快且穷游极友好。',
      },
      {
        id: 'ky-din-teishoku',
        title: '四条平价定食食堂（玉子烧与热汤饭）',
        category: 'dining',
        district: '中京区',
        default_start: '18:00',
        default_end: '19:15',
        open_hours: ['11:00', '22:00'],
        base_cost_per_person: 45,
        dietary_tags: ['non-spicy', 'seafood-free', 'elder-friendly'],
        meal_slot: 'dinner',
        description: '本地上班族常去的平价家庭食堂，热腾腾的关东煮、玉子烧与味增汤饭。',
      },
    ],
  },

  成都: {
    city: '成都',
    cover_image: '/src/assets/images/dest_chengdu_bamboo_1796471104574.jpg',
    tagline: '竹影盖碗茶与古蜀文脉，严守预算与饮食边界的巴适慢旅',
    packages: [
      {
        id: 'cd-pkg-eco',
        title: '动车/经济直飞 + 春熙路地铁轻居',
        subtitle: '2/3 号线双地铁交汇 · 高性价比',
        flight_summary: '去程 09:30–12:10 抵达 · 返程 17:10–19:45',
        hotel_summary: '春熙路太古里旁轻居酒店（安静内庭房 · 含双早）',
        hotel_tier: 'economy',
        total_price: 2100,
        match_reason: '预算友好且通勤全市各景点最短',
        highlights: ['双地铁口直达景区', '步行可达太古里', '性价比极高'],
      },
      {
        id: 'cd-pkg-comfort',
        title: '直飞双流 + 宽窄巷子禅意庭院民宿',
        subtitle: '近地铁 4 号线 · 含院落早茶',
        flight_summary: '去程 08:50–11:30 直飞双流 · 返程 18:00–20:30',
        hotel_summary: '宽窄巷子旁川西院落精品酒店（双流近市区）',
        hotel_tier: 'comfort',
        total_price: 3400,
        match_reason: '双流机场进城仅 25 分钟，闹中取静',
        highlights: ['双流机场极速进城', '老成都庭院晨光', '含盖碗茶体验'],
      },
      {
        id: 'cd-pkg-luxury',
        title: '正班直飞 + 博舍风尚居舍连住',
        subtitle: '大慈寺旁隐逸奢华 · 含接送机',
        flight_summary: '去程 09:40–12:20 直飞 · 返程 18:20–20:50',
        hotel_summary: '太古里历史建筑庭院奢华酒店（含双早与水疗抵扣）',
        hotel_tier: 'luxury',
        total_price: 6400,
        match_reason: '清末老宅与现代极简庭院完美融合',
        highlights: ['清代中式院落入口', '专车接送机', '静谧大隐于市'],
      },
    ],
    sights: [
      {
        id: 'cd-panda',
        title: '成都大熊猫繁育研究基地（早场）',
        category: 'sight',
        district: '成华北郊',
        default_start: '08:15',
        default_end: '11:30',
        open_hours: ['07:30', '17:00'],
        base_cost_per_person: 55,
        description: '上午熊猫最活跃进食时段，南门进西门出游览月亮产房与无限山丘。',
      },
      {
        id: 'cd-sanxingdui',
        title: '三星堆博物馆（新馆）',
        category: 'sight',
        district: '广汉北线',
        default_start: '09:30',
        default_end: '12:45',
        open_hours: ['08:30', '18:00'],
        closed_weekdays: [1], // 除节假日外常规博物场馆注意周一巡检
        base_cost_per_person: 72,
        description: '沉浸式观赏青铜神树与黄金面具，高铁 18 分钟直达广汉北。',
      },
      {
        id: 'cd-peoples-park',
        title: '人民公园鹤鸣茶社喝盖碗茶',
        category: 'sight',
        district: '青羊中心',
        default_start: '14:30',
        default_end: '17:00',
        open_hours: ['06:30', '22:00'],
        base_cost_per_person: 28,
        description: '湖畔竹椅泡一杯碧潭飘雪，感受成都最真实的松弛午后。',
      },
      {
        id: 'cd-dufu',
        title: '杜甫草堂与浣花溪公园',
        category: 'sight',
        district: '青羊西线',
        default_start: '09:30',
        default_end: '12:00',
        open_hours: ['08:30', '18:00'],
        base_cost_per_person: 50,
        description: '红墙夹道翠竹摇曳，穿过茅屋故居走进浣花溪湿地的清幽画境。',
      },
      {
        id: 'cd-kuanzhai',
        title: '宽窄巷子与奎星楼街慢逛',
        category: 'sight',
        district: '青羊中心',
        default_start: '15:00',
        default_end: '17:30',
        open_hours: ['00:00', '23:59'],
        base_cost_per_person: 0,
        description: '避开主巷喧嚣拐进井巷子砖墙与支矶石街，寻访独立书店与手工银器。',
      },
      {
        id: 'cd-dongjiao',
        title: '东郊记忆文创园或锦里古街',
        category: 'sight',
        district: '成华东线',
        default_start: '14:30',
        default_end: '17:00',
        open_hours: ['00:00', '23:59'],
        base_cost_per_person: 0,
        description: '免门票打卡红砖工业风文艺街区，咖啡集市与唱片店好逛又出片。',
      },
      {
        id: 'cd-huanhua',
        title: '浣花溪湿地公园与望江楼外园',
        category: 'sight',
        district: '青羊西线',
        default_start: '09:00',
        default_end: '11:30',
        open_hours: ['06:30', '21:30'],
        base_cost_per_person: 0,
        description: '免门票穿行翠竹幽径与白鹭湿地，本地人晨练喝茶的宝藏公园。',
      },
    ],
    dining: [
      {
        id: 'cd-din-hotpot-spicy',
        title: '电台巷或吼堂老火锅（全红锅）',
        category: 'dining',
        district: '青羊中心',
        default_start: '18:00',
        default_end: '19:45',
        open_hours: ['11:00', '23:00'],
        base_cost_per_person: 130,
        dietary_tags: ['spicy'],
        meal_slot: 'dinner',
        description: '经典成都牛油红锅，香辣浓郁，配鲜鸭肠与手工苕粉。',
      },
      {
        id: 'cd-din-tihua',
        title: '老妈蹄花与清炖雪豆汤（零辣）',
        category: 'dining',
        district: '青羊中心',
        default_start: '12:15',
        default_end: '13:30',
        open_hours: ['10:30', '23:00'],
        base_cost_per_person: 65,
        dietary_tags: ['non-spicy', 'seafood-free', 'elder-friendly'],
        meal_slot: 'lunch',
        description: '乳白浓醇的慢炖雪豆蹄花汤配清炒时蔬，全席零辣度且实惠。',
      },
      {
        id: 'cd-din-wenshu',
        title: '文殊院香园素斋自助/茶膳',
        category: 'dining',
        district: '青羊北线',
        default_start: '12:15',
        default_end: '13:30',
        open_hours: ['11:00', '19:30'],
        base_cost_per_person: 50,
        dietary_tags: ['non-spicy', 'vegetarian-friendly', 'seafood-free'],
        meal_slot: 'lunch',
        description: '古刹竹院旁清雅素食，热菜汤羹丰富，素食与不吃辣旅客首选。',
      },
      {
        id: 'cd-din-huangcheng',
        title: '皇城坝清真牛肉汤锅（清汤）',
        category: 'dining',
        district: '武侯南线',
        default_start: '18:00',
        default_end: '19:30',
        open_hours: ['11:00', '21:30'],
        base_cost_per_person: 85,
        dietary_tags: ['non-spicy', 'halal-friendly', 'seafood-free'],
        meal_slot: 'dinner',
        description: '百年老字号清真清汤牛肉与粉蒸牛肉，醇厚暖身。',
      },
      {
        id: 'cd-din-liangfen',
        title: '洞子口张老二凉粉与甜水面（免辣版）',
        category: 'dining',
        district: '青羊北线',
        default_start: '12:00',
        default_end: '13:00',
        open_hours: ['09:00', '20:30'],
        base_cost_per_person: 25,
        dietary_tags: ['non-spicy', 'vegetarian-friendly', 'seafood-free', 'halal-friendly'],
        meal_slot: 'lunch',
        description: '文殊院旁国民老店，可点免辣白味甜水面与红糖冰粉凉糕，二十几元吃到饱。',
      },
      {
        id: 'cd-din-tangyuan',
        title: '赖汤圆与鸡丝凉面老字号（清淡）',
        category: 'dining',
        district: '青羊中心',
        default_start: '18:00',
        default_end: '19:15',
        open_hours: ['10:00', '21:30'],
        base_cost_per_person: 30,
        dietary_tags: ['non-spicy', 'seafood-free', 'elder-friendly'],
        meal_slot: 'dinner',
        description: '非辣酱汁鸡丝凉面搭配手工黑芝麻汤圆与清炖鸡汤，地道实惠。',
      },
    ],
  },
};

export function getCatalogForDestination(cityRaw?: string): DestinationCatalog {
  const city = (cityRaw || '北京').trim();
  for (const key of Object.keys(DESTINATION_CATALOGS)) {
    if (city.includes(key) || key.includes(city)) {
      return DESTINATION_CATALOGS[key];
    }
  }

  // Dynamic deterministic catalog for any custom destination (e.g. 西安, 上海, 杭州, 东京)
  const makeTier = (tier: HotelTier, price: number, title: string, sub: string): OptionItem => ({
    id: `custom-${city}-${tier}`,
    title,
    subtitle: sub,
    flight_summary: `去程 09:00 抵达${city} · 返程 17:30 返程`,
    hotel_summary: `${city}核心地铁沿线${tier === 'economy' ? '品质连锁' : tier === 'comfort' ? '设计精品酒店' : '五星景观酒店'}`,
    hotel_tier: tier,
    total_price: price,
    match_reason: tier === 'economy' ? '预算友好、换乘高效' : tier === 'comfort' ? '地段与舒适度均衡' : '全程高标准接送与住宿体验',
    highlights: ['核心区位直达景点', '退改规则灵活', '含每日双早'],
  });

  return {
    city,
    tagline: `${city}人文风物与市井美食，兼顾节奏与预算的多日精排`,
    packages: [
      makeTier('economy', 2800, `高铁/经济直飞 + ${city}中心区品质酒店`, '近地铁主干线 · 出行高效'),
      makeTier('comfort', 4600, `黄金时段直飞 + ${city}老城风貌精品酒店`, '含双早 · 步行可达核心街区'),
      makeTier('luxury', 7800, `精选直飞 + ${city}地标景观奢华酒店`, '专车接送机 · 礼宾服务'),
    ],
    sights: [
      {
        id: `${city}-museum`,
        title: `${city}历史博物馆`,
        category: 'sight',
        district: '中心城区',
        default_start: '09:00',
        default_end: '12:00',
        open_hours: ['09:00', '17:00'],
        closed_weekdays: [1],
        base_cost_per_person: 40,
        description: `系统了解${city}建城脉络与馆藏珍品，注意周一例行闭馆。`,
      },
      {
        id: `${city}-old-street`,
        title: `${city}老城历史街区漫步`,
        category: 'sight',
        district: '老城南区',
        default_start: '14:30',
        default_end: '17:00',
        open_hours: ['00:00', '23:59'],
        base_cost_per_person: 0,
        description: `穿梭古巷石板路与传统手工艺坊，适合慢行拍照。`,
      },
      {
        id: `${city}-park`,
        title: `${city}城市山水园林公园`,
        category: 'sight',
        district: '西湖/山水区',
        default_start: '09:00',
        default_end: '12:00',
        open_hours: ['06:30', '19:00'],
        base_cost_per_person: 35,
        description: `清晨水岸树荫漫步，感受${city}最惬意的自然景观。`,
      },
      {
        id: `${city}-landmark`,
        title: `${city}文化地标与美术馆`,
        category: 'sight',
        district: '新区东岸',
        default_start: '14:15',
        default_end: '16:45',
        open_hours: ['09:30', '17:30'],
        closed_weekdays: [1],
        base_cost_per_person: 60,
        description: `现代建筑与本土当代艺术展陈结合，傍晚灯光尤佳。`,
      },
      {
        id: `${city}-suburb`,
        title: `${city}近郊古镇/名胜半日游`,
        category: 'sight',
        district: '近郊风景区',
        default_start: '08:45',
        default_end: '12:30',
        open_hours: ['08:00', '17:30'],
        base_cost_per_person: 85,
        description: `远离市区喧嚣，体味静谧山野与传统建筑风貌。`,
      },
      {
        id: `${city}-riverside`,
        title: `${city}滨江绿道与市民公园`,
        category: 'sight',
        district: '中心城区',
        default_start: '09:00',
        default_end: '11:30',
        open_hours: ['00:00', '23:59'],
        base_cost_per_person: 0,
        description: `免费开放的城市滨水慢行步道，感受本地人的松弛日常。`,
      },
      {
        id: `${city}-alley`,
        title: `${city}文创市集与老街书店`,
        category: 'sight',
        district: '老城南区',
        default_start: '14:30',
        default_end: '17:00',
        open_hours: ['00:00', '23:59'],
        base_cost_per_person: 0,
        description: `免门票慢逛独立书店、手艺作坊与古街建筑立面。`,
      },
    ],
    dining: [
      {
        id: `${city}-din-local`,
        title: `${city}老字号本味餐厅`,
        category: 'dining',
        district: '中心城区',
        default_start: '12:15',
        default_end: '13:30',
        open_hours: ['11:00', '21:00'],
        base_cost_per_person: 95,
        dietary_tags: ['non-spicy', 'seafood-free', 'elder-friendly'],
        meal_slot: 'lunch',
        description: `招牌清鲜本帮菜与时蔬汤品，清淡适口。`,
      },
      {
        id: `${city}-din-veg`,
        title: `${city}青溪素食茶舍`,
        category: 'dining',
        district: '老城南区',
        default_start: '18:00',
        default_end: '19:30',
        open_hours: ['11:00', '21:00'],
        base_cost_per_person: 85,
        dietary_tags: ['non-spicy', 'vegetarian-friendly', 'seafood-free', 'halal-friendly'],
        meal_slot: 'dinner',
        description: `当季鲜蔬与豆制品匠心烹制，兼顾素食与清淡偏好。`,
      },
      {
        id: `${city}-din-night`,
        title: `${city}夜市风味小馆`,
        category: 'dining',
        district: '新区东岸',
        default_start: '18:15',
        default_end: '19:45',
        open_hours: ['11:30', '22:30'],
        base_cost_per_person: 110,
        dietary_tags: ['non-spicy'],
        meal_slot: 'dinner',
        description: `汇聚地方特色小吃与砂锅暖菜，氛围轻松热闹。`,
      },
      {
        id: `${city}-din-noodle`,
        title: `${city}老街平价面馆与时蔬简餐`,
        category: 'dining',
        district: '老城南区',
        default_start: '12:00',
        default_end: '13:00',
        open_hours: ['08:00', '21:00'],
        base_cost_per_person: 30,
        dietary_tags: ['non-spicy', 'vegetarian-friendly', 'seafood-free', 'halal-friendly'],
        meal_slot: 'lunch',
        description: `街头高分平价手擀面与清淡时蔬盖饭，三十元即可吃得满足。`,
      },
      {
        id: `${city}-din-snack`,
        title: `${city}地道市井小吃铺`,
        category: 'dining',
        district: '中心城区',
        default_start: '18:00',
        default_end: '19:15',
        open_hours: ['10:00', '22:00'],
        base_cost_per_person: 35,
        dietary_tags: ['non-spicy', 'seafood-free', 'elder-friendly'],
        meal_slot: 'dinner',
        description: `热气腾腾的特色蒸点、砂锅粉面与豆浆甜品，穷游打卡不踩雷。`,
      },
    ],
  };
}

function extractTimeWindow(flightSummary: string): { arrival: string; departure: string } {
  const times = flightSummary.match(/\d{2}:\d{2}/g);
  if (times && times.length >= 4) {
    return { arrival: times[1], departure: times[2] };
  }
  return { arrival: '11:00', departure: '17:30' };
}

function computeLedgerDaysCount(dateRange?: [string, string]): number {
  if (!dateRange) return 3;
  const [s, e] = dateRange;
  const diff = Math.round(
    (new Date(e).getTime() - new Date(s).getTime()) / (1000 * 60 * 60 * 24)
  );
  return Math.max(1, diff + 1);
}

function roundTo50(n: number): number {
  return Math.max(100, Math.round(n / 50) * 50);
}

function buildBudgetPackages(
  city: string,
  daysCount: number,
  travelers: number,
  totalBudget?: number
): OptionItem[] {
  // Single-day short-haul round trip (no overnight hotel required)
  if (daysCount === 1) {
    const rawPrices = [180 * travelers, 320 * travelers, 480 * travelers];
    const cap = totalBudget ? Math.max(150, totalBudget - travelers * 80) : 1400;
    const p1 = Math.min(roundTo50(rawPrices[0]), roundTo50(cap * 0.45));
    const p2 = Math.min(roundTo50(rawPrices[1]), roundTo50(cap * 0.72));
    const p3 = Math.min(roundTo50(rawPrices[2]), roundTo50(cap * 0.95));

    return [
      {
        id: `budget-${city}-daytrip-bus`,
        title: '城际大巴/顺风车 · 当日往返',
        subtitle: '近核心商圈下客 · 零住宿支出',
        flight_summary: '去程 07:30–09:30 城际快巴 · 返程 18:30–20:30',
        hotel_summary: '',
        hotel_tier: 'economy',
        total_price: p1,
        match_reason: '极低交通开销，把预算留给全天景区与地道小吃',
        highlights: ['当日往返免住宿费', '直达老城核心区', '短途轻装说走就走'],
      },
      {
        id: `budget-${city}-daytrip-emu`,
        title: '城际动车二等座 · 当日往返',
        subtitle: '高铁站无缝换乘地铁 · 准点舒适',
        flight_summary: '去程 08:00–09:20 动车二等座 · 返程 18:40–20:00',
        hotel_summary: '',
        hotel_tier: 'economy',
        total_price: Math.max(p1 + 50, p2),
        match_reason: '高准点率不堵车，留足 9 小时整天游玩窗口',
        highlights: ['地铁直出高铁站', '单程不超 90 分钟', '高性价比短途首选'],
      },
      {
        id: `budget-${city}-daytrip-hsr`,
        title: '高铁早去晚回 · 黄金班次往返',
        subtitle: '市中心车站直达 · 当日极限多逛',
        flight_summary: '去程 07:45–08:45 高铁直达 · 返程 19:20–20:20',
        hotel_summary: '',
        hotel_tier: 'comfort',
        total_price: Math.max(p2 + 50, p3),
        match_reason: '市区主站进出最省市内通勤，玩足早晚黄金时段',
        highlights: ['主站进出省市内交通', '早到晚返游览充裕', '无需请假周末即可成行'],
      },
    ];
  }

  // Multi-day sub-1500 budget / short-haul packages
  const minSubsistence = daysCount * travelers * 80;
  const maxComfortPkg =
    typeof totalBudget === 'number' && totalBudget > 0
      ? Math.max(450, totalBudget - minSubsistence - 60)
      : 1300;

  let basePrices: [number, number, number];
  let templates: [
    { title: string; subtitle: string; flight: string; hotel: string; reason: string; highlights: string[] },
    { title: string; subtitle: string; flight: string; hotel: string; reason: string; highlights: string[] },
    { title: string; subtitle: string; flight: string; hotel: string; reason: string; highlights: string[] },
  ];

  if (city === '北京') {
    basePrices = [550, 850, 1150];
    templates = [
      {
        title: '普速硬座/城际快巴 + 鼓楼口碑青旅',
        subtitle: '近地铁 2/8 号线 · 青旅独立储物柜',
        flight: '去程 07:30–11:10 普速硬座/城际快巴 · 返程 17:50–21:20',
        hotel: '鼓楼/南锣旁青年旅社床位（近地铁 · 免费热茶与洗衣房）',
        reason: '把交通住宿压缩到极致，余下预算留给故宫与小吃',
        highlights: ['交通住宿极致控费', '步行逛胡同省地铁钱', '支持自助寄存行李'],
      },
      {
        title: '短途动车二等座 + 草桥/南站快捷酒店',
        subtitle: '近地铁 10/19 号线 · 独立卫浴双人房',
        flight: '去程 08:15–11:15 动车二等座 · 返程 18:10–21:05',
        hotel: '南站/草桥地铁旁经济连锁酒店（独立卫浴 · 安静内窗）',
        reason: '保住独立卫浴睡眠品质，全包仍稳控在千元以内',
        highlights: ['独立卫浴睡得好', '南站与地铁无缝换乘', '留足每日平价餐食费'],
      },
      {
        title: '高铁早班二等座 + 前门老街整洁民宿',
        subtitle: '近前门地铁站 · 下楼即小吃街',
        flight: '去程 08:40–10:50 高铁直达 · 返程 18:20–20:30',
        hotel: '前门/崇文门老街高分整洁民宿（步行可达天安门南口）',
        reason: '高铁准点省出半天时间，核心地段免去长途打车费',
        highlights: ['早到晚返玩足全程', '核心区位步行省通勤', '老街平价早餐丰富'],
      },
    ];
  } else if (city === '成都') {
    basePrices = [500, 750, 1050];
    templates = [
      {
        title: '城际大巴/硬座 + 武侯祠院落青旅',
        subtitle: '近锦里与地铁 3 号线 · 文艺小院',
        flight: '去程 08:00–10:40 城际快巴/动车 · 返程 17:40–20:30',
        hotel: '武侯祠/人民公园旁口碑青旅（带茶院 · 免费寄存行李）',
        reason: '低门槛拿下成都住行，省钱去茶社喝盖碗茶与吃小吃',
        highlights: ['院落青旅氛围极佳', '步行可达锦里与茶社', '超高每日餐饮余量'],
      },
      {
        title: '短途动车二等座 + 牛王庙经济连锁',
        subtitle: '地铁 2 号线直达春熙路 · 独立卫浴',
        flight: '去程 08:30–10:55 动车二等座 · 返程 18:00–20:25',
        hotel: '成都东站/牛王庙地铁口快捷酒店（独立卫浴 · 安静好眠）',
        reason: '动车直抵东站后地铁 15 分钟进城，兼顾舒适与预算',
        highlights: ['动车进站即乘地铁', '独立房间安静不吵', '千元内轻松拿下'],
      },
      {
        title: '高铁早班二等座 + 文殊院老城整洁民宿',
        subtitle: '下楼即平价老店 · 地铁口步行 4 分钟',
        flight: '去程 08:20–10:30 高铁直达 · 返程 18:15–20:20',
        hotel: '文殊院/宽窄旁高分整洁民宿（近地铁 · 周边小吃云集）',
        reason: '住在平价老字号扎堆的青羊老城，吃住行都很省心',
        highlights: ['下楼即平价小吃铺', '老城慢生活氛围', '高铁班次轻松不红眼'],
      },
    ];
  } else if (city === '京都') {
    basePrices = [850, 1100, 1350];
    templates = [
      {
        title: '红眼特惠机票 + 京都站口碑胶囊旅社',
        subtitle: '京都站步行 6 分钟 · 独立静音胶囊仓',
        flight: '去程 06:50–10:20 特惠经济航 · 返程 19:20–21:40',
        hotel: '京都站八条口胶囊旅社（独立洗浴区 · 免费寄存行李）',
        reason: '以极低住行成本体验京都，把预算留给门票与平价定食',
        highlights: ['胶囊仓干净静音', '京都站旁省市内车费', '含洗护与自助洗衣'],
      },
      {
        title: '特价早班机票 + 五条鸭川青年旅社',
        subtitle: '近乌丸线五条站 · 步行逛鸭川',
        flight: '去程 08:10–11:15 特惠经济航 · 返程 18:30–20:50',
        hotel: '五条/鸭川旁和风青年旅社（木质铺位 · 公共茶室厨房）',
        reason: '步行可达鸭川与祇园，夜间散步免去末班交通费用',
        highlights: ['步行逛祇园与鸭川', '公共厨房可热简餐', '错峰起降性价比高'],
      },
      {
        title: '特惠经济直飞 + 乌丸经济型独立单人间',
        subtitle: '独立卫浴小单间 · 地铁双线交汇',
        flight: '去程 08:40–11:30 特价直飞 · 返程 18:10–20:30',
        hotel: '四条乌丸经济型独立单人间（干湿分离 · 楼下便利店）',
        reason: '¥1,500 内少见的独立卫浴房型，干净紧凑不将就',
        highlights: ['独立卫浴私密性好', '楼下 24 小时便利店', '交通枢纽四通八达'],
      },
    ];
  } else {
    basePrices = [520, 800, 1100];
    templates = [
      {
        title: `城际快巴/普速硬座 + ${city}中心青旅`,
        subtitle: '近核心地铁口 · 高分青年旅社床位',
        flight: `去程 07:45–11:10 城际快巴/硬座 · 返程 17:50–21:15`,
        hotel: `${city}市中心口碑青年旅社（地铁口步行 5 分钟 · 免费行李寄存）`,
        reason: '最大限度压低交通住宿开支，留足每日逛吃预算',
        highlights: ['交通住宿极致控费', '步行逛老城省通勤', '支持自助入住'],
      },
      {
        title: `短途动车二等座 + ${city}地铁经济连锁`,
        subtitle: '独立卫浴双人/大床房 · 干净静音',
        flight: `去程 08:20–10:50 动车二等座 · 返程 18:10–20:35`,
        hotel: `${city}地铁沿线经济型快捷酒店（独立卫浴 · 24小时前台）`,
        reason: '动车舒适不折腾，独立房间保障整趟出行好睡眠',
        highlights: ['独立卫浴睡得好', '地铁直达热门景点', '千元内轻松覆盖住行'],
      },
      {
        title: `高铁早班二等座 + ${city}老城平价民宿`,
        subtitle: '近夜市美食街 · 高性价比整洁房型',
        flight: `去程 08:40–10:35 高铁直达 · 返程 18:25–20:20`,
        hotel: `${city}老城商圈高分整洁民宿（步行可达平价小吃街）`,
        reason: '高铁准点多玩半天，住在美食扎堆的老城区更省时间',
        highlights: ['早到晚返玩足全程', '下楼即平价小吃铺', '高铁站进出方便'],
      },
    ];
  }

  // Fit prices cleanly below 1500 and respect R14 subsistence allowance where possible
  const fittedPrices = [
    Math.min(basePrices[0], Math.max(400, roundTo50(maxComfortPkg * 0.55))),
    Math.min(basePrices[1], Math.max(550, roundTo50(maxComfortPkg * 0.8))),
    Math.min(basePrices[2], Math.max(700, roundTo50(Math.min(1400, maxComfortPkg)))),
  ];
  // Ensure strictly ascending order & capped under 1500
  const p1 = Math.min(1350, fittedPrices[0]);
  const p2 = Math.min(1400, Math.max(p1 + 150, fittedPrices[1]));
  const p3 = Math.min(1450, Math.max(p2 + 150, fittedPrices[2]));
  const prices = [p1, p2, p3];

  return templates.map((tpl, idx) => {
    const tw = extractTimeWindow(tpl.flight);
    return {
      id: `budget-${city}-pkg-${idx + 1}`,
      mode: 'bundle',
      title: tpl.title,
      subtitle: tpl.subtitle,
      flight_summary: tpl.flight,
      hotel_summary: tpl.hotel,
      hotel_tier: idx === 2 ? 'comfort' : 'economy',
      total_price: prices[idx],
      arrival_time: tw.arrival,
      departure_time: tw.departure,
      match_reason: tpl.reason,
      highlights: tpl.highlights,
    };
  });
}

export function getOptionsForMode(
  catalog: DestinationCatalog,
  mode: OptionCompareMode,
  prebooked?: PrebookedAnchors,
  ledger?: ConstraintsLedger
): OptionItem[] {
  const totalBudget = ledger?.total_budget;
  const daysCount = computeLedgerDaysCount(ledger?.date_range);
  const travelers = Math.max(1, ledger?.travelers || 2);
  const isLowBudgetMode =
    (typeof totalBudget === 'number' && totalBudget > 0 && totalBudget <= 1500) ||
    (daysCount === 1 && mode !== 'hotel_only');

  const sourcePackages = isLowBudgetMode
    ? buildBudgetPackages(catalog.city, daysCount, travelers, totalBudget)
    : catalog.packages;

  if (mode === 'bundle') {
    return sourcePackages.map((pkg) => {
      const tw = extractTimeWindow(pkg.flight_summary);
      return {
        ...pkg,
        mode: 'bundle',
        arrival_time: pkg.arrival_time || tw.arrival,
        departure_time: pkg.departure_time || tw.departure,
      };
    });
  }

  if (mode === 'hotel_only') {
    const arrivalTime = prebooked?.flight?.arrival_time || '10:30';
    const isEarlyArrival = arrivalTime <= '11:30';
    const budgetCap =
      typeof totalBudget === 'number' && totalBudget > 0
        ? Math.max(250, totalBudget - (prebooked?.flight?.cost ?? 0) - daysCount * travelers * 80)
        : 1200;

    return sourcePackages.map((pkg, idx) => {
      const rawHotelPrice = isLowBudgetMode
        ? Math.min(roundTo50(pkg.total_price * 0.55), roundTo50(budgetCap * (0.45 + idx * 0.25)))
        : Math.round((pkg.total_price * 0.45) / 50) * 50;
      const hotelPrice = isLowBudgetMode
        ? Math.min(1350, Math.max(200 + idx * 150, rawHotelPrice))
        : rawHotelPrice;
      const hotelTitle = pkg.hotel_summary.split('（')[0] || `${catalog.city}经济型住宿`;
      const arrivalNote = isEarlyArrival
        ? `配合您 ${arrivalTime} 早到落地 · 支持提前免费寄存行李`
        : `配合您 ${arrivalTime} 抵达 · 地铁直达办理入住`;

      return {
        ...pkg,
        id: `${pkg.id}-hotel-only`,
        mode: 'hotel_only',
        title: hotelTitle,
        subtitle: pkg.subtitle,
        flight_summary: '',
        hotel_summary: pkg.hotel_summary,
        total_price: hotelPrice,
        match_reason: arrivalNote,
        highlights: isEarlyArrival
          ? ['早到行李寄存', '交通枢纽直达', '退改灵活']
          : ['便捷接驳直达', '24小时前台入住', '安静隔音房型'],
      };
    });
  }

  // mode === 'flight_only'
  const hotelDistrict = prebooked?.hotel?.district?.trim() || `${catalog.city}核心商圈`;
  const budgetCap =
    typeof totalBudget === 'number' && totalBudget > 0
      ? Math.max(250, totalBudget - (prebooked?.hotel?.cost_total ?? 0) - daysCount * travelers * 80)
      : 1200;

  return sourcePackages.map((pkg, idx) => {
    const rawFlightPrice = isLowBudgetMode
      ? Math.min(roundTo50(pkg.total_price * 0.6), roundTo50(budgetCap * (0.45 + idx * 0.25)))
      : Math.round((pkg.total_price * 0.55) / 50) * 50;
    const flightPrice = isLowBudgetMode
      ? Math.min(1350, Math.max(200 + idx * 150, rawFlightPrice))
      : rawFlightPrice;
    const tw = extractTimeWindow(pkg.flight_summary);
    const flightTitle = pkg.title.split('+')[0].trim();
    const transitMin = idx === 0 ? 40 : idx === 1 ? 35 : 25;

    return {
      ...pkg,
      id: `${pkg.id}-flight-only`,
      mode: 'flight_only',
      title: flightTitle,
      subtitle: `${tw.arrival} 抵达 · ${tw.departure} 返程`,
      flight_summary: pkg.flight_summary,
      hotel_summary: '',
      total_price: flightPrice,
      arrival_time: tw.arrival,
      departure_time: tw.departure,
      match_reason: `落地后约 ${transitMin} 分钟直达「${hotelDistrict}」`,
      highlights: [
        `接驳至${hotelDistrict}约 ${transitMin} 分钟`,
        '非红眼黄金时刻',
        '保留充裕首末日游览窗',
      ],
    };
  });
}
