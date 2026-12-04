// Source identity limits order scoring, never the user's geometric map overlay.
export function flowComparisonSourceMismatch(template, companyId, routeId) {
  if (!template) return ''
  if (template.unitId && String(template.unitId) !== String(companyId || ''))
    return '规划与实际流水来自不同公司：仍可叠加规划路线；未建立点位对应关系，暂不计算顺序拟合和批量评分。'
  if (template.routeId && String(template.routeId) !== String(routeId || ''))
    return '规划与实际流水来自不同岗位：仍可叠加规划路线；未建立点位对应关系，暂不计算顺序拟合和批量评分。'
  return ''
}

export function flowPlanningOverlayLayers(template, compareMode, showPlan) {
  return compareMode && showPlan ? template?.mapLayers || [] : []
}
