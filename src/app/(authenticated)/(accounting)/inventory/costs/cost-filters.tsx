"use client";

import { FilterBar, SearchInput } from "@/components/patterns/filter-bar";

const COST_FILTER_KEYS = ["q"] as const;

export function CostFilters({ q }: { q: string }) {
  return (
    <FilterBar filterKeys={COST_FILTER_KEYS}>
      <SearchInput paramKey="q" defaultValue={q} placeholder="SKU hoặc tên sản phẩm…" label="SKU hoặc tên sản phẩm" className="sm:w-64" />
    </FilterBar>
  );
}
