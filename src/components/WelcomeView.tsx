import React, { useState } from 'react';
import { ArrowUpRight, Compass } from 'lucide-react';

interface WelcomeViewProps {
  onSelectPrompt: (prompt: string) => void;
}

const FEATURED_DESTINATIONS = [
  {
    city: '北京',
    title: '中轴红墙与长辈慢旅',
    meta: '4 天 · 3 人 · 预算 ¥8,000 · 不吃辣',
    image: '/src/assets/images/dest_beijing_courtyard_1796471103449.jpg',
    prompt: '从上海带父母去北京玩 4 天，一共 3 个人，预算 8000，不吃辣，必去故宫，希望住舒适一点的酒店',
  },
  {
    city: '京都',
    title: '深秋枫庭与周三避馆路线',
    meta: '5 天 · 2 人 · 预算 ¥12,000 · 避开周三闭馆',
    image: '/src/assets/images/dest_kyoto_maple_1796471103101.jpg',
    prompt: '从上海去京都赏枫 5 天，2 个人，预算 12000，住京都站附近，避开周三闭馆点',
  },
  {
    city: '成都',
    title: '竹影茶社与预算红线检验',
    meta: '3 天 · 2 人 · 预算 ¥2,200 · 经济紧凑',
    image: '/src/assets/images/dest_chengdu_bamboo_1796471104574.jpg',
    prompt: '从上海去成都过周末玩 3 天，2 个人，预算 2200，看大熊猫并吃清淡川菜不吃辣',
  },
];

const QUICK_STARTERS = [
  '想下个月带父母出去玩几天，还没想好去哪',
  '下周一从北京出发，就周一当天逛故宫，预算 2000',
];

export const WelcomeView: React.FC<WelcomeViewProps> = ({ onSelectPrompt }) => {
  const [failedImgs, setFailedImgs] = useState<Record<string, boolean>>({});

  return (
    <div className="py-8 sm:py-12">
      <div className="max-w-2xl">
        <p className="text-xs font-medium tracking-wider text-[#14532D]">
          多约束长程旅行规划
        </p>
        <h1 className="mt-2 font-editorial text-3xl font-medium tracking-tight text-[#1C1917] sm:text-4xl">
          把时间窗、忌口与预算，排成经得起推敲的每日从容
        </h1>
      </div>

      {/* 3 Curated Editorial Cards */}
      <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-3">
        {FEATURED_DESTINATIONS.map((item) => (
          <button
            key={item.city}
            type="button"
            onClick={() => onSelectPrompt(item.prompt)}
            className="group flex flex-col overflow-hidden rounded-xl border border-[#E7E2D8] bg-white text-left transition-colors hover:border-[#14532D]/50 cursor-pointer"
          >
            <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#F4F0E8]">
              {!failedImgs[item.city] ? (
                <img
                  src={item.image}
                  alt={item.title}
                  referrerPolicy="no-referrer"
                  onError={() =>
                    setFailedImgs((prev) => ({ ...prev, [item.city]: true }))
                  }
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#F4F0E8] to-[#E7E2D8] text-[#57534E]">
                  <Compass className="h-6 w-6 text-[#14532D]" />
                  <span className="mt-1 font-editorial text-sm">{item.city}</span>
                </div>
              )}
            </div>

            <div className="flex flex-1 flex-col justify-between p-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-editorial text-base font-medium text-[#1C1917]">
                    {item.city} · {item.title}
                  </span>
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-[#78716C] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#14532D]" />
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#78716C] tabular-nums">
                  {item.meta}
                </p>
              </div>
            </div>
          </button>
        ))}
      </div>

      {/* Quick Scenario Triggers */}
      <div className="mt-8 border-t border-[#E7E2D8] pt-5">
        <p className="text-xs font-medium text-[#78716C]">
          或者试试以下典型场景：
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {QUICK_STARTERS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => onSelectPrompt(q)}
              className="rounded-lg border border-[#E7E2D8] bg-white px-4 py-2 text-left text-xs font-medium text-[#1C1917] hover:border-[#14532D] hover:bg-[#ECFDF5]/60 transition-colors cursor-pointer"
            >
              “{q}”
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
