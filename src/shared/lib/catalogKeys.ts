// One root so any catalog write can invalidate every list and detail query at once.
export const CATALOG_KEY = ["catalog"] as const;
