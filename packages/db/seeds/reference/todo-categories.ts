export const todoCategories = {
  name: 'todo-categories',
  kind: 'reference',
  version: 1,
  rows: [
    { code: 'electronics', name: 'Електроніка', sortOrder: 10 },
    { code: 'clothing-footwear', name: 'Одяг і взуття', sortOrder: 20 },
    { code: 'home-garden', name: 'Дім і сад', sortOrder: 30 },
    { code: 'food-drinks', name: 'Продукти та напої', sortOrder: 40 },
    { code: 'beauty-health', name: "Краса та здоров'я", sortOrder: 50 },
    { code: 'children-toys', name: 'Дитячі товари та іграшки', sortOrder: 60 },
    { code: 'sports-outdoors', name: 'Спорт і відпочинок', sortOrder: 70 },
    { code: 'automotive', name: 'Автотовари', sortOrder: 80 },
    { code: 'books-stationery', name: 'Книги та канцтовари', sortOrder: 90 },
    { code: 'other', name: 'Інше', sortOrder: 100 },
  ],
} as const;
