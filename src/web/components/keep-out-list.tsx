import { X } from '../design/icons';
import { Button } from '../design/ui';
export function KeepOutList({
  title,
  hint,
  items,
  removeLabel,
  disabled,
  onRemove,
}: {
  title: string;
  hint: string;
  items: string[];
  removeLabel: (item: string) => string;
  disabled: boolean;
  onRemove: (item: string) => void;
}) {
  return (
    <>
      <div class="account-preference-row">
        <span>{title}</span>
      </div>
      <p class="field-hint">{hint}</p>
      {items.map((item) => (
        <div key={item} class="account-preference-row">
          <span class="local-files-keep-out">{item}</span>
          <Button
            variant="ghost"
            size="sm"
            aria-label={removeLabel(item)}
            disabled={disabled}
            onClick={() => onRemove(item)}
          >
            <X size={14} aria-hidden="true" />
          </Button>
        </div>
      ))}
    </>
  );
}
