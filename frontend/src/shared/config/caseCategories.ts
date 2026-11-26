// 案例库一级分类（可配置常量；唯一事实源 shared/data/case-categories.json，经 sync 脚本同步）
// 待设计最终确认（plan Q3），改字典只改 shared/data/case-categories.json 后重新 sync。
import dict from '../mock/case-categories.json'

export const CASE_CATEGORIES: string[] = dict.categories

export const ALL_CATEGORY = '全部'
