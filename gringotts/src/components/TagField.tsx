import { useState } from "react";

import Autosuggest from "@/components/Autosuggest";
import { Tag, TagNames, getProperTag } from "@/lib/Types";

function TagField({ value, onSelect }: { value: Tag | null; onSelect: (tag: Tag) => void }) {
  const initialInput = value ? TagNames[value] : "";
  const [input, setInput] = useState<string>(initialInput);

  const handleChange = (selected: string) => {
    setInput(selected);

    // If the current user input matches a tag, find 'proper' tag and send to parent.
    const proper = getProperTag(selected);
    if (proper) {
      onSelect(proper);
    }
  };

  // When the parent changes the value, show the new tag's name.
  const [previousValue, setPreviousValue] = useState(value);
  if (value !== previousValue) {
    setPreviousValue(value);
    setInput(value ? TagNames[value] : "");
  }

  return (
    <Autosuggest
      value={input}
      suggestions={Object.values(Tag).map((tag) => TagNames[tag])}
      placeholder="Tag"
      onChange={handleChange}
    />
  );
}

export default TagField;
