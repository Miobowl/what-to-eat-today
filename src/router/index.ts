import { createRouter, createWebHistory } from 'vue-router'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'home',
      component: () => import('@/views/Home.vue')
    },
    {
      path: '/recipe/new',
      name: 'recipe-new',
      component: () => import('@/views/AddRecipe.vue')
    },
    {
      path: '/recipe/:id/edit',
      name: 'recipe-edit',
      component: () => import('@/views/AddRecipe.vue'),
      props: true
    },
    {
      path: '/recipe/:id',
      name: 'recipe-detail',
      component: () => import('@/views/RecipeDetail.vue')
    }
  ]
})

export default router
