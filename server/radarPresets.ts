import type { RadarGroupMeta, RadarSource } from './radarTypes.ts';

export const RADAR_GROUPS: RadarGroupMeta[] = [
  {
    id: 'frontend-build',
    label: '前端与构建',
    description: 'Vite / Rolldown / Oxc、Node.js、现代前端架构与生态趋势',
  },
  {
    id: 'systems-langs',
    label: '系统与多语言',
    description: 'Rust、Go、Python、CLI 工具链与计算机底层工程',
  },
  {
    id: 'ai-frontier',
    label: 'AI 与新形态',
    description: '大模型底层原理、Agent 工程与下一代软件形态',
  },
  {
    id: 'econ-world',
    label: '经济与世界',
    description: '理性数据经济、商业史深度复盘与全球真实社会纪实',
  },
  {
    id: 'custom',
    label: '自定义',
    description: '你手动添加的频道与「稍后听」播单',
  },
];

interface PresetSeed {
  channelId: string;
  handle: string;
  name: string;
  group: RadarSource['group'];
  description: string;
}

const PRESET_SEEDS: PresetSeed[] = [
  // 1. 前端、Node 与构建工具前沿
  {
    channelId: 'UCXXpIonjN9ATkXjOJsOwvjg',
    handle: '@ViteConf',
    name: 'ViteConf',
    group: 'frontend-build',
    description: 'Vite / Rolldown / Oxc 等现代构建工具一手大会回放',
  },
  {
    channelId: 'UCyU5wkjgQYGRB0hIHMwm2Sg',
    handle: '@syntaxfm',
    name: 'Syntax',
    group: 'frontend-build',
    description: '前端与 Node.js 工程实战播客，听感极佳',
  },
  {
    channelId: 'UCLq8gNoee7oXM7MvTdjyQvA',
    handle: '@VercelHQ',
    name: 'Vercel',
    group: 'frontend-build',
    description: 'Web 架构、AI SDK 与前沿软件形态发布',
  },
  {
    channelId: 'UC6vRUjYqDuoUsYsku86Lrsw',
    handle: '@jherr',
    name: 'Jack Herrington',
    group: 'frontend-build',
    description: '前端架构、TypeScript 与全栈工程深度拆解',
  },
  {
    channelId: 'UCbRP3c757lWg9M-U7TyEkXA',
    handle: '@t3dotgg',
    name: 'Theo - t3.gg',
    group: 'frontend-build',
    description: '前端工具链、TypeScript 生态与开发者行业热点深聊',
  },
  {
    channelId: 'UCsBjURrPoezykLs9EqgamOA',
    handle: '@Fireship',
    name: 'Fireship',
    group: 'frontend-build',
    description: '高密度新技术风向标与软件生态速览',
  },

  // 2. Rust、Go、Python 与工程底层
  {
    channelId: 'UC_iD0xppBwwsrM9DegC5cQQ',
    handle: '@jonhoo',
    name: 'Jon Gjengset',
    group: 'systems-langs',
    description: '硬核 Rust 长视频实战与语言底层机制剖析',
  },
  {
    channelId: 'UCUMwY9iS8oMyWDYIe6_RmoA',
    handle: '@NoBoilerplate',
    name: 'No Boilerplate',
    group: 'systems-langs',
    description: 'Rust 哲学、高效工具链与软件工程思维',
  },
  {
    channelId: 'UCWQaM7SpSECp9FELz-cHzuQ',
    handle: '@dreamsofcode',
    name: 'Dreams of Code',
    group: 'systems-langs',
    description: 'Go / Rust / CLI 工具开发与现代工程实践',
  },
  {
    channelId: 'UCGKEMK3s-ZPbjVOIuAV8clQ',
    handle: '@CoreDumpped',
    name: 'Core Dumped',
    group: 'systems-langs',
    description: '操作系统、并发与计算机底层原理直观讲解',
  },
  {
    channelId: 'UCZgt6AzoyjslHTC9dz0UoTw',
    handle: '@ByteByteGo',
    name: 'ByteByteGo',
    group: 'systems-langs',
    description: '大型分布式系统与后端架构清晰拆解',
  },
  {
    channelId: 'UCVhQ2NnY5Rskt6UjCUkJ_DA',
    handle: '@ArjanCodes',
    name: 'ArjanCodes',
    group: 'systems-langs',
    description: 'Python 软件设计、架构重构与工程最佳实践',
  },
  {
    channelId: 'UC9-y-6csu5WGm29I7JiwpnA',
    handle: '@Computerphile',
    name: 'Computerphile',
    group: 'systems-langs',
    description: '计算机科学经典底层概念与教授一线访谈',
  },

  // 3. AI 底层与新软件形态
  {
    channelId: 'UCXUPKJO5MZQN11PqgIvyuvQ',
    handle: '@AndrejKarpathy',
    name: 'Andrej Karpathy',
    group: 'ai-frontier',
    description: '大模型底层原理与实操神级长课',
  },
  {
    channelId: 'UCYO_jab_esuFRV4b17AJtAw',
    handle: '@3blue1brown',
    name: '3Blue1Brown',
    group: 'ai-frontier',
    description: '深度学习与数学直觉可视化经典',
  },
  {
    channelId: 'UCNJ1Ymd5yFuUPtn21xtRbbw',
    handle: '@aiexplained-official',
    name: 'AI Explained',
    group: 'ai-frontier',
    description: '冷静克制的模型评测与前沿论文一手解读',
  },
  {
    channelId: 'UCvi5jNRoRVm436TVAXet1kQ',
    handle: '@LatentSpaceTV',
    name: 'Latent Space',
    group: 'ai-frontier',
    description: 'AI Engineer 与 Agent 应用层一手峰会与访谈',
  },
  {
    channelId: 'UCcefcZRL2oaA_uBNeo5UOWg',
    handle: '@ycombinator',
    name: 'Y Combinator',
    group: 'ai-frontier',
    description: '下一代 AI 软件形态、创业与产品洞察',
  },
  {
    channelId: 'UCXl4i9dYBrFOabk0xGmbkRA',
    handle: '@DwarkeshPatel',
    name: 'Dwarkesh Patel',
    group: 'ai-frontier',
    description: '高质量深度长访谈（AI 领袖、学者与历史研究者）',
  },
  {
    channelId: 'UCSHZKyawb77ixDdsGog4iWA',
    handle: '@lexfridman',
    name: 'Lex Fridman',
    group: 'ai-frontier',
    description: '计算机大师、AI 科学家与跨界人物深度长聊',
  },

  // 4. 经济、世界运转与认知成长
  {
    channelId: 'UCyFqFYfTW2VoIQKylJ04Rtw',
    handle: '@AcquiredFM',
    name: 'Acquired',
    group: 'econ-world',
    description: '把伟大科技与商业公司彻底拆透的 2–4 小时史诗复盘',
  },
  {
    channelId: 'UCASM0cgfkJxQ1ICmRilfHLw',
    handle: '@PBoyle',
    name: 'Patrick Boyle',
    group: 'econ-world',
    description: '基金经理视角的冷静数据金融与宏观经济剖析',
  },
  {
    channelId: 'UCZ4AMrDcNrfy3X6nsU8-rPg',
    handle: '@EconomicsExplained',
    name: 'Economics Explained',
    group: 'econ-world',
    description: '拆解各国经济结构与宏观规律',
  },
  {
    channelId: 'UCFCEuCsyWP0YkP3CZ3Mr01Q',
    handle: '@ThePlainBagel',
    name: 'The Plain Bagel',
    group: 'econ-world',
    description: '去情绪化的理性金融与投资常识',
  },
  {
    channelId: 'UC9RM-iSvTu1uPJb8X5yp3EQ',
    handle: '@Wendoverproductions',
    name: 'Wendover Productions',
    group: 'econ-world',
    description: '拆解全球物流、基建、商业与现实世界运转逻辑',
  },
  {
    channelId: 'UCgNg3vwj3xt7QOrcIDaHdFg',
    handle: '@PolyMatter',
    name: 'PolyMatter',
    group: 'econ-world',
    description: '冷静剖析全球社会结构、产业与地缘变化',
  },
  {
    channelId: 'UCHnyfMqiRRG1u-2MsSQLbXA',
    handle: '@veritasium',
    name: 'Veritasium',
    group: 'econ-world',
    description: '科学思维、反常识规律与人类探索故事',
  },
  {
    channelId: 'UCsXVk37bltHxD1rDPwtNM8Q',
    handle: '@kurzgesagt',
    name: 'Kurzgesagt',
    group: 'econ-world',
    description: '科学、哲学与人类长期文明视角',
  },
  {
    channelId: 'UCW39zufHfsuGgpLviKh297Q',
    handle: '@DWDocumentary',
    name: 'DW Documentary',
    group: 'econ-world',
    description: '全球真实社会与不同人群生活现场深度纪录片',
  },
  {
    channelId: 'UCUMZ7gohGI9HcU9VNsr2FJQ',
    handle: '@business',
    name: 'Bloomberg Originals',
    group: 'econ-world',
    description: '商业、科技与全球产业深度纪实',
  },
  {
    channelId: 'UCilwQlk62k1z7aUEZPOB6yw',
    handle: '@xiao_lin_shuo',
    name: '小Lin说',
    group: 'econ-world',
    description: '中文大白话讲透各国经济与真实商业故事',
  },
];

export function buildDefaultRadarSources(now = Date.now()): RadarSource[] {
  return PRESET_SEEDS.map((seed, index) => ({
    id: `ch_${seed.channelId}`,
    kind: 'channel',
    channelId: seed.channelId,
    handle: seed.handle,
    name: seed.name,
    group: seed.group,
    description: seed.description,
    enabled: true,
    builtin: true,
    addedAt: now - (PRESET_SEEDS.length - index) * 1000,
  }));
}
