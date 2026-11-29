import { Select } from "@cloudflare/kumo";

import { Category, CategoryNames } from "@/lib/Types";

function CategoryFilter({
  value,
  onSelect,
}: {
  value: Category | "Any";
  onSelect: (category: Category | "Any") => void;
}) {
  return (
    <Select<Category | "Any">
      value={value}
      onValueChange={(v) => {
        if (v !== null) {
          onSelect(v);
        }
      }}
    >
      <Select.Option value="Any">Any</Select.Option>
      {Object.values(Category).map((category) => (
        <Select.Option key={category} value={category}>
          {CategoryNames[category]}
        </Select.Option>
      ))}
    </Select>
  );
}

export default CategoryFilter;
