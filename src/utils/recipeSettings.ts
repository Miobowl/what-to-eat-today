import type { RecipeSettings } from '../types/recipe.js'

export function getRecipeSettings(recipe?: Partial<RecipeSettings>): RecipeSettings {
  return {
    name: recipe?.name ?? '', type: recipe?.type ?? '', external_url: recipe?.external_url ?? '',
    proficiency: recipe?.proficiency ?? '', cooking_method: recipe?.cooking_method ?? '',
    cuisines: [...(recipe?.cuisines ?? [])], ingredients: [...(recipe?.ingredients ?? [])],
    tips: recipe?.tips ?? ''
  }
}

export function changedRecipeSettings(original: RecipeSettings, draft: RecipeSettings): Partial<RecipeSettings> {
  return Object.fromEntries(Object.entries(draft).filter(([key, value]) => {
    const before = original[key as keyof RecipeSettings]
    if (Array.isArray(value) && Array.isArray(before)) {
      return value.length !== before.length || value.some((item, index) => item !== before[index])
    }
    return value !== before
  }))
}
