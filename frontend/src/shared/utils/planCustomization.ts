import type { PlanCustomization } from '../types/chat'

export function createEmptyPlanCustomization(location = ''): PlanCustomization {
  return {
    problemDescription: '',
    location,
    stakeholders: '',
    constraints: '',
    expectedOutcome: '',
    timeline: '',
    budget: '',
    communityProfile: '',
  }
}

export function formatPlanCustomization(details: PlanCustomization) {
  const optionalDetails = [
    ['利益相关方', details.stakeholders],
    ['约束条件', details.constraints],
    ['期望结果', details.expectedOutcome],
    ['期望时间线', details.timeline],
    ['预算范围', details.budget],
    ['社区基本信息', details.communityProfile],
  ] as const

  return [
    '请根据以下信息，为我定制一份可落地的社区治理方案。',
    `问题描述：${details.problemDescription.trim()}`,
    `地理位置：${details.location.trim()}`,
    ...optionalDetails
      .filter(([, value]) => value.trim())
      .map(([label, value]) => `${label}：${value.trim()}`),
    '请结合上述条件给出分阶段行动步骤、责任主体、沟通机制、风险与合规提示，以及可衡量的评估指标。',
  ].join('\n')
}
