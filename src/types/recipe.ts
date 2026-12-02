export const TYPE_ORDER = ['主菜', '小荤', '素菜', '蔬菜', '汤', '主食']

export interface Recipe {
  id: string
  name: string
  cuisines: string[]
  cooking_method: string
  ingredients: string[]
  type: string
  proficiency: string
  cooking_time: number | null
  difficulty: string
  tips: string
  cover_image: string
  external_url: string
  notion_url: string
  created_at: string
  updated_at: string
}

export type RecipeSettings = Pick<Recipe,
  'name' | 'type' | 'external_url' | 'proficiency' | 'cooking_method' | 'cuisines' | 'ingredients' | 'tips'>

export interface RecipeIngredient {
  id: string
  recipe_id: string
  name: string
  amount: string
  sort_order: number
}

export interface RecipeStep {
  id: string
  recipe_id: string
  step_number: number
  description: string
  image: string
}

export interface RecipeWithDetails extends Recipe {
  recipe_ingredients: RecipeIngredient[]
  recipe_steps: RecipeStep[]
}

export interface MenuItem {
  id: string
  name: string
  isCustom: boolean
}
