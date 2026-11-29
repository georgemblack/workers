import { useState } from "react";

import Autosuggest from "@/components/Autosuggest";
import { Category, CategoryNames, getProperCategory } from "@/lib/Types";

function CategoryField({
  value,
  onSelect,
}: {
  value: Category | null;
  onSelect: (category: Category) => void;
}) {
  const initialInput = value ? CategoryNames[value] : "";
  const [input, setInput] = useState<string>(initialInput);

  const handleChange = (selected: string) => {
    setInput(selected);

    // If the current user input matches a category, find 'proper' category and send to parent.
    const proper = getProperCategory(selected);
    if (proper) {
      onSelect(proper);
    }
  };

  // When the parent changes the value, show the new category's name.
  const [previousValue, setPreviousValue] = useState(value);
  if (value !== previousValue) {
    setPreviousValue(value);
    setInput(value ? CategoryNames[value] : "");
  }

  return (
    <Autosuggest
      value={input}
      suggestions={Object.values(Category).map((category) => CategoryNames[category])}
      placeholder="Category"
      onChange={handleChange}
    />
  );
}

export default CategoryField;
