// One root PER STORE so a catalog write invalidates that Store's lists and details at once, and data of one Store
// can never be served for another (the Store id is part of every key).
export const catalogKey = (storeId: string) => ["catalog", storeId] as const;
