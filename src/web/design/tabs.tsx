import { TabsRoot, TabsList, TabsTrigger } from 'reka-ui';
import type { VNodeChild } from 'vue';
import type { ComponentProps } from '../lib/view';
import { clsx as cn } from 'clsx';

export function Tabs<Value extends string>({
  id,
  panelId,
  label,
  items,
  value,
  onValueChange,
  variant = 'pills',
  size = 'default',
  className,
  ...props
}: Omit<ComponentProps<'div'>, 'children'> & {
  id: string;
  panelId: string;
  label: string;
  items: readonly { value: Value; label: VNodeChild; count?: number; disabled?: boolean }[];
  value: Value;
  onValueChange(value: NoInfer<Value>): boolean | void;
  variant?: 'pills' | 'underline';
  size?: 'default' | 'compact';
  className?: string;
}) {
  return (
    <TabsRoot
      class="tabs-root"
      modelValue={value}
      onUpdate:modelValue={(next) => onValueChange(next as Value)}
    >
      <TabsList
        {...props}

        class={cn('tabs', `tabs-${variant}`, size === 'compact' && 'tabs-compact', className)}
        aria-label={label}
      >
        {items.map((item) => (
          <TabsTrigger
            key={item.value}
            data-active={item.value === value ? '' : undefined}
            id={`${id}-${item.value}`}
            value={item.value}
            onClick={(event) => {
              if (!event.detail && !item.disabled && value !== item.value)
                onValueChange(item.value);
            }}
            disabled={item.disabled}
            class="tabs-tab"
            aria-controls={panelId}
          >
            {item.label}
            {item.count !== undefined && <span class="tabs-count">{item.count}</span>}
          </TabsTrigger>
        ))}
      </TabsList>
    </TabsRoot>
  );
}
