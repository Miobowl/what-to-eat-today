import { describe, expect, it } from 'vitest'
import { changedRecipeSettings, getRecipeSettings } from '../recipeSettings'

describe('菜谱设置表单', () => {
  it('预填已存设置，复制原有标签，取消或编辑草稿均不会修改原行', () => {
    const original = getRecipeSettings({ name: '鱼头汤', type: '汤', cuisines: ['本帮菜'], ingredients: ['鱼头'], tips: '少盐' })
    const draft = getRecipeSettings(original)
    expect(changedRecipeSettings(original, draft)).toEqual({})
    draft.ingredients.push('豆腐')
    draft.tips = ''
    expect(changedRecipeSettings(original, draft)).toEqual({ ingredients: ['鱼头', '豆腐'], tips: '' })
    expect(original.ingredients).toEqual(['鱼头'])
    draft.ingredients.pop()
    draft.tips = '少盐'
    expect(changedRecipeSettings(original, draft)).toEqual({})
  })

  it('导入的老菜可以只改一项，其他缺省值不会被写回', () => {
    const original = getRecipeSettings({ name: '旧菜', external_url: '以前保存的长链接'.repeat(100) })
    expect(original).toMatchObject({ cuisines: [], ingredients: [], tips: '', type: '' })
    expect(changedRecipeSettings(original, { ...original, name: '新菜名' })).toEqual({ name: '新菜名' })
  })
})
