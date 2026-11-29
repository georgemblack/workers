import { Button, Input, Surface } from "@cloudflare/kumo";
import { useEffect, useState } from "react";

import Autosuggest from "@/components/Autosuggest";
import CategoryField from "@/components/CategoryField";
import Currency from "@/components/Currency";
import TagField from "@/components/TagField";
import { getRule, saveRule, updateTransaction } from "@/data/db";
import type { Category, Tag, Transaction } from "@/lib/Types";
import { AccountNames, Bool, toCategory } from "@/lib/Types";

function ReviewForm({
  transaction,
  merchants,
  onComplete,
}: {
  transaction: Transaction;
  merchants: Array<string>;
  onComplete: (id: number) => void;
}) {
  const [merchant, setMerchant] = useState<string>(transaction.merchant ?? "");
  const [category, setCategory] = useState<Category | null>(toCategory(transaction.category));
  const [notes, setNotes] = useState<string>(transaction.notes ?? "");
  const [tag, setTag] = useState<Tag | null>(null);

  const [ruleCreated, setRuleCreated] = useState<boolean>(false);

  // If the merchant is pre-populated but no category is set,
  // look up the matching rule on mount to auto-fill the category.
  // This only runs on mount, so later merchant and category changes are left out of the dependencies.
  /* oxlint-disable react-hooks/exhaustive-deps */
  useEffect(() => {
    if (merchant && !category) {
      void getRule({ data: merchant }).then((rule) => {
        if (rule) {
          setCategory(toCategory(rule.category));
        }
      });
    }
  }, []);
  /* oxlint-enable react-hooks/exhaustive-deps */

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (merchant === "" || category === null) {
      return;
    }

    await updateTransaction({
      data: {
        ...transaction,
        merchant: merchant || null,
        category,
        notes: notes || null,
        tags: tag ? [tag] : null,
        reviewed: Bool.TRUE,
      },
    });
    if (transaction.id) {
      onComplete(transaction.id);
    }
  };

  const handleSkip = async (event: React.FormEvent) => {
    event.preventDefault();
    await updateTransaction({
      data: {
        ...transaction,
        merchant: null,
        category: null,
        skipped: Bool.TRUE,
        reviewed: Bool.TRUE,
      },
    });
    if (transaction.id) {
      onComplete(transaction.id);
    }
  };

  return (
    <Surface className="rounded-lg p-4">
      <div className="flex justify-between font-mono">
        <p>
          {transaction.month}/{transaction.day}/{transaction.year}
        </p>
        <p className={transaction.credit ? "bg-green-300" : ""}>
          <Currency amount={transaction.amount} />
        </p>
      </div>
      <div className="text-gray-400">
        <p>
          {transaction.description}, {AccountNames[transaction.account]}
        </p>
      </div>
      <form className="mt-4" onSubmit={(event) => void handleSubmit(event)}>
        <div className="flex gap-2">
          <div className="flex-1">
            <Autosuggest
              value={merchant}
              suggestions={merchants}
              placeholder="Merchant"
              onChange={(merchant) => {
                setMerchant(merchant);

                void getRule({ data: merchant }).then((rule) => {
                  if (rule) {
                    setCategory(toCategory(rule.category));
                  }
                });
              }}
            />
          </div>
          <div className="flex-1">
            <CategoryField value={category} onSelect={setCategory} />
          </div>
        </div>
        <div className="mt-4 flex gap-2">
          <div className="flex-1">
            <TagField value={tag} onSelect={setTag} />
          </div>
          <div className="flex-1">
            <Input
              className="w-full"
              placeholder="Notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>
        <div className="mt-2 flex flex-1 justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              if (merchant === "" || category === null) {
                return;
              }
              void saveRule({
                data: {
                  merchant,
                  category,
                },
              }).then(() => setRuleCreated(true));
            }}
            disabled={ruleCreated}
          >
            Create Rule
          </Button>
          <Button type="button" variant="secondary" onClick={(event) => void handleSkip(event)}>
            Skip
          </Button>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </div>
      </form>
    </Surface>
  );
}

export default ReviewForm;
