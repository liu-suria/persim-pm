export function getPrdScoreMeta(score: number | null | undefined) {
  if (score == null) return { label: '待质检', text: 'text-stone-500', bar: 'bg-stone-400', badge: 'bg-stone-50 border-stone-200 text-stone-600' };
  if (score >= 85) return { label: '优秀', text: 'text-emerald-700', bar: 'bg-emerald-600', badge: 'bg-emerald-50 border-emerald-200 text-emerald-700' };
  if (score >= 60) return { label: '良好', text: 'text-amber-700', bar: 'bg-amber-500', badge: 'bg-amber-50 border-amber-200 text-amber-700' };
  return { label: '待完善', text: 'text-rose-700', bar: 'bg-rose-600', badge: 'bg-rose-50 border-rose-200 text-rose-700' };
}
