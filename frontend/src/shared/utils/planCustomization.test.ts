import { describe, expect, it } from 'vitest'
import { createEmptyPlanCustomization, formatPlanCustomization } from './planCustomization'

describe('plan customization prompt', () => {
  it('includes all user-provided planning context', () => {
    const details = createEmptyPlanCustomization('海淀区示例社区')
    Object.assign(details, {
      problemDescription: '老旧小区停车占用消防通道',
      stakeholders: '居民、物业、街道和消防部门',
      constraints: '公共空间有限',
      expectedOutcome: '清理消防通道并建立长期协商机制',
      timeline: '三个月',
      budget: '五万元以内',
      communityProfile: '常住居民约 1200 人，老年居民较多',
    })

    const prompt = formatPlanCustomization(details)

    expect(prompt).toContain('问题描述：老旧小区停车占用消防通道')
    expect(prompt).toContain('地理位置：海淀区示例社区')
    expect(prompt).toContain('利益相关方：居民、物业、街道和消防部门')
    expect(prompt).toContain('约束条件：公共空间有限')
    expect(prompt).toContain('期望结果：清理消防通道并建立长期协商机制')
    expect(prompt).toContain('期望时间线：三个月')
    expect(prompt).toContain('预算范围：五万元以内')
    expect(prompt).toContain('社区基本信息：常住居民约 1200 人，老年居民较多')
  })

  it('omits optional rows that the user leaves blank', () => {
    const details = createEmptyPlanCustomization('西湖区示例社区')
    details.problemDescription = '公共空间噪音扰民'

    const prompt = formatPlanCustomization(details)

    expect(prompt).not.toContain('利益相关方：')
    expect(prompt).not.toContain('预算范围：')
  })
})
