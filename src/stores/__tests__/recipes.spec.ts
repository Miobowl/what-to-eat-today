import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { fetchAllRecipes } from '@/api/recipes'
import { useRecipeStore } from '@/stores/recipes'
import type { Recipe } from '@/types'

vi.mock('@/api/recipes', () => ({ fetchAllRecipes: vi.fn() }))

const dish: Recipe = {
  id: 'new', name: '干煸杏鲍菇', type: '素菜', cuisines: ['本帮菜'], cooking_method: '干煸',
  ingredients: ['杏鲍菇'], proficiency: '', cooking_time: null, difficulty: '', tips: '',
  cover_image: '', external_url: '', notion_url: '', created_at: '', updated_at: ''
}
const old = { ...dish, id: 'old', name: '旧菜', ingredients: ['豆腐'] }

beforeEach(() => {
  setActivePinia(createPinia())
  vi.mocked(fetchAllRecipes).mockReset()
})

describe('recipes store', () => {
  it('置顶并按 ID 去重，立即更新各维度选项', () => {
    const store = useRecipeStore()
    store.recipes = [old]
    store.prependRecipe(dish)
    store.prependRecipe({ ...dish, tips: '少放油' })
    expect(store.recipes.map(r => r.id)).toEqual(['new', 'old'])
    expect(store.recipes[0]?.tips).toBe('少放油')
    expect(store.filterOptions).toMatchObject({
      types: ['素菜'], cuisines: ['本帮菜'], cookingMethods: ['干煸'], ingredients: ['豆腐', '杏鲍菇']
    })
  })

  it('合并冷启动期间插入的新菜，多个视图共用同一个读取请求', async () => {
    const store = useRecipeStore()
    let resolve!: (rows: Recipe[]) => void
    vi.mocked(fetchAllRecipes).mockImplementation(() => new Promise(done => { resolve = done }))
    const first = store.initialize()
    expect(store.isLoading).toBe(true)
    store.prependRecipe(dish)
    const second = store.initialize()
    expect(store.isLoading).toBe(false)
    expect(fetchAllRecipes).toHaveBeenCalledTimes(1)
    resolve([old])
    await Promise.all([first, second])
    expect(store.recipes).toEqual([dish, old])
    expect(store.getPendingRecipe('new')).toEqual(dish)
  })

  it('静默刷新保留未同步的新菜，读到后采用服务端的更新和删除', async () => {
    const store = useRecipeStore()
    store.recipes = [old]
    store.prependRecipe(dish)
    vi.mocked(fetchAllRecipes).mockResolvedValueOnce([])
    const pending = store.initialize()
    expect(store.isLoading).toBe(false)
    await pending
    expect(store.recipes).toEqual([dish])
    const remote = { ...dish, tips: '从数据库读取' }
    vi.mocked(fetchAllRecipes).mockResolvedValueOnce([remote])
    await store.initialize()
    expect(store.recipes).toEqual([remote])
    expect(store.getPendingRecipe('new')).toBeUndefined()
    vi.mocked(fetchAllRecipes).mockResolvedValueOnce([])
    await store.initialize()
    expect(store.recipes).toEqual([])
  })

  it('空库读取失败可以重试，后台刷新失败时已有菜单仍可见', async () => {
    const store = useRecipeStore()
    vi.mocked(fetchAllRecipes).mockRejectedValue(new Error('断网'))
    await store.initialize()
    expect(store.error).toBe('断网')
    store.prependRecipe(dish)
    await store.initialize()
    expect(store.error).toBeNull()
    expect(store.recipes).toEqual([dish])
  })
})
